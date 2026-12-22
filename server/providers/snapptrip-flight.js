'use strict';
// R6.7 Snapp Trip flight provider (owner decision 2026-12-21: Snapp Trip is the primary provider; Charter724 is excluded).
// Implements the booking ProviderPort over the vendored Snapp Trip client (r532-preview/vendor, contract from the official Swagger:
// search, book, issue, inquiry, cancellation penalty, cancellation submit). SANDBOX ONLY:
//   * the vendored config refuses any production mode and any production host; the base URL must be the allow-listed sandbox host;
//   * mutations (book/issue/cancel) need SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED=true, otherwise the transport gate is closed;
//   * the database accepts only the provider value 'snapptrip_sandbox' (migration 0010).
// Money: Snapp Trip may answer in IRR or IRT. Customer prices are converted to toman rounding UP (never undercharge); the agency
// commission reported by Snapp Trip (totalCommission) is rounded DOWN (never over-report earnings).
const crypto = require('crypto');
const { loadConfig, validateBaseUrl, CapabilityRegistry } = require('../../r532-preview/vendor/core');
const { createTransport, FLIGHT_OPS } = require('../../r532-preview/vendor/transport');
const { SnappFlightClient } = require('../../r532-preview/vendor/flight/client');
const { validatePassengers, validateContact } = require('../../r532-preview/vendor/flight/validate');
const { ProviderPort } = require('../booking/provider-port');

const NAME = 'snapptrip_sandbox';
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const offerIdOf = () => 'ST-' + Array.from(crypto.randomBytes(16)).map(b => ALPHA[b % 32]).join('');
const tomanUp = m => m.currency === 'IRT' ? m.amount : Math.ceil(m.amount / 10);
const tomanDown = m => m.currency === 'IRT' ? m.amount : Math.floor(m.amount / 10);
// Evidence per operation (what proves the request/response shape). Search was exercised against the sandbox (R5.3.2);
// the other operations follow the official Swagger but were NOT yet exercised against the sandbox (no sandbox agency account yet).
const EVIDENCE = Object.freeze({ search: 'SANDBOX_VERIFIED', book: 'DOC_VERIFIED', issue: 'DOC_VERIFIED', inquiry: 'DOC_VERIFIED', penalty: 'DOC_VERIFIED', cancel: 'DOC_VERIFIED' });
// Fields we need per passenger in addition to the core booking fields (kept encrypted in booking_passengers.provider_profile_enc).
const REQUIRED_PROFILE = Object.freeze(['gender', 'nationality']);

function readiness(env) {
  const problems = []; let cfg = null;
  try { cfg = loadConfig(env); } catch (e) { return { ok: false, problems: [String(e.code || 'CONFIG_INVALID')] }; }
  if (cfg.mode !== 'sandbox') problems.push('SNAPPTRIP_MODE must be sandbox');
  if (!cfg.flightEnabled) problems.push('SNAPPTRIP_FLIGHT_ENABLED must be true');
  if (!cfg.readApproved) problems.push('SNAPPTRIP_SANDBOX_READ_APPROVED must be true');
  if (!cfg.mutationsApproved) problems.push('SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED must be true (sandbox booking/issue/cancel)');
  if (!cfg.secret('flight')) problems.push('SNAPPTRIP_FLIGHT_SANDBOX_API_KEY is missing');
  try { validateBaseUrl('flight', cfg.flightBaseUrl); } catch (e) { problems.push('SNAPPTRIP_FLIGHT_SANDBOX_BASE_URL: ' + (e.code || 'invalid')); }
  return { ok: problems.length === 0, problems, cfg };
}

class SnappTripFlightProvider extends ProviderPort {
  // send: injected HTTP sender ({method,url,headers,body,signal}) -> {status, body}; tests pass a local simulator, production code passes fetch.
  constructor({ env = process.env, send, now = Date.now, offerTtlMs = 10 * 60000, cancelReasonId = 1, client, simulated = false } = {}) {
    super(); this.simulated = !!simulated; this.requireIssueDate = String(env.BOOKING_REQUIRE_PASSPORT_ISSUE_DATE || '').toLowerCase() === 'true';
    this.now = now; this.offerTtlMs = offerTtlMs; this.cancelReasonId = cancelReasonId; this.offers = new Map();
    if (client) { this.client = client; this.ready = { ok: true, problems: [] }; return; }
    this.ready = readiness(env);
    if (!this.ready.ok) return;
    const cfg = this.ready.cfg, base = validateBaseUrl('flight', cfg.flightBaseUrl), registry = new CapabilityRegistry();
    registry.register({ service: 'flight', supplier: 'snapptrip', environment: 'sandbox', operations: Object.keys(EVIDENCE), evidence: 'DOC_VERIFIED' });
    const transport = createTransport({ service: 'flight', base, ops: FLIGHT_OPS, send: send || defaultSend, apiKey: () => cfg.secret('flight'),
      gates: { reads: true, mutations: cfg.mutationsApproved }, limits: { ratePerMin: 30, maxConcurrent: 2, maxRetries: 1, timeoutMs: 20000 }, now });
    this.client = new SnappFlightClient({ transport, registry, environment: 'sandbox', now });
  }
  get name() { return NAME; }
  get capabilities() {
    return { search: true, quote: true, reserve: true, ticket: true, cancel: true, lookup: true, lookupAuthoritative: false, lookupAuthoritativeByRef: true, callbacks: false, idempotentRequestKey: false,
      requiresHumanStep: false, needsBookingContext: true, providerPenalty: true, partialCancel: false, fixedPassengerMix: true, requiredProfile: REQUIRED_PROFILE, evidence: EVIDENCE };
  }
  _need() { if (!this.client) { const e = new Error('SNAPPTRIP_NOT_CONFIGURED: ' + this.ready.problems.join('; ')); e.code = 'NOT_SUPPORTED'; throw e; } }
  _prune() { const t = this.now(); for (const [k, o] of this.offers) if (t - o.at > this.offerTtlMs) this.offers.delete(k); }

  // ---------- search (read): offers are kept server-side; the customer only ever sees our offer id, never the supplier fareSourceCode ----------
  async search(query) {
    this._need(); this._prune();
    let r;
    try { r = await this.client.search(query); }
    catch (e) { if (['SEARCH_INVALID', 'MODE_UNSUPPORTED', 'ROUTE_NOT_VERIFIED'].includes(e.code)) return { outcome: 'failure', code: 'VALIDATION', detail: e.code }; throw e; }
    if (r.outcome === 'no_results') return { outcome: 'success', offers: [] };
    if (r.outcome !== 'success') return r;
    const mix = r.query.counts, paxCount = mix.adult + mix.child + mix.infant, international = !r.query.isDomestic, asked = JSON.parse(JSON.stringify(query));
    const offers = [];
    for (const o of r.offers.slice(0, 60)) {
      if (o.priceInconsistent) continue;                                      // supplier totals do not add up: never shown, never sold
      const L = o.legs.map(l => l.segments), all = L.flat(), id = offerIdOf(), seg0 = L[0][0], out = L[0], back = L[L.length - 1];
      const item = { offerId: id, totalFareToman: tomanUp(o.fare.totalFare), passengerCount: paxCount, mix,
        departureAt: seg0.departs, arrivalAt: out[out.length - 1].arrives, lastDepartureAt: back[0].departs, from: seg0.from, to: out[out.length - 1].to,
        carriers: Array.from(new Set(all.map(s => s.marketingCarrier))), operating: Array.from(new Set(all.map(s => s.operatingCarrier.code))),
        flightNumbers: out.map(s => s.flightNumber), stops: Math.max(...L.map(l => l.length - 1)), legs: L.length, cabin: seg0.cabin || null, baggage: typeof seg0.baggage === 'string' ? seg0.baggage : null,
        cancellationSummary: o.cancellationSummary.map(p => ({ description: p.description })),
        returnFlightNumbers: L.length > 1 ? back.map(s => s.flightNumber) : null, seatsRemaining: seatsOf(all), breakdown: breakdownOf(o) };
      this.offers.set(id, { at: this.now(), offer: o, mix, international, item, query: asked });
      offers.push(item);
    }
    if (this.simulated) for (const x of offers) x.simulated = true;
    return { outcome: 'success', offers, testMode: true, simulated: this.simulated };
  }
  // ---------- quote: price + availability from the cached offer (Snapp Trip re-confirms the payable amount at book time) ----------
  async quote(offerId) {
    this._prune(); const c = this.offers.get(offerId);
    if (!c) return { outcome: 'failure', code: 'NOT_FOUND' };                // unknown or expired: the customer searches again
    const o = c.offer, total = tomanUp(o.fare.totalFare), n = c.item.passengerCount;
    return { outcome: 'success', offerId, fictional: this.simulated, simulated: this.simulated, testMode: true, passengerCount: n, totalFareToman: total, farePerPassengerToman: Math.ceil(total / n),
      departureAt: c.item.departureAt, international: c.international, cancellationRules: [],
      itinerary: { from: c.item.from, to: c.item.to, departureAt: c.item.departureAt, arrivalAt: c.item.arrivalAt, returnDepartureAt: c.item.legs > 1 ? c.item.lastDepartureAt : null, carriers: c.item.carriers, flightNumbers: c.item.flightNumbers, returnFlightNumbers: c.item.returnFlightNumbers || null, cabin: c.item.cabin, baggage: c.item.baggage, stops: c.item.stops, legs: c.item.legs },
      breakdown: c.item.breakdown, mix: c.mix, seatsRemaining: c.item.seatsRemaining,
      supplier: { name: 'snapptrip', currency: o.fare.currency, payableToman: tomanUp(o.fare.supplierPayable), commissionToman: tomanDown(o.fare.totalCommission), itineraryDigest: o.itineraryDigest } };
  }
  // ---------- R7.2 reprice: the SAME flight for another passenger mix (add / remove a passenger after choosing). Read only: Snapp Trip
  // prices a fixed passenger mix per search, so the flight is searched again with the new counts and matched by flight numbers and times.
  async reprice(offerId, mix) {
    this._need(); this._prune(); const c = this.offers.get(offerId);
    if (!c) return { outcome: 'failure', code: 'NOT_FOUND' };
    const r = await this.search({ ...c.query, adult: mix.adult, child: mix.child, infant: mix.infant });
    if (r.outcome !== 'success') return r;
    const same = x => x.departureAt === c.item.departureAt && x.lastDepartureAt === c.item.lastDepartureAt && x.cabin === c.item.cabin && x.from === c.item.from && x.to === c.item.to
      && JSON.stringify(x.flightNumbers) === JSON.stringify(c.item.flightNumbers) && JSON.stringify(x.returnFlightNumbers) === JSON.stringify(c.item.returnFlightNumbers);
    const hit = r.offers.find(same);
    if (!hit) return { outcome: 'failure', code: 'SEATS_UNAVAILABLE', alternatives: r.offers.slice(0, 3) };
    return { outcome: 'success', offer: hit, previousTotalToman: c.item.totalFareToman };
  }
  // ---------- reserve = Snapp Trip "book" (MUTATION). ctx comes from the booking service (decrypted inside our process only) ----------
  async reserve(key, ctx = {}) {
    this._need(); const c = this.offers.get(ctx.offerId);
    if (!c || this.now() - c.at > this.offerTtlMs) return { outcome: 'failure', code: 'OFFER_EXPIRED' };   // nothing was created at the provider
    let passengers, contact;
    try {
      contact = validateContact(ctx.contact && ctx.contact.phoneNumber, ctx.contact && ctx.contact.email);
      const day = c.item.departureAt.slice(0, 10);
      passengers = validatePassengers((ctx.passengers || []).map(p => toSnappPassenger(p, c.international, day)),
        { counts: c.mix, firstDeparture: day, lastDeparture: c.item.lastDepartureAt.slice(0, 10), needsPassport: c.international, requireIssueDate: this.requireIssueDate, now: this.now() });
    } catch (e) { return { outcome: 'failure', code: e.code === 'PASSENGER_MIX_MISMATCH' ? 'PASSENGER_MIX_MISMATCH' : 'PASSENGER_DATA_INVALID' }; }
    const r = await this.client.book({ fareSourceCode: c.offer.fareSourceCode, contact, passengers });
    if (r.outcome !== 'success') return r.outcome === 'failure' ? { outcome: 'failure', code: r.code } : { outcome: 'unknown', reason: r.reason || 'book' };
    // Price re-check: what we must pay Snapp Trip may not exceed what the customer was quoted. An unissued Snapp Trip booking expires by itself.
    const payable = tomanUp(r.payment), quoted = Number(ctx.quotedPayableToman);
    if (!Number.isSafeInteger(quoted) || payable > quoted) return { outcome: 'failure', code: 'PRICE_CHANGED', providerRef: r.bookId, payableToman: payable };
    return { outcome: 'success', providerRef: r.bookId, trackingCode: r.trackingCode, payableToman: payable };
  }
  // ---------- ticket = "issue" + confirmation by "inquiry" (a 200 from issue alone is NOT a ticket) ----------
  async ticket(key, ctx = {}) {
    this._need(); if (!ctx.providerRef) return { outcome: 'failure', code: 'NO_PROVIDER_REF' };
    const r = await this.client.issue(ctx.providerRef);
    if (r.outcome === 'failure') return { outcome: 'failure', code: r.code };
    if (r.outcome !== 'success') return { outcome: 'unknown', reason: r.reason || 'issue' };
    const l = await this.lookup(key, ctx);
    if (l.outcome === 'success' && l.status === 'ticketed') return { outcome: 'success', ticketNo: l.ticketNo };
    if (l.outcome === 'success' && l.status === 'failed') return { outcome: 'failure', code: 'ISSUE_FAILED' };
    return { outcome: 'unknown', reason: 'issue_status_pending' };
  }
  // ---------- lookup by OUR stored Snapp Trip bookId (a lost "book" answer has no bookId: that case goes to an operator) ----------
  async lookup(key, ctx = {}) {
    this._need(); if (!ctx.providerRef) return { outcome: 'unknown', reason: 'no_provider_ref' };
    const r = await this.client.inquiry(ctx.providerRef);
    if (r.outcome !== 'success') return { outcome: 'unknown', reason: r.code || r.reason || 'inquiry' };
    const q = r.inquiry, serials = q.tickets.map(t => t.serial).join(',') || null;
    if (q.status === 'SUCCEED') return { outcome: 'success', status: 'ticketed', ticketNo: serials, providerRef: ctx.providerRef };
    if (q.status === 'BOOK_SUCCEED') return { outcome: 'success', status: 'reserved', providerRef: ctx.providerRef };
    if (q.status === 'BOOK_FAILED' || q.status === 'FAILED') return { outcome: 'success', status: 'failed', providerRef: ctx.providerRef };
    if (['CANCELED', 'REFUNDING', 'REFUNDED'].includes(q.status)) return { outcome: 'success', status: 'cancelled', providerRef: ctx.providerRef, cancelledPassengerIds: ctx.activePassengerIds || [] };
    return { outcome: 'unknown', reason: 'status_' + q.status };
  }
  // ---------- cancel: whole booking only (Snapp Trip tickets are not mapped to our passengers by the documentation) ----------
  async cancel(key, passengerIds, ctx = {}) {
    this._need();
    if (!ctx.ticketed) return { outcome: 'success', cancelledPassengerIds: passengerIds, providerFeeToman: 0, note: 'unissued_booking_expires_at_provider' };
    const active = ctx.activePassengerIds || [];
    if (passengerIds.length !== active.length || !active.every(x => passengerIds.includes(x))) return { outcome: 'failure', code: 'PARTIAL_CANCEL_NOT_SUPPORTED' };
    if (!ctx.providerRef) return { outcome: 'failure', code: 'NO_PROVIDER_REF' };
    const inq = await this.client.inquiry(ctx.providerRef);
    if (inq.outcome !== 'success') return { outcome: 'failure', code: 'INQUIRY_FAILED' };                     // nothing submitted yet
    const routes = new Map();
    for (const t of inq.inquiry.tickets) for (const rt of t.routes) { if (!routes.has(rt.routeId)) routes.set(rt.routeId, []); routes.get(rt.routeId).push(t.serial); }
    if (!routes.size) return { outcome: 'failure', code: 'NOT_CANCELLABLE' };
    // 1) penalties for every route first (read-only). Unknown or ineligible -> refuse before anything is submitted.
    let penalty = 0; const plan = [];
    for (const [routeId, ticketSerials] of routes) {
      const p = await this.client.penalty({ trackingCode: inq.inquiry.trackingCode, routeId, ticketSerials, reasonId: this.cancelReasonId });
      if (p.outcome !== 'success') return { outcome: 'failure', code: 'PENALTY_UNAVAILABLE' };
      const q = p.quote;
      if (!q.eligible || !q.valid) return { outcome: 'failure', code: 'NOT_ELIGIBLE_FOR_CANCELLATION' };
      if (q.penaltyStatus === 'unknown_penalty') return { outcome: 'failure', code: 'PENALTY_UNKNOWN' };
      penalty += q.amounts ? tomanUp(q.amounts.penalty) : 0; plan.push({ routeId, ticketSerials });
    }
    // 2) submit, route by route. A failure after an accepted route = partly cancelled at the provider -> unknown (operator).
    let accepted = 0;
    for (const s of plan) {
      const r = await this.client.cancel({ trackingCode: inq.inquiry.trackingCode, reasonId: this.cancelReasonId, routeId: s.routeId, ticketSerials: s.ticketSerials });
      if (r.outcome === 'success') { accepted++; continue; }
      if (accepted === 0 && r.outcome === 'failure') return { outcome: 'failure', code: r.code || 'CANCEL_REFUSED' };
      return { outcome: 'unknown', reason: 'cancel_partly_accepted' };
    }
    return { outcome: 'success', cancelledPassengerIds: passengerIds, providerFeeToman: penalty, supplierRefundPending: true };
  }
  status() { return { name: NAME, transport: this.simulated ? 'simulator' : 'snapptrip-sandbox', configured: !!this.client, problems: this.ready.problems, evidence: EVIDENCE, cachedOffers: this.offers.size }; }
}
// Our booking passenger (+ encrypted profile) -> Snapp Trip passenger. Passenger type follows the age rule of the vendored validator.
function toSnappPassenger(p, international, departureDay) {
  const pr = p.profile || {}, nationality = String(pr.nationality || '').toUpperCase();
  const o = { firstName: p.firstName, lastName: p.lastName, gender: pr.gender, nationalityCode: nationality, birthday: p.birthDate, passengerType: pr.passengerType };
  if (nationality === 'IR' && pr.nationalId) o.nationalId = pr.nationalId;
  if (international || nationality !== 'IR' || pr.documentCountry) o.passportInfo =   // foreigners always travel on a passport
    { countryCode: String(pr.documentCountry || nationality).toUpperCase(), expireDate: p.documentExpiry, number: String(p.documentNumber || '').toUpperCase(), ...(pr.documentIssueDate ? { issueDate: pr.documentIssueDate } : {}) };   // R7.2: issue date only when the person gave one
  if (!o.passengerType) o.passengerType = typeOf(p.birthDate, departureDay);
  return o;
}
// R7.2 price per passenger type as Snapp Trip reports it (ptcFareBreakdowns), in toman; taxes in total. The agency commission is NOT
// included: it is the office's own figure and is never shown to customers.
const TYPE = { ADT: 'ADULT', SENIOR_ADT: 'ADULT', CHD: 'CHILD', INF: 'INFANT' };
function breakdownOf(o) {
  const by = {};
  for (const p of o.ptc || []) { if (!p.quantity) continue; const t = TYPE[p.passengerType], x = by[t] || (by[t] = { type: t, count: 0, totalToman: 0, baseToman: 0 }); x.count += p.quantity; x.totalToman += tomanUp(p.totalFare); x.baseToman += p.baseFare ? tomanUp(p.baseFare) : 0; }
  const byType = ['ADULT', 'CHILD', 'INFANT'].filter(t => by[t]).map(t => ({ ...by[t], unitToman: Math.ceil(by[t].totalToman / by[t].count) }));
  return { byType, taxesToman: o.fare.totalTax ? tomanUp(o.fare.totalTax) : null };
}
const seatsOf = segs => { const xs = segs.map(s => s.seatsRemaining).filter(n => Number.isInteger(n)); return xs.length ? Math.min(...xs) : null; };
function typeOf(birth, onDay) {
  const b = new Date(birth + 'T00:00:00Z'), d = new Date((onDay || new Date().toISOString().slice(0, 10)) + 'T00:00:00Z');
  let age = d.getUTCFullYear() - b.getUTCFullYear(); if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) age--;
  return age < 2 ? 'INFANT' : age < 12 ? 'CHILD' : 'ADULT';
}
async function defaultSend(req) {   // bounded fetch: no redirects, 1 MiB response cap
  const r = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body, redirect: 'manual', signal: req.signal });
  const chunks = []; let size = 0;
  if (r.body) for await (const c of r.body) { size += c.length; if (size > 1048576) throw Error('response limit'); chunks.push(c); }
  return { status: r.status, body: Buffer.concat(chunks).toString('utf8') };
}
module.exports = { SnappTripFlightProvider, readiness, toSnappPassenger, EVIDENCE, NAME };
