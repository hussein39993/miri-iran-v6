'use strict';
// Submitting a booking to a provider (Stage 3C milestone 1, SANDBOX). Rules that make it safe:
//  1. the provider is called OUTSIDE any database transaction (a slow provider can never hold locks or exhaust the connection pool);
//  2. the intent is committed BEFORE the call (status `submitting` + submit_started_at), the result is committed AFTER it, each by a compare-and-set;
//  3. a timeout or any unreadable answer is an UNKNOWN outcome: the funds stay held (the hold is extended in the same transaction), nothing is retried;
//  4. a crash between 2 and the result is found by recoverySweep: a stale `submitting` booking becomes `provider_unknown`, it is NEVER submitted again.
const { callProvider } = require('./provider-port');
const { ledgerActionFor } = require('./states');
const HOLD_UNKNOWN_MS = 30 * 24 * 3600 * 1000;   // an unknown outcome keeps the money held for up to 30 days (the ledger maximum) unless a person resolves it earlier

// repo contract (implemented by repo.js for PostgreSQL and by tests/helpers/booking-memory-repo.js):
//   get(id) -> booking | null
//   casStatus(id, fromList, to, { patch, event, ledger }) -> booking | null      atomic compare-and-set; `ledger(client, booking)` runs inside the same transaction (milestone 2)
//   markUnknown(id, fromList, to, { event, holdMs }) -> booking | null           atomic: status change + extension of the wallet hold, funds never become available
async function submitBooking({ repo, provider, bookingId, timeoutMs = 15000, actor = { type: 'system' }, ledger } = {}) {
  const b0 = await repo.get(bookingId); if (!b0) return { ok: false, code: 'NOT_FOUND' };
  if (provider.capabilities.requiresHumanStep) {   // assisted mode: no provider call at all, an operator completes it
    const b = await repo.casStatus(bookingId, ['funds_held'], 'awaiting_operator', { event: { kind: 'assisted_requested', actor } });
    return b ? { ok: true, status: b.status, mode: 'assisted' } : { ok: true, skipped: true, status: (await repo.get(bookingId)).status };
  }
  const started = await repo.casStatus(bookingId, ['funds_held'], 'submitting', { patch: { submit_started_at: new Date() }, event: { kind: 'submit_started', actor, detail: { requestKey: b0.provider_request_key } } });
  if (!started) return { ok: true, skipped: true, status: (await repo.get(bookingId)).status };   // someone else is submitting or it already moved on: never a second call
  const res = await callProvider(() => provider.reserve(started.provider_request_key, { bookingNo: started.booking_no, snapshot: started.price_snapshot }), timeoutMs);   // NO transaction is open here
  if (res.outcome === 'success') {
    const b = await repo.casStatus(bookingId, ['submitting'], 'reserved', { patch: { provider_ref: res.providerRef || null }, event: { kind: 'provider_reserved', actor, detail: { providerRef: res.providerRef || null } } });
    return { ok: !!b, status: b ? b.status : null };
  }
  if (res.outcome === 'failure') {
    const la = ledgerActionFor('submitting', 'failed');
    const b = await repo.casStatus(bookingId, ['submitting'], 'failed', { event: { kind: 'provider_rejected', actor, detail: { code: res.code || null } }, ledger: ledger && ledger.onFailed });
    return { ok: !!b, status: b ? b.status : null, ledgerAction: la.action };
  }
  const b = await repo.markUnknown(bookingId, ['submitting'], 'provider_unknown', { event: { kind: 'provider_unknown', actor, detail: { reason: res.reason || null } }, holdMs: HOLD_UNKNOWN_MS });
  return { ok: !!b, status: b ? b.status : null, unknown: true };
}

// Pure planner: what should the recovery job do with each booking? (never "submit again", never "release")
function planRecovery(bookings, nowMs, { staleMs = 120000, capabilities } = {}) {
  return bookings.map(b => {
    const age = nowMs - new Date(b.submit_started_at || b.updated_at).getTime();
    if (b.status === 'submitting' && age >= staleMs) return { id: b.id, action: 'mark_unknown', why: 'crash or lost result after the provider call may have started' };
    if (b.status === 'provider_unknown') return capabilities && capabilities.lookup ? { id: b.id, action: 'lookup' } : { id: b.id, action: 'needs_operator', why: 'provider has no status lookup' };
    return { id: b.id, action: 'none' };
  }).filter(a => a.action !== 'none');
}
// Executes the plan. A lookup may only end in a definite state: reserved / ticketed (money handled by milestone 2) or, ONLY when the provider's
// lookup is declared authoritative, "not_found" -> failed (release). Otherwise the booking stays unknown for an operator.
async function recoverySweep({ repo, provider, list, nowMs = Date.now(), staleMs = 120000, actor = { type: 'system' } }) {
  const rows = await list(), plan = planRecovery(rows, nowMs, { staleMs, capabilities: provider.capabilities }), done = [];
  for (const p of plan) {
    const b = rows.find(r => r.id === p.id);
    if (p.action === 'mark_unknown') { const x = await repo.markUnknown(b.id, ['submitting'], 'provider_unknown', { event: { kind: 'recovered_unknown', actor, detail: { why: p.why } }, holdMs: HOLD_UNKNOWN_MS }); done.push({ id: b.id, action: p.action, ok: !!x }); }
    else if (p.action === 'lookup') {
      const r = await callProvider(() => provider.lookup(b.provider_request_key));
      if (r.outcome !== 'success') { done.push({ id: b.id, action: 'lookup', result: 'still_unknown' }); continue; }
      if (r.status === 'reserved') { const x = await repo.casStatus(b.id, ['provider_unknown'], 'reserved', { patch: { provider_ref: r.providerRef || null }, event: { kind: 'resolved_reserved', actor, detail: { by: 'lookup' } } }); done.push({ id: b.id, action: 'lookup', result: 'reserved', ok: !!x }); }
      else if (r.status === 'ticketed') done.push({ id: b.id, action: 'lookup', result: 'ticketed', needsLedger: 'capture' });   // capture happens with the ledger in milestone 2
      else if (r.status === 'not_found' && provider.capabilities.lookupAuthoritative) { const x = await repo.casStatus(b.id, ['provider_unknown'], 'failed', { event: { kind: 'resolved_failed', actor, detail: { by: 'authoritative lookup' } } }); done.push({ id: b.id, action: 'lookup', result: 'failed', ok: !!x, ledgerAction: 'release' }); }
      else done.push({ id: b.id, action: 'lookup', result: 'needs_operator' });
    } else done.push({ id: b.id, action: p.action });
  }
  return done;
}
// Provider events are stored first; the same (provider, eventKey) is processed once. `insertInbox` returns false for a duplicate.
async function acceptEventOnce(repo, evt) { const fresh = await repo.insertInbox(evt); return fresh ? { duplicate: false } : { duplicate: true }; }
module.exports = { submitBooking, planRecovery, recoverySweep, acceptEventOnce, HOLD_UNKNOWN_MS };
