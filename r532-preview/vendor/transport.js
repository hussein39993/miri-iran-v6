'use strict';
// Guarded transport. Dependency-injected `send`; strict method/path allowlist; no redirects; bounded size/time/concurrency;
// circuit breaker; jittered backoff ONLY for operations classified retry-safe (reads). Mutations are never auto-retried.
const { SnappError, fail } = require('./core');

const SAFE_SEG = /^[A-Za-z0-9._~:-]{1,128}$/;
const HEADER_BAD = /[\r\n\0]/;

// Operation tables. kind: read|mutation. retrySafe is explicit per operation (flight search/penalty are POST but documented non-purchase).
const FLIGHT_OPS = Object.freeze({
  search:   { method: 'POST', path: '/api/v1/search', kind: 'read', retrySafe: true },
  book:     { method: 'POST', path: '/api/v1/book', kind: 'mutation', retrySafe: false },
  issue:    { method: 'POST', path: '/api/v1/issue', kind: 'mutation', retrySafe: false },
  inquiry:  { method: 'GET', path: '/api/v1/inquiry/{bookId}', kind: 'read', retrySafe: true },
  penalty:  { method: 'POST', path: '/api/v1/cancellations/penalty', kind: 'read', retrySafe: true },
  cancel:   { method: 'POST', path: '/api/v1/cancellations/submit', kind: 'mutation', retrySafe: false },
});
const HOTEL_OPS = Object.freeze({
  cities:            { method: 'GET', path: '/cities/', kind: 'read', retrySafe: true },
  cityHotels:        { method: 'GET', path: '/cities/{city_id}/hotels', kind: 'read', retrySafe: true },
  hotels:            { method: 'GET', path: '/hotels/', kind: 'read', retrySafe: true },
  hotelFacilities:   { method: 'GET', path: '/hotels/facilities', kind: 'read', retrySafe: true },
  hotelGalleries:    { method: 'GET', path: '/hotels/galleries', kind: 'read', retrySafe: true },
  hotelReviews:      { method: 'GET', path: '/hotels/reviews', kind: 'read', retrySafe: true },
  hotelRooms:        { method: 'GET', path: '/hotels/rooms', kind: 'read', retrySafe: true },
  balance:           { method: 'GET', path: '/balance/', kind: 'read', retrySafe: true },
  availCities:       { method: 'GET', path: '/availability/cities', kind: 'read', retrySafe: true },
  availHotels:       { method: 'GET', path: '/availability/hotels', kind: 'read', retrySafe: true },
  availHotel:        { method: 'GET', path: '/availability/hotels/{hotel_id}', kind: 'read', retrySafe: true },
  hotelCalendar:     { method: 'GET', path: '/availability/hotels/{hotel_id}/calendar', kind: 'read', retrySafe: true },
  roomCalendar:      { method: 'GET', path: '/availability/hotels/{hotel_id}/room/{room_id}/calendar', kind: 'read', retrySafe: true },
  bookingCreate:     { method: 'POST', path: '/booking/create', kind: 'mutation', retrySafe: false },
  bookingLock:       { method: 'POST', path: '/booking/{code}/lock', kind: 'mutation', retrySafe: false },
  bookingConfirm:    { method: 'POST', path: '/booking/{code}/confirm', kind: 'mutation', retrySafe: false },
  bookingStatus:     { method: 'GET', path: '/booking/{code}', kind: 'read', retrySafe: true },
  cancelRules:       { method: 'GET', path: '/cancellation/hotels/{id}/rooms/{room_id}/rules', kind: 'read', retrySafe: true },
  cancelInquiry:     { method: 'GET', path: '/cancellation/{tracking_code}/inquiry', kind: 'read', retrySafe: true },
  cancelCreate:      { method: 'POST', path: '/cancellation/{tracking_code}', kind: 'mutation', retrySafe: false },
  cancelAccept:      { method: 'PATCH', path: '/cancellation/{tracking_code}/accept', kind: 'mutation', retrySafe: false },
  cancelReject:      { method: 'PATCH', path: '/cancellation/{tracking_code}/reject', kind: 'mutation', retrySafe: false },
});
// NOTE: HTTP methods for booking lock/confirm are NOT stated in the supplied PDF (only paths). POST is the CP17 working assumption and is
// flagged BLOCKED_SHAPE in hotel/contract.js until the official Swagger is read; real use is blocked anyway.

function buildUrl(base, op, pathParams = {}, query) {
  let p = op.path;
  const used = new Set();
  p = p.replace(/\{([A-Za-z_]+)\}/g, (_, k) => { const v = pathParams[k]; if (v === undefined || !SAFE_SEG.test(String(v))) fail('TRANSPORT_BAD_PATH_PARAM', 'invalid path parameter ' + k); used.add(k); return encodeURIComponent(String(v)); });
  for (const k of Object.keys(pathParams)) if (!used.has(k)) fail('TRANSPORT_BAD_PATH_PARAM', 'unexpected path parameter');
  const u = new URL(base.origin + base.prefix + p);
  if (u.origin !== base.origin || !u.pathname.startsWith(base.prefix + '/') && u.pathname !== base.prefix) fail('TRANSPORT_URL_ESCAPE', 'url escaped base');
  if (query) for (const [k, v] of Object.entries(query)) { if (!/^[A-Za-z_][A-Za-z0-9_.]{0,40}$/.test(k)) fail('TRANSPORT_BAD_QUERY', 'query key'); if (v === undefined || v === null) continue; const s = String(v); if (HEADER_BAD.test(s) || s.length > 200) fail('TRANSPORT_BAD_QUERY', 'query value'); u.searchParams.append(k, s); }
  return u;
}

class Breaker {
  constructor({ threshold = 5, cooldownMs = 30000, now = Date.now } = {}) { Object.assign(this, { threshold, cooldownMs, now, fails: 0, openedAt: 0 }); }
  allow() { if (this.fails < this.threshold) return true; return this.now() - this.openedAt >= this.cooldownMs; }
  ok() { this.fails = 0; this.openedAt = 0; }
  bad() { this.fails++; if (this.fails >= this.threshold) this.openedAt = this.now(); }
  get state() { return this.fails < this.threshold ? 'closed' : (this.now() - this.openedAt >= this.cooldownMs ? 'half_open' : 'open'); }
}

function createTransport(o) {
  const { service, base, ops, send, apiKey, gates = {}, limits = {}, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)), random = Math.random } = o;
  if (typeof send !== 'function') fail('TRANSPORT_NO_SEND');
  const L = Object.assign({ timeoutMs: 10000, maxBodyBytes: 1048576, maxConcurrent: 4, ratePerMin: 60, maxRetries: 2, baseBackoffMs: 200, maxBackoffMs: 2000 }, limits);
  const breaker = new Breaker({ now });
  let inflight = 0; const stamps = [];
  const calls = []; // sanitized call log (no secrets/bodies)
  async function execute(opId, { pathParams, query, body } = {}) {
    const op = ops[opId]; if (!op) fail('TRANSPORT_UNKNOWN_OP', 'operation not allowlisted');
    if (op.kind === 'mutation' ? !gates.mutations : !gates.reads) fail('TRANSPORT_GATE_CLOSED', `${op.kind} gate closed`);
    const key = apiKey ? apiKey() : ''; if (!key && !gates.keyOptional) fail('TRANSPORT_NO_KEY', 'api key missing');
    if (HEADER_BAD.test(key)) fail('TRANSPORT_HEADER_INJECTION');
    const url = buildUrl(base, op, pathParams || {}, query);
    let payload; if (body !== undefined) { if (op.method === 'GET') fail('TRANSPORT_BODY_ON_GET'); payload = JSON.stringify(body); if (Buffer.byteLength(payload) > L.maxBodyBytes) fail('TRANSPORT_REQUEST_TOO_LARGE'); }
    const attempts = op.retrySafe ? L.maxRetries + 1 : 1; let last;
    for (let i = 0; i < attempts; i++) {
      if (!breaker.allow()) { calls.push({ service, opId, outcome: 'circuit_open' }); return { kind: 'circuit_open' }; }
      if (inflight >= L.maxConcurrent) fail('TRANSPORT_CONCURRENCY', 'too many concurrent requests');
      const t = now(); while (stamps.length && t - stamps[0] > 60000) stamps.shift();
      if (stamps.length >= L.ratePerMin) fail('TRANSPORT_RATE_LIMIT', 'local rate ceiling');
      stamps.push(t); inflight++;
      const rec = { service, opId, method: op.method, attempt: i + 1 }; calls.push(rec);
      let res;
      try {
        const ac = new AbortController(); let timer;
        const to = new Promise(r => { timer = setTimeout(() => { ac.abort(); r({ __timeout: true }); }, L.timeoutMs); });
        const headers = { accept: 'application/json', 'api-key': key }; if (payload !== undefined) headers['content-type'] = 'application/json';
        res = await Promise.race([Promise.resolve().then(() => send({ method: op.method, url: url.toString(), headers, body: payload, signal: ac.signal, redirect: 'manual' })), to]).finally(() => clearTimeout(timer));
      } catch (e) { res = { __error: true }; } finally { inflight--; }
      if (res && res.__timeout || res && res.__error) { rec.outcome = res.__timeout ? 'timeout' : 'network_error'; breaker.bad(); last = { kind: 'unknown', reason: rec.outcome }; }
      else {
        const st = res && res.status, text = res && res.body;
        if (!Number.isInteger(st)) { rec.outcome = 'malformed'; breaker.bad(); last = { kind: 'unknown', reason: 'malformed' }; }
        else if (st >= 300 && st < 400) { rec.outcome = 'redirect_refused'; breaker.bad(); return { kind: 'redirect_refused', status: st }; }
        else if (typeof text === 'string' && Buffer.byteLength(text) > L.maxBodyBytes) { rec.outcome = 'too_large'; breaker.bad(); return { kind: 'too_large', status: st }; }
        else {
          let json; try { json = text === '' || text === undefined ? undefined : JSON.parse(text); } catch { rec.outcome = 'bad_json'; breaker.bad(); return { kind: 'bad_json', status: st }; }
          rec.status = st; rec.outcome = st >= 200 && st < 300 ? 'ok' : 'http_error';
          if (st >= 500 || st === 429) breaker.bad(); else breaker.ok();
          if (st >= 200 && st < 300) return { kind: 'ok', status: st, json };
          last = { kind: 'http_error', status: st, json };
          if (!(st === 429 || st >= 500)) return last;
        }
      }
      if (i + 1 < attempts) await sleep(Math.min(L.maxBackoffMs, L.baseBackoffMs * 2 ** i) * (0.5 + random() * 0.5));
    }
    return last;
  }
  return { execute, calls, breaker, service, ops: Object.keys(ops) };
}
module.exports = { createTransport, buildUrl, FLIGHT_OPS, HOTEL_OPS, Breaker };
