'use strict';
// In-memory stand-in for server/booking/repo.js (MOCKED tests only). Compare-and-set is synchronous (it models a row lock); an await follows it so other tasks can interleave.
const { canTransition } = require('../../server/booking/states');
const tick = () => new Promise(r => setImmediate(r));
function memoryRepo({ crashOnceOn } = {}) {
  const store = new Map(), events = [], inbox = new Set(), R = { store, events, holdExtensions: [], openTx: 0, maxOpenTx: 0, crashed: false };
  const clone = b => b && JSON.parse(JSON.stringify(b));
  R.add = b => store.set(b.id, Object.assign({ status: 'funds_held', provider_ref: null, submit_started_at: null, updated_at: new Date().toISOString(), version: 0, price_snapshot: {} }, b));
  R.get = async id => clone(store.get(id) || null);
  R.casStatus = async (id, from, to, { patch = {}, event = {}, ledger } = {}) => {
    for (const f of from) if (!canTransition(f, to)) { const e = new Error(f + ' -> ' + to); e.code = 'ILLEGAL_TRANSITION'; throw e; }
    if (crashOnceOn === to && !R.crashed) { R.crashed = true; throw new Error('simulated crash before the result was recorded'); }
    const b = store.get(id); R.openTx++; R.maxOpenTx = Math.max(R.maxOpenTx, R.openTx);
    try { if (!b || !from.includes(b.status)) { await tick(); return null; } events.push({ id, kind: event.kind, from: b.status, to }); Object.assign(b, patch, { status: to, version: b.version + 1, updated_at: new Date().toISOString() }); const out = clone(b); await tick(); return out; } finally { R.openTx--; }
  };
  R.markUnknown = async (id, from, to, { event = {}, holdMs }) => {
    const b = store.get(id); R.openTx++;
    try { if (!b || !from.includes(b.status)) { await tick(); return null; } events.push({ id, kind: event.kind, from: b.status, to }); R.holdExtensions.push({ id, holdMs, statusAtExtension: to }); Object.assign(b, { status: to, version: b.version + 1, updated_at: new Date().toISOString() }); const out = clone(b); await tick(); return out; } finally { R.openTx--; }
  };
  R.insertInbox = async e => { const k = e.provider + '|' + e.eventKey; if (inbox.has(k)) return false; inbox.add(k); return true; };
  R.list = async statuses => Array.from(store.values()).filter(b => statuses.includes(b.status)).map(clone);
  return R;
}
module.exports = { memoryRepo };
