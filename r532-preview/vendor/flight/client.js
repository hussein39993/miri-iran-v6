'use strict';
// SnappTrip flight client. Stateless over an injected guarded transport. Outcomes follow ProviderPort semantics:
// { outcome:'success'|'failure'|'unknown'|'no_results' ...}. Mutations are never retried here; the orchestrator owns intents.
const { fail, EVIDENCE } = require('../core');
const { validateSearch } = require('./validate');
const { mapSearch, mapBook, mapInquiry, mapPenalty, mapCancel } = require('./mapper');

const HTTP_CLASS = { 400: ['VALIDATION', false], 401: ['AUTH', false], 402: ['SUPPLIER_WALLET_INSUFFICIENT', false], 403: ['CONFIGURATION', false], 409: ['IN_PROGRESS_OR_DUPLICATE', false], 410: ['EXPIRED', false], 429: ['RATE_LIMITED', true] };
function classify(res) {
  switch (res.kind) {
    case 'ok': return null;
    case 'http_error': { const [code, retryable] = HTTP_CLASS[res.status] || (res.status >= 500 ? ['UPSTREAM_ERROR', true] : ['HTTP_' + res.status, false]); return { outcome: 'failure', code, retryable, status: res.status }; }
    case 'circuit_open': return { outcome: 'failure', code: 'CIRCUIT_OPEN', retryable: true };
    default: return { outcome: 'unknown', reason: res.kind + (res.reason ? ':' + res.reason : '') };   // timeout, network, malformed, bad_json, redirect, too_large
  }
}
class SnappFlightClient {
  constructor({ transport, registry, environment, account = 'acct-synthetic', now = Date.now }) {
    Object.assign(this, { t: transport, registry, environment, account, now });
    this.scope = Object.freeze({ provider: 'snapptrip', environment, account, service: 'flight' });
  }
  _cap(op) { this.registry.require('flight', 'snapptrip', this.environment, op); }
  async search(req) {
    this._cap('search');
    const v = validateSearch(req, { now: this.now() });
    const res = await this.t.execute('search', { body: v.body });
    const c = classify(res); if (c) return c;
    const m = mapSearch(res.json); if (!m.ok) return { outcome: 'failure', code: 'MALFORMED', retryable: false, detail: m.detail };
    // Direct-only is applied locally (no undocumented upstream flag).
    const offers = v.directOnly ? m.offers.filter(o => o.legs.every(l => l.stops === 0)) : m.offers;
    if (m.status === 'NO_RESULTS' || offers.length === 0) return { outcome: 'no_results', searchId: m.searchId, query: v };
    return { outcome: 'success', searchId: m.searchId, offers, query: v, evidence: this.registry.require('flight', 'snapptrip', this.environment, 'search').evidence };
  }
  // MUTATION. Caller must have persisted an operation intent first.
  async book({ fareSourceCode, contact, passengers }) {
    this._cap('book');
    const res = await this.t.execute('book', { body: { fareSourceCode, phoneNumber: contact.phoneNumber, email: contact.email, passengers } });
    const c = classify(res); if (c) return c.outcome === 'failure' && c.code === 'EXPIRED' ? { ...c, bookCreated: false } : c;
    const m = mapBook(res.json); if (!m.ok) return { outcome: 'unknown', reason: 'malformed_book_response' }; // upstream may have created a booking: never retry
    return { outcome: 'success', bookId: m.bookId, trackingCode: m.trackingCode, payment: m.payment, bookedAt: this.now(), expiresAt: this.now() + 15 * 60000 };
  }
  async issue(bookId) {   // MUTATION
    this._cap('issue');
    const res = await this.t.execute('issue', { body: { bookId } });
    const c = classify(res); if (c) return c;
    // 200 is NOT ticket success: return the raw documented status for the lifecycle to interpret.
    const st = res.json && typeof res.json === 'object' ? (res.json.status ?? res.json.state ?? null) : null;
    return { outcome: 'success', status: typeof st === 'string' ? st : 'UNKNOWN', ticketed: false };
  }
  async inquiry(bookId) {
    this._cap('inquiry');
    const res = await this.t.execute('inquiry', { pathParams: { bookId } });
    const c = classify(res); if (c) return c;
    const m = mapInquiry(res.json); if (!m.ok) return { outcome: 'unknown', reason: 'malformed_inquiry' };
    return { outcome: 'success', inquiry: m };
  }
  async penalty(req) {
    this._cap('penalty');
    if (![1, 2, 3, 4, 5].includes(req.reasonId) || !Array.isArray(req.ticketSerials) || !req.ticketSerials.length) fail('PENALTY_REQUEST_INVALID');
    const res = await this.t.execute('penalty', { body: { trackingCode: req.trackingCode, routeId: req.routeId, ticketSerials: req.ticketSerials, reasonId: req.reasonId } });
    const c = classify(res); if (c) return c;
    const m = mapPenalty(res.json, req); if (!m.ok) return { outcome: 'failure', code: 'MALFORMED', retryable: false, detail: m.detail };
    return { outcome: 'success', quote: m };
  }
  async cancel(req) {   // MUTATION
    this._cap('cancel');
    const body = { trackingCode: req.trackingCode, reasonId: req.reasonId, routeId: req.routeId, ticketSerials: req.ticketSerials }; if (req.phone) body.phone = req.phone;
    const res = await this.t.execute('cancel', { body });
    const c = classify(res); if (c) return c;
    const m = mapCancel(res.json); if (!m.ok) return { outcome: 'unknown', reason: 'malformed_cancel' };
    return { outcome: 'success', acceptedOnly: true };
  }
}
const FLIGHT_OPERATIONS = ['search', 'book', 'issue', 'inquiry', 'penalty', 'cancel'];
module.exports = { SnappFlightClient, classify, FLIGHT_OPERATIONS };
