'use strict';
// CP17 SnappTrip core: errors, redaction, integer money, config (env only), capability registry, evidence labels.
// Nothing here performs network I/O. Production is refused unconditionally.
const crypto = require('node:crypto');

class SnappError extends Error { constructor(code, message, extra) { super(message || code); this.code = code; if (extra) this.extra = extra; } }
const fail = (code, message, extra) => { throw new SnappError(code, message, extra); };

const EVIDENCE = Object.freeze({ MOCK: 'MOCK', DOC_VERIFIED: 'DOC_VERIFIED', SANDBOX_VERIFIED: 'SANDBOX_VERIFIED', BLOCKED: 'BLOCKED', PROD_DISABLED: 'PRODUCTION_DISABLED' });
const EVIDENCE_VERSION = 'cp17-2026-12-16';

// ---------- redaction ----------
const SECRET_KEYS = /^(api[-_]?key|authorization|checkouturl|checkout_url|token|secret|password|cookie|set-cookie)$/i;
const PII_KEYS = /^(firstname|lastname|first_name|last_name|passengername|nationalid|national_id|passport|passportinfo|number|birthday|email|phone|phonenumber|buyer|documentid|pnr|transfer|guests|note)$/i;
const INTERNAL_KEYS = /^(bookid|trackingcode|tracking_code|reservation_code|farsourcecode|farresourcecode|fareSourceCode|providerref|upstream.*)$/i;
function redact(v, depth = 0) {
  if (v == null || depth > 8) return v;
  if (Array.isArray(v)) return v.slice(0, 100).map(x => redact(x, depth + 1));
  if (typeof v === 'object') {
    const o = {};
    for (const [k, val] of Object.entries(v)) o[k] = SECRET_KEYS.test(k) || PII_KEYS.test(k) || INTERNAL_KEYS.test(k) ? '[redacted]' : redact(val, depth + 1);
    return o;
  }
  if (typeof v === 'string') return v.replace(/https?:\/\/[^\s"']+/g, '[url]').replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[token]').slice(0, 300);
  return v;
}

// ---------- money: explicit currency + safe integers; IRR != IRT ----------
const CUR = Object.freeze({ IRR: 'IRR', IRT: 'IRT' });
function money(amount, currency) {
  if (!Number.isSafeInteger(amount)) fail('MONEY_NOT_INTEGER', 'amount must be a safe integer');
  if (!CUR[currency]) fail('MONEY_UNKNOWN_CURRENCY', 'currency must be IRR or IRT');
  return Object.freeze({ amount, currency });
}
const sameCur = (a, b) => { if (a.currency !== b.currency) fail('MONEY_CURRENCY_MISMATCH', 'currencies differ'); };
const add = (a, b) => { sameCur(a, b); return money(a.amount + b.amount, a.currency); };
const sub = (a, b) => { sameCur(a, b); return money(a.amount - b.amount, a.currency); };
const eq = (a, b) => a.currency === b.currency && a.amount === b.amount;
// Only verified conversion: 1 toman = 10 rial. Rounding must be explicit when converting IRR -> IRT.
function convert(m, to, rounding) {
  if (m.currency === to) return m;
  if (m.currency === 'IRT' && to === 'IRR') return money(m.amount * 10, 'IRR');
  if (m.currency === 'IRR' && to === 'IRT') {
    const q = Math.trunc(m.amount / 10), r = m.amount % 10;
    if (r === 0) return money(q, 'IRT');
    if (rounding === 'floor') return money(Math.floor(m.amount / 10), 'IRT');
    if (rounding === 'ceil') return money(Math.ceil(m.amount / 10), 'IRT');
    if (rounding === 'half_up') return money(Math.floor((m.amount + 5) / 10), 'IRT');
    fail('MONEY_ROUNDING_REQUIRED', 'fractional toman needs explicit rounding');
  }
  fail('MONEY_UNKNOWN_CURRENCY', 'unsupported conversion');
}

// ---------- config: process.env only, default OFF, production refused ----------
const MODES = ['off', 'mock', 'sandbox'];
const FLIGHT_SANDBOX_HOST = 'b2bapiv2.st-beta.dev', FLIGHT_SANDBOX_PREFIX = '/flight';
const PROD_HOSTS = ['b2bapiv2.snapptrip.com'];
function loadConfig(env = process.env) {
  const mode = (env.SNAPPTRIP_MODE === undefined || env.SNAPPTRIP_MODE === '') ? 'off' : String(env.SNAPPTRIP_MODE);
  if (/^prod/i.test(mode)) fail('PRODUCTION_REFUSED', 'production is refused in CP17');
  if (!MODES.includes(mode)) fail('MODE_INVALID', 'unknown mode');
  const bool = v => v === 'true';
  const cfg = {
    mode, environment: mode === 'sandbox' ? 'sandbox' : mode, production: false,
    flightEnabled: bool(env.SNAPPTRIP_FLIGHT_ENABLED), hotelEnabled: bool(env.SNAPPTRIP_HOTEL_ENABLED),
    readApproved: bool(env.SNAPPTRIP_SANDBOX_READ_APPROVED), mutationsApproved: bool(env.SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED),
    flightBaseUrl: env.SNAPPTRIP_FLIGHT_SANDBOX_BASE_URL || '', hotelBaseUrl: env.SNAPPTRIP_HOTEL_SANDBOX_BASE_URL || '',
  };
  // Secrets are held in closures so JSON/log/inspect of the config never shows them.
  const fk = env.SNAPPTRIP_FLIGHT_SANDBOX_API_KEY || '', hk = env.SNAPPTRIP_HOTEL_SANDBOX_API_KEY || '';
  Object.defineProperty(cfg, 'secret', { enumerable: false, value: svc => (svc === 'flight' ? fk : svc === 'hotel' ? hk : '') });
  Object.defineProperty(cfg, 'toJSON', { enumerable: false, value: () => ({ mode, flightEnabled: cfg.flightEnabled, hotelEnabled: cfg.hotelEnabled, keyConfigured: { flight: !!fk, hotel: !!hk } }) });
  if (fk && hk && fk === hk) fail('KEY_REUSE', 'flight and hotel keys must be separate');
  return Object.freeze(cfg);
}
// Validates a sandbox base URL exactly. Production host or first-swagger-server is never accepted.
function validateBaseUrl(service, raw) {
  let u; try { u = new URL(raw); } catch { fail('BASE_URL_INVALID', 'invalid base url'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || u.port) fail('BASE_URL_INVALID', 'https origin only');
  if (PROD_HOSTS.includes(u.hostname)) fail('PRODUCTION_REFUSED', 'production host refused');
  if (service === 'flight') { if (u.hostname !== FLIGHT_SANDBOX_HOST || u.pathname.replace(/\/$/, '') !== FLIGHT_SANDBOX_PREFIX) fail('BASE_URL_NOT_ALLOWLISTED', 'flight host not allowlisted'); return { origin: u.origin, prefix: FLIGHT_SANDBOX_PREFIX }; }
  // hotel: no isolated sandbox is confirmed; only an explicit future allowlist may be injected by the integrator.
  fail('HOTEL_SANDBOX_BLOCKED', 'no verified isolated hotel sandbox host');
}

// ---------- capability registry: service x supplier x environment ----------
class CapabilityRegistry {
  constructor() { this.m = new Map(); }
  register({ service, supplier, environment, operations, evidence, evidenceVersion = EVIDENCE_VERSION, blocked = [] }) {
    if (!['flight', 'hotel'].includes(service)) fail('REGISTRY_BAD_SERVICE');
    if (environment === 'production') fail('PRODUCTION_REFUSED', 'cannot register production');
    this.m.set([service, supplier, environment].join('|'), Object.freeze({ service, supplier, environment, operations: Object.freeze(new Set(operations)), evidence, evidenceVersion, blocked: Object.freeze([...blocked]) }));
  }
  has(service, supplier, environment, op) { const c = this.m.get([service, supplier, environment].join('|')); return !!c && c.operations.has(op); }
  require(service, supplier, environment, op) { if (!this.has(service, supplier, environment, op)) fail('CAPABILITY_ABSENT', `capability absent: ${service}/${supplier}/${environment}/${op}`); return this.m.get([service, supplier, environment].join('|')); }
  list() { return [...this.m.values()].map(c => ({ service: c.service, supplier: c.supplier, environment: c.environment, operations: [...c.operations].sort(), evidence: c.evidence, evidenceVersion: c.evidenceVersion, blocked: c.blocked })); }
}

// Durable internal reference scope: provider/env/account/service are always part of the identity.
const scopeKey = s => [s.provider, s.environment, s.account, s.service].join('/');
function internalRef(scope, opaque) {
  if (typeof opaque !== 'string' || opaque.length < 1 || opaque.length > 512) fail('REF_INVALID', 'opaque ref invalid');
  const digest = crypto.createHash('sha256').update(scopeKey(scope) + '\0' + opaque).digest('hex');
  return { handle: 'sr_' + digest.slice(0, 40), scope: { ...scope }, digest };
}
const sha256 = s => crypto.createHash('sha256').update(typeof s === 'string' ? s : JSON.stringify(s)).digest('hex');
const canonical = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, kk) => (o[kk] = x[kk], o), {}) : x);

module.exports = { SnappError, fail, EVIDENCE, EVIDENCE_VERSION, redact, CUR, money, add, sub, eq, convert, loadConfig, validateBaseUrl, CapabilityRegistry, scopeKey, internalRef, sha256, canonical, FLIGHT_SANDBOX_HOST, FLIGHT_SANDBOX_PREFIX };
