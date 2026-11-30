'use strict';
// In-memory stand-in for PostgreSQL + server/ledger/repo.js. It lets the ledger LOGIC be tested (including concurrency) without a database.
// It emulates the parts of PostgreSQL that the ledger relies on:
//   - row locks held until the end of the transaction (wallet / reservation / intent / idempotency key / audit advisory lock), FIFO queues
//   - rollback of every write of a failed transaction (undo log)
//   - the unique indexes, the CHECK constraints and the deferred "wallet balances match the ledger" trigger of migration 0003
//   - async yield points inside every repo call, so concurrent requests really interleave
// It does NOT run any SQL text: that is covered by tests/live/test_wallet_live.js (needs a real PostgreSQL).
const crypto = require('crypto');
const { num } = require('../../server/ledger/money');
const { chainHash } = require('../../server/customers/audit');

const tick = () => new Promise(r => setImmediate(r));
class Mutex {
  constructor() { this.locked = false; this.q = []; }
  acquire() { return new Promise(res => { const go = () => { this.locked = true; res(() => { this.locked = false; const n = this.q.shift(); if (n) n(); }); }; if (!this.locked) go(); else this.q.push(go); }); }
}
const pgErr = (code, constraint, message) => Object.assign(new Error(message || ('pg ' + code + ' ' + constraint)), { code, constraint });
const MAXB = 10000000000000;

function createFakeLedger({ clock = { t: Date.UTC(2026, 10, 28, 10, 0, 0) }, noLocks = false, failAuditOnce = false } = {}) {
  const st = { customers: [], wallets: [], txs: [], reservations: [], idem: [], intents: [], audit: [], seq: 0, opts: { noLocks, failAuditOnce } };
  const mutexes = new Map(), mx = n => { if (!mutexes.has(n)) mutexes.set(n, new Mutex()); return mutexes.get(n); };
  const uid = () => crypto.randomUUID();
  const D = t => new Date(t === undefined ? clock.t : t);
  const clone = o => (o ? JSON.parse(JSON.stringify(o), (k, v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? new Date(v) : v)) : o);

  async function lockOnce(c, name) { if (c.held.has(name)) return; c.held.set(name, await mx(name).acquire()); }
  const view = w => { if (!w) return null; const cu = st.customers.find(x => x.id === w.customerId) || {}; return { ...w, customerNo: cu.customer_no, customerStatus: cu.status }; };
  const W = id => st.wallets.find(x => x.id === id);
  const T = id => st.txs.find(x => x.id === id);

  function makeClient() {
    const c = { held: new Map(), undo: [], touched: new Set(), created: [] };
    c.query = async (sql, p) => {
      await tick();
      if (/pg_advisory_xact_lock/.test(sql)) { await lockOnce(c, 'advisory:audit'); return { rows: [] }; }
      if (/SELECT hash FROM audit_logs/.test(sql)) { const l = st.audit[st.audit.length - 1]; return { rows: l ? [{ hash: l.hash }] : [] }; }
      if (/INSERT INTO audit_logs/.test(sql)) {
        if (st.opts.failAuditOnce) { st.opts.failAuditOnce = false; throw new Error('audit write failed (test)'); }
        const row = { id: st.audit.length + 1, at: p[0], actor_type: p[1], actor_id: p[2], action: p[3], entity_type: p[4], entity_id: p[5], ip_hash: p[6], meta: JSON.parse(p[7]), prev_hash: p[8], hash: p[9] };
        st.audit.push(row); c.undo.push(() => { st.audit.splice(st.audit.indexOf(row), 1); }); return { rows: [] };
      }
      return { rows: [] }; // SET LOCAL ..., SET TRANSACTION ..., SAVEPOINT ...
    };
    return c;
  }
  // deferred constraint trigger of migration 0003 (checked at COMMIT)
  function commitChecks(c) {
    for (const id of c.touched) {
      const w = W(id); if (!w) continue;
      if (w.version === 0) { if (w.available || w.reserved || w.pending) throw pgErr('P0001', '', 'wallet balances must be zero before the first ledger entry'); continue; }
      const t = st.txs.find(x => x.walletId === id && x.seq === w.version);
      if (!t || t.availableAfter !== w.available || t.reservedAfter !== w.reserved || t.pendingAfter !== w.pending) throw pgErr('P0001', '', 'wallet balances do not match the ledger');
    }
  }
  const db = {
    st, query: async () => ({ rows: [] }),
    async tx(fn) {
      for (let attempt = 0; ; attempt++) {
        const c = makeClient();
        try { const out = await fn(c); commitChecks(c); return out; }
        catch (e) { for (const u of c.undo.reverse()) u(); if ((e.code === '40001' || e.code === '40P01') && attempt < 2) continue; throw e; }
        finally { for (const w of c.created) delete w.creating; for (const rel of c.held.values()) rel(); }
      }
    }
  };

  const repo = {
    async setLocalTimeouts() { await tick(); },
    async findCustomerByNo(c, no) { await tick(); const x = st.customers.find(y => y.customer_no.toUpperCase() === String(no).toUpperCase()); return x ? { id: x.id, customer_no: x.customer_no, status: x.status } : null; },
    async findCustomerById(c, id) { await tick(); const x = st.customers.find(y => y.id === id); return x ? { id: x.id, customer_no: x.customer_no, status: x.status } : null; },
    async ensureWallet(c, customerId) {
      await tick();
      if (!st.customers.some(x => x.id === customerId)) throw pgErr('23503', 'wallets_customer_id_fkey');           // foreign key
      let ex = st.wallets.find(w => w.customerId === customerId); if (ex && !ex.creating) return { id: ex.id, created: false };   // committed row: no lock needed
      await lockOnce(c, 'wallet-create:' + customerId);          // like PostgreSQL's unique index: a second creator waits until the first transaction commits or rolls back
      ex = st.wallets.find(w => w.customerId === customerId); if (ex) return { id: ex.id, created: false };
      const w = { id: uid(), customerId, currency: 'IRT', available: 0, reserved: 0, pending: 0, status: 'active', statusReason: null, version: 0, createdAt: D(), updatedAt: D() };
      w.creating = true; c.created.push(w); st.wallets.push(w); c.touched.add(w.id); c.undo.push(() => { st.wallets.splice(st.wallets.indexOf(w), 1); }); return { id: w.id, created: true };
    },
    async getWalletByCustomerId(c, customerId) { await tick(); return view(clone(st.wallets.find(w => w.customerId === customerId))); },
    async getWalletById(c, id) { await tick(); return view(clone(W(id))); },
    async lockWallet(c, id) { await tick(); if (!st.opts.noLocks) await lockOnce(c, 'wallet:' + id); await tick(); return view(clone(W(id))); },
    async updateBalances(c, id, next, newVersion, oldVersion) {
      await tick(); const w = W(id); if (!w || w.version !== oldVersion) return 0;
      if (next.available < 0 || next.reserved < 0 || next.pending < 0) throw pgErr('23514', 'wallets_check');
      if (next.available > MAXB || next.reserved > MAXB || next.pending > MAXB) throw pgErr('23514', 'wallets_check');
      const old = { ...w }; Object.assign(w, { available: next.available, reserved: next.reserved, pending: next.pending, version: newVersion, updatedAt: D() }); c.touched.add(id); c.undo.push(() => Object.assign(w, old)); return 1;
    },
    async setWalletStatus(c, id, status, reason, by) { await tick(); const w = W(id), old = { ...w }; Object.assign(w, { status, statusReason: reason }); c.undo.push(() => Object.assign(w, old)); },
    async listWallets(c, { q, limit }) { await tick(); return st.wallets.map(view).filter(w => !q || String(w.customerNo).toLowerCase().includes(q.toLowerCase())).slice(0, limit).map(clone); },

    async insertTx(c, e) {
      await tick();
      const shape = { deposit: [e.amount, 0, 0], deposit_pending: [0, 0, e.amount], pending_confirm: [e.amount, 0, -e.amount], pending_cancel: [0, 0, -e.amount], debit: [-e.amount, 0, 0], reserve: [-e.amount, e.amount, 0], release: [e.amount, -e.amount, 0], capture: [0, -e.amount, 0], refund: [e.amount, 0, 0] }[e.kind];
      if (!shape || shape[0] !== e.dAvailable || shape[1] !== e.dReserved || shape[2] !== e.dPending || !(e.amount > 0)) throw pgErr('23514', 'wallet_tx_shape');
      if (e.availableAfter < 0 || e.reservedAfter < 0 || e.pendingAfter < 0) throw pgErr('23514', 'wallet_tx_check');
      if (!!(e.kind === 'refund' || e.kind === 'pending_confirm' || e.kind === 'pending_cancel') !== !!e.relatedTxId) throw pgErr('23514', 'wallet_tx_links');
      if (!!(e.kind === 'reserve' || e.kind === 'release' || e.kind === 'capture') !== !!e.reservationId) throw pgErr('23514', 'wallet_tx_reservation');
      if (st.txs.some(t => t.walletId === e.walletId && t.seq === e.seq)) throw pgErr('23505', 'wallet_tx_seq_uq');
      if (st.txs.some(t => t.idempotencyScope === e.idempotencyScope && t.idempotencyKey === e.idempotencyKey)) throw pgErr('23505', 'wallet_tx_idem_uq');
      if (e.referenceId && ['deposit', 'deposit_pending', 'debit'].includes(e.kind) && st.txs.some(t => t.walletId === e.walletId && t.kind === e.kind && t.referenceType === e.referenceType && t.referenceId === e.referenceId)) throw pgErr('23505', 'wallet_tx_ref_uq');
      if (['pending_confirm', 'pending_cancel'].includes(e.kind) && st.txs.some(t => t.relatedTxId === e.relatedTxId && ['pending_confirm', 'pending_cancel'].includes(t.kind))) throw pgErr('23505', 'wallet_tx_pending_resolution_uq');
      const t = { id: uid(), createdAt: D(), environment: 'sandbox', currency: 'IRT', ...e }; st.txs.push(t); c.undo.push(() => { st.txs.splice(st.txs.indexOf(t), 1); }); return clone(t);
    },
    async getTx(c, id) { await tick(); return clone(T(id)); },
    async getTxForWallet(c, walletId, id) { await tick(); const t = T(id); return t && t.walletId === walletId ? clone(t) : null; },
    async listTx(c, walletId, { limit, beforeSeq }) { await tick(); return st.txs.filter(t => t.walletId === walletId && (beforeSeq === undefined || t.seq < beforeSeq)).sort((a, b) => b.seq - a.seq).slice(0, limit).map(clone); },
    async sumRefunds(c, txId) { await tick(); return st.txs.filter(t => t.relatedTxId === txId && t.kind === 'refund').reduce((s, t) => s + t.amount, 0); },
    async findPendingResolution(c, txId) { await tick(); return clone(st.txs.find(t => t.relatedTxId === txId && ['pending_confirm', 'pending_cancel'].includes(t.kind))) || null; },
    async sumCustomerCredits24h(c, walletId) { await tick(); return st.txs.filter(t => t.walletId === walletId && t.actorType === 'customer' && ['deposit', 'deposit_pending'].includes(t.kind) && clock.t - +t.createdAt < 86400000).reduce((s, t) => s + t.amount, 0); },
    async walletIdOfTx(c, id) { await tick(); const t = T(id); return t ? t.walletId : null; },

    async insertReservation(c, x) {
      await tick();
      if (x.referenceId && st.reservations.some(r => r.walletId === x.walletId && r.referenceType === x.referenceType && r.referenceId === x.referenceId)) throw pgErr('23505', 'wallet_reservation_ref_uq');
      const r = { id: x.id, walletId: x.walletId, amount: x.amount, captured: 0, released: 0, status: 'active', referenceType: x.referenceType, referenceId: x.referenceId, expiresAt: x.expiresAt, createdAt: D(), updatedAt: D() };
      st.reservations.push(r); c.undo.push(() => { st.reservations.splice(st.reservations.indexOf(r), 1); }); return { ...clone(r), remaining: r.amount };
    },
    async walletIdOfReservation(c, id) { await tick(); const r = st.reservations.find(x => x.id === id); return r ? r.walletId : null; },
    async lockReservation(c, id) { await tick(); await lockOnce(c, 'res:' + id); const r = st.reservations.find(x => x.id === id); return r ? { ...clone(r), remaining: r.amount - r.captured - r.released } : null; },
    async updateReservation(c, id, x) {
      await tick(); const r = st.reservations.find(y => y.id === id), old = { ...r };
      if (x.captured + x.released > r.amount) throw pgErr('23514', 'wallet_reservations_amounts');
      Object.assign(r, { captured: x.captured, released: x.released, status: x.status, updatedAt: D() }); c.undo.push(() => Object.assign(r, old)); return { ...clone(r), remaining: r.amount - r.captured - r.released };
    },
    async listReservations(c, walletId, { activeOnly, limit }) { await tick(); return st.reservations.filter(r => r.walletId === walletId && (!activeOnly || r.status === 'active')).slice(0, limit).map(r => ({ ...clone(r), remaining: r.amount - r.captured - r.released })); },
    async activeReservationRemaining(c, walletId) { await tick(); return st.reservations.filter(r => r.walletId === walletId && r.status === 'active').reduce((s, r) => s + r.amount - r.captured - r.released, 0); },
    async findExpiredReservations(c, limit) { await tick(); return st.reservations.filter(r => r.status === 'active' && r.expiresAt && +r.expiresAt < clock.t).slice(0, limit).map(r => ({ ...clone(r), remaining: r.amount - r.captured - r.released })); },

    async claimIdempotency(c, x) {
      await tick(); await lockOnce(c, 'idem:' + x.scope + '|' + x.key);   // a concurrent request with the same key waits here until the first transaction ends
      const ex = st.idem.find(r => r.scope === x.scope && r.key === x.key);
      if (ex) return { fresh: false, existing: { id: ex.id, operation: ex.operation, request_hash: ex.requestHash, response: ex.response ? clone(ex.response) : null } };
      const row = { id: ++st.seq, scope: x.scope, key: x.key, operation: x.operation, requestHash: x.requestHash, response: null }; st.idem.push(row); c.undo.push(() => { st.idem.splice(st.idem.indexOf(row), 1); }); return { fresh: true, id: row.id };
    },
    async saveIdempotency(c, id, txId, response) { await tick(); const r = st.idem.find(y => y.id === id); r.response = clone(response); r.txId = txId; },

    async insertIntent(c, x) { await tick(); const i = { id: x.id, walletId: x.walletId, provider: x.provider, amount: x.amount, currency: 'IRT', status: 'pending', providerRef: x.providerRef, depositTxId: x.depositTxId, resolutionTxId: null, createdAt: D(), updatedAt: D(), resolvedAt: null }; st.intents.push(i); c.undo.push(() => { st.intents.splice(st.intents.indexOf(i), 1); }); return clone(i); },
    async getIntent(c, id) { await tick(); return clone(st.intents.find(i => i.id === id)) || null; },
    async lockIntent(c, id) { await tick(); await lockOnce(c, 'intent:' + id); return clone(st.intents.find(i => i.id === id)) || null; },
    async resolveIntent(c, id, status, txId, providerRef) { await tick(); const i = st.intents.find(y => y.id === id), old = { ...i }; Object.assign(i, { status, resolutionTxId: txId, providerRef: providerRef || i.providerRef, resolvedAt: D(), updatedAt: D() }); c.undo.push(() => Object.assign(i, old)); return clone(i); },
    async walletIdOfIntent(c, id) { await tick(); const i = st.intents.find(x => x.id === id); return i ? i.walletId : null; },

    async ledgerTotals(c, walletId) { await tick(); const r = st.txs.filter(t => t.walletId === walletId); return { count: r.length, maxSeq: r.reduce((m, t) => Math.max(m, t.seq), 0), available: r.reduce((s, t) => s + t.dAvailable, 0), reserved: r.reduce((s, t) => s + t.dReserved, 0), pending: r.reduce((s, t) => s + t.dPending, 0) }; },
    async lastTx(c, walletId) { await tick(); const r = st.txs.filter(t => t.walletId === walletId).sort((a, b) => b.seq - a.seq)[0]; return r ? clone(r) : null; },
    async unresolvedPendingTotal(c, walletId) { await tick(); return st.txs.filter(p => p.walletId === walletId && p.kind === 'deposit_pending' && !st.txs.some(x => x.relatedTxId === p.id && ['pending_confirm', 'pending_cancel'].includes(x.kind))).reduce((s, p) => s + p.amount, 0); },
    async walletIdsAfter(c, afterId, limit) { await tick(); return st.wallets.map(w => w.id).sort().filter(id => !afterId || id > afterId).slice(0, limit); }
  };
  // audit-chain reader compatible with verifyChain(db)
  const auditDb = { query: async (sql, p) => ({ rows: st.audit.filter(r => r.id > p[0]).slice(0, p[1]) }) };
  const addCustomer = (extra = {}) => { const n = st.customers.length + 1, cu = { id: uid(), customer_no: 'MI-TEST' + String(n).padStart(4, '0'), status: 'active', ...extra }; st.customers.push(cu); return cu; };
  return { st, db, repo, auditDb, clock, addCustomer, W, T, chainHash, num };
}
module.exports = { createFakeLedger };
