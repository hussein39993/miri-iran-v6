'use strict';
// Wallet ledger service (Stage 3B Part 1, SANDBOX only). Currency: Iranian Toman (IRT), whole numbers.
//
// Every money operation runs inside ONE database transaction, in this fixed order (so concurrent requests can never deadlock or double-spend):
//   1. claim the idempotency key (a repeated key waits for the first request, then replays its stored answer)
//   2. lock the wallet row (SELECT ... FOR UPDATE): all balance changes of one wallet are serialised here
//   3. check permissions and business rules against the freshly locked balances
//   4. append one immutable ledger row and update the wallet (optimistic version check + a deferred DB trigger re-verify the result)
//   5. write the hash-chained audit row, store the answer under the idempotency key, COMMIT
// If anything fails, everything (including the idempotency claim) is rolled back, so a failed request can be retried with the same key.
const crypto = require('crypto');
const { AppError } = require('../errors');
const M = require('./money');
const { writeAudit, stable } = require('../customers/audit');
const { usableProvider } = require('./providers');

const iso = d => (d instanceof Date ? d.toISOString() : d ? new Date(d).toISOString() : null);
const refView = (type, id) => (id ? { type, id } : null);
const walletView = w => ({ id: w.id, customerNo: w.customerNo, currency: M.CURRENCY, currencyUnit: M.UNIT, status: w.status, statusReason: w.statusReason || null,
  availableToman: w.available, reservedToman: w.reserved, pendingToman: w.pending, totalToman: w.available + w.reserved, version: w.version, environment: 'sandbox', createdAt: iso(w.createdAt), updatedAt: iso(w.updatedAt) });
const txView = (t, admin) => ({ id: t.id, seq: t.seq, kind: t.kind, amountToman: t.amount, currency: M.CURRENCY,
  effect: { availableToman: t.dAvailable, reservedToman: t.dReserved, pendingToman: t.dPending },
  balanceAfter: { availableToman: t.availableAfter, reservedToman: t.reservedAfter, pendingToman: t.pendingAfter },
  reference: refView(t.referenceType, t.referenceId), reservationId: t.reservationId || null, relatedTransactionId: t.relatedTxId || null, description: t.description || null, environment: 'sandbox', createdAt: iso(t.createdAt),
  ...(admin ? { actorType: t.actorType, actorId: t.actorId, idempotencyKey: t.idempotencyKey, provider: t.provider || null, providerRef: t.providerRef || null } : {}) });
const reservationView = r => ({ id: r.id, currency: M.CURRENCY, amountToman: r.amount, capturedToman: r.captured, releasedToman: r.released, remainingToman: r.remaining, status: r.status, reference: refView(r.referenceType, r.referenceId), expiresAt: iso(r.expiresAt), createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt) });
const intentView = i => ({ id: i.id, provider: i.provider, currency: M.CURRENCY, amountToman: i.amount, status: i.status, providerRef: i.providerRef || null, depositTransactionId: i.depositTxId || null, resolutionTransactionId: i.resolutionTxId || null, createdAt: iso(i.createdAt), resolvedAt: iso(i.resolvedAt) });

const effectiveStatus = w => (w.status === 'closed' || w.customerStatus === 'closed' ? 'closed' : (w.status === 'frozen' || w.customerStatus === 'suspended' ? 'frozen' : 'active'));
const FROZEN_BLOCKS = new Set(['debit', 'reserve']); // a frozen wallet can still settle what already exists (release, capture, refund, pending results)
const staffOnly = a => { if (!a || (a.type !== 'admin' && a.type !== 'system')) throw new AppError(403, 'FORBIDDEN', 'This operation is not allowed.'); };

function createLedgerService({ db, repo, cfg, logger = {}, now = () => new Date() }) {
  const log = (l, m, x) => { try { if (logger[l]) logger[l](m, x); } catch (_) { /* never break on logging */ } };
  const audit = (c, ctx, e) => writeAudit(c, { ipHash: (ctx && ctx.ipHash) || null, ...e }, now);
  const hashRequest = (operation, target, params) => crypto.createHash('sha256').update(stable([operation, target, params])).digest('hex');

  function assertAllowed(op, actor, w) {
    const st = effectiveStatus(w);
    if (st === 'closed') throw new AppError(403, 'WALLET_CLOSED', 'This wallet is closed.');
    if (actor.type === 'customer') {
      if (w.customerStatus !== 'active') throw new AppError(403, 'ACCOUNT_RESTRICTED', 'This account is restricted. Wallet changes are not allowed.');
      if (st === 'frozen') throw new AppError(403, 'WALLET_FROZEN', 'This wallet is frozen.');
    } else if (st === 'frozen' && FROZEN_BLOCKS.has(op)) throw new AppError(403, 'WALLET_FROZEN', 'This wallet is frozen.');
  }
  function mapDbError(e) {
    if (e instanceof AppError) return e;
    const c = e && e.code, k = String((e && e.constraint) || '');
    if (c === '23505' && k === 'wallet_tx_ref_uq') return new AppError(409, 'DUPLICATE_REFERENCE', 'A transaction with this business reference already exists for this wallet.');
    if (c === '23505' && k === 'wallet_reservation_ref_uq') return new AppError(409, 'DUPLICATE_RESERVATION', 'A reservation with this business reference already exists for this wallet.');
    if (c === '23505' && k === 'wallet_tx_seq_uq') return new AppError(409, 'CONCURRENT_UPDATE', 'The wallet changed while processing. Nothing was changed; retry.');
    if (c === '23505' && k === 'wallet_tx_pending_resolution_uq') return new AppError(409, 'PENDING_ALREADY_RESOLVED', 'This pending deposit was already confirmed or cancelled.');
    if (c === '23505' && (k === 'wallet_idem_uq' || k === 'wallet_tx_idem_uq')) return new AppError(409, 'IDEMPOTENCY_IN_PROGRESS', 'The same request is still being processed. Retry shortly.');
    if (c === '23503') return new AppError(404, 'NOT_FOUND', 'The referenced record does not exist.');
    if (c === '55P03' || c === '57014') return new AppError(503, 'WALLET_BUSY', 'The wallet is busy. Please retry with the same Idempotency-Key.');
    if (c === '23514' || String(e && e.message).includes('wallet balances do not match')) { log('error', 'ledger constraint rejected a write (this is a bug)', { code: c, constraint: k }); return new AppError(409, 'LEDGER_CONSTRAINT', 'The operation was rejected by a ledger safety check. Nothing was changed.'); }
    return e;
  }
  async function provisionInTx(c, customerId, ctx) {
    const e = await repo.ensureWallet(c, customerId);
    if (e && e.created) await audit(c, ctx, { actorType: 'system', action: 'wallet_created', entityType: 'wallet', entityId: e.id, meta: { customerId, currency: M.CURRENCY } });
    return e;
  }
  // Finds + locks the wallet a request targets. Customers can only ever reach their own wallet.
  async function resolveWallet(c, actor, target, ctx) {
    if (actor.type === 'customer' && target.customerId !== actor.id) throw new AppError(403, 'FORBIDDEN', 'This operation is not allowed.');
    let walletId = null;
    if (target.customerId || target.customerNo) {
      const cust = target.customerId ? await repo.findCustomerById(c, target.customerId) : await repo.findCustomerByNo(c, target.customerNo);
      if (!cust) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
      walletId = (await provisionInTx(c, cust.id, ctx)).id;
    } else if (target.reservationId) { walletId = await repo.walletIdOfReservation(c, target.reservationId); if (!walletId) throw new AppError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.'); }
    else if (target.transactionId) { walletId = await repo.walletIdOfTx(c, target.transactionId); if (!walletId) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found.'); }
    else if (target.intentId) { walletId = await repo.walletIdOfIntent(c, target.intentId); if (!walletId) throw new AppError(404, 'INTENT_NOT_FOUND', 'Payment intent not found.'); }
    else throw new AppError(500, 'INTERNAL_ERROR', 'No wallet target.');
    const w = await repo.lockWallet(c, walletId);
    if (!w) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
    return w;
  }
  // Appends one ledger row and moves the wallet. `w` must be the row returned by lockWallet() in this same transaction.
  async function post(c, w, actor, idem, s) {
    const next = { available: w.available + s.dA, reserved: w.reserved + s.dR, pending: w.pending + s.dP };
    if (next.available < 0) throw new AppError(409, 'INSUFFICIENT_FUNDS', 'Not enough available balance.', { availableToman: w.available, requestedToman: s.amount });
    if (next.reserved < 0 || next.pending < 0) throw new AppError(409, 'LEDGER_INVARIANT', 'The operation would make a balance negative. Nothing was changed.');
    if (next.available > M.MAX_BALANCE || next.reserved > M.MAX_BALANCE || next.pending > M.MAX_BALANCE) throw new AppError(409, 'BALANCE_LIMIT_EXCEEDED', 'The balance limit would be exceeded.', { maxBalanceToman: M.MAX_BALANCE });
    const seq = w.version + 1;
    const t = await repo.insertTx(c, { walletId: w.id, seq, kind: s.kind, amount: s.amount, dAvailable: s.dA, dReserved: s.dR, dPending: s.dP, availableAfter: next.available, reservedAfter: next.reserved, pendingAfter: next.pending,
      referenceType: s.reference ? s.reference.type : null, referenceId: s.reference ? s.reference.id : null, reservationId: s.reservationId || null, relatedTxId: s.relatedTxId || null,
      idempotencyScope: idem.scope, idempotencyKey: idem.key, actorType: actor.type, actorId: String(actor.id), description: s.description || null, provider: s.provider || null, providerRef: s.providerRef || null });
    if ((await repo.updateBalances(c, w.id, next, seq, w.version)) !== 1) throw new AppError(409, 'CONCURRENT_UPDATE', 'The wallet changed while processing. Nothing was changed; retry.');
    return { tx: t, wallet: { ...w, ...next, version: seq, updatedAt: now() } };
  }
  const done = (actor, r, action, extra = {}, response = {}) => ({
    entryId: r.tx.id, auditAction: action, auditMeta: { transactionId: r.tx.id, kind: r.tx.kind, amountToman: r.tx.amount, currency: M.CURRENCY, availableAfterToman: r.tx.availableAfter, reservedAfterToman: r.tx.reservedAfter, pendingAfterToman: r.tx.pendingAfter, customerNo: r.wallet.customerNo, ...extra },
    response: { transaction: txView(r.tx, actor.type !== 'customer'), wallet: walletView(r.wallet), ...response }
  });

  // The transaction skeleton shared by every money operation. `mutate(c, wallet, idem)` returns done(...).
  async function run({ actor, ctx = {}, idemKey, operation, target, params, mutate }) {
    const key = M.idempotencyKey(idemKey), scope = actor.type + ':' + actor.id, requestHash = hashRequest(operation, target, params);
    try {
      return await db.tx(async c => {
        await repo.setLocalTimeouts(c);
        const claim = await repo.claimIdempotency(c, { scope, key, operation, requestHash });
        if (!claim.fresh) {
          const ex = claim.existing;
          if (!ex) throw new AppError(409, 'IDEMPOTENCY_IN_PROGRESS', 'The same request is still being processed. Retry shortly.');
          if (ex.request_hash !== requestHash || ex.operation !== operation) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request. Use a new key.');
          if (!ex.response) throw new AppError(409, 'IDEMPOTENCY_IN_PROGRESS', 'The same request is still being processed. Retry shortly.');
          return { ...ex.response, idempotentReplay: true };
        }
        const w = await resolveWallet(c, actor, target, ctx);
        assertAllowed(operation, actor, w);
        const out = await mutate(c, w, { scope, key });
        await audit(c, ctx, { actorType: actor.type, actorId: actor.id, action: out.auditAction, entityType: 'wallet', entityId: w.id, meta: out.auditMeta });
        await repo.saveIdempotency(c, claim.id, out.entryId, out.response);
        return { ...out.response, idempotentReplay: false };
      });
    } catch (e) { throw mapDbError(e); }
  }
  const adminCap = (a, amt) => { if (a.type === 'admin' && amt > cfg.adminMaxToman) throw new AppError(422, 'LIMIT_EXCEEDED', 'The amount is above the admin sandbox limit.', { amountToman: 'above_admin_limit', maxToman: cfg.adminMaxToman }); };
  const refOf = (t, id) => (id ? { type: t, id } : null);

  // ================= operations (staff: admin / system) =================
  const deposit = async p => { staffOnly(p.actor); adminCap(p.actor, p.amount);
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: 'deposit', target: p.target, params: { amount: p.amount, reference: p.reference, description: p.description },
      mutate: async (c, w, idem) => done(p.actor, await post(c, w, p.actor, idem, { kind: 'deposit', amount: p.amount, dA: p.amount, dR: 0, dP: 0, reference: p.reference, description: p.description, provider: 'sandbox' }), 'wallet_deposit', { reason: p.description }) }); };

  const debit = async p => { staffOnly(p.actor); adminCap(p.actor, p.amount);
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: 'debit', target: p.target, params: { amount: p.amount, reference: p.reference, description: p.description },
      mutate: async (c, w, idem) => done(p.actor, await post(c, w, p.actor, idem, { kind: 'debit', amount: p.amount, dA: -p.amount, dR: 0, dP: 0, reference: p.reference, description: p.description }), 'wallet_debit', { reason: p.description }) }); };

  const reserve = async p => { staffOnly(p.actor); adminCap(p.actor, p.amount);
    const ttl = p.expiresInSec || cfg.reservationDefaultTtlSec;
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: 'reserve', target: p.target, params: { amount: p.amount, reference: p.reference, description: p.description, ttl },
      mutate: async (c, w, idem) => {
        const id = crypto.randomUUID();
        const res = await repo.insertReservation(c, { id, walletId: w.id, amount: p.amount, referenceType: p.reference ? p.reference.type : null, referenceId: p.reference ? p.reference.id : null, expiresAt: new Date(now().getTime() + ttl * 1000) });
        const r = await post(c, w, p.actor, idem, { kind: 'reserve', amount: p.amount, dA: -p.amount, dR: p.amount, dP: 0, reference: p.reference, reservationId: id, description: p.description });
        return done(p.actor, r, 'wallet_reserve', { reservationId: id, reason: p.description }, { reservation: reservationView(res) });
      } }); };

  // release (money back to available) and capture (reserved money is spent) share one implementation.
  const settle = async (kind, p) => { staffOnly(p.actor); if (p.amount !== null) adminCap(p.actor, p.amount);
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: kind, target: { reservationId: p.reservationId }, params: { amount: p.amount, description: p.description },
      mutate: async (c, w, idem) => {
        const res = await repo.lockReservation(c, p.reservationId);
        if (!res || res.walletId !== w.id) throw new AppError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');
        if (res.status !== 'active') throw new AppError(409, 'RESERVATION_NOT_ACTIVE', 'This reservation is already fully settled.');
        const amt = p.amount === null ? res.remaining : p.amount;
        if (amt > res.remaining) throw new AppError(409, 'RESERVATION_INSUFFICIENT', 'The amount is larger than what is still reserved.', { remainingToman: res.remaining, requestedToman: amt });
        const capturing = kind === 'capture';
        const r = await post(c, w, p.actor, idem, { kind, amount: amt, dA: capturing ? 0 : amt, dR: -amt, dP: 0, reservationId: res.id, reference: refOf(res.referenceType, res.referenceId), description: p.description, provider: null });
        const captured = res.captured + (capturing ? amt : 0), released = res.released + (capturing ? 0 : amt);
        const upd = await repo.updateReservation(c, res.id, { captured, released, status: captured + released === res.amount ? 'settled' : 'active' });
        return done(p.actor, r, 'wallet_' + kind, { reservationId: res.id, reason: p.description }, { reservation: reservationView(upd) });
      } }); };
  const release = p => settle('release', p), capture = p => settle('capture', p);

  const refund = async p => { staffOnly(p.actor); if (p.amount !== null) adminCap(p.actor, p.amount);
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: 'refund', target: { transactionId: p.transactionId }, params: { amount: p.amount, description: p.description },
      mutate: async (c, w, idem) => {
        const orig = await repo.getTxForWallet(c, w.id, p.transactionId);
        if (!orig) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found.');
        if (orig.kind !== 'debit' && orig.kind !== 'capture') throw new AppError(409, 'REFUND_NOT_ALLOWED', 'Only a debit or a captured reservation can be refunded.');
        const left = orig.amount - (await repo.sumRefunds(c, orig.id)), amt = p.amount === null ? left : p.amount;
        if (left <= 0 || amt > left) throw new AppError(409, 'REFUND_EXCEEDS_ORIGINAL', 'The refund is larger than the amount that can still be refunded.', { refundableToman: left, requestedToman: amt });
        const r = await post(c, w, p.actor, idem, { kind: 'refund', amount: amt, dA: amt, dR: 0, dP: 0, relatedTxId: orig.id, reference: refOf(orig.referenceType, orig.referenceId), description: p.description });
        return done(p.actor, r, 'wallet_refund', { relatedTransactionId: orig.id, refundableAfterToman: left - amt, reason: p.description });
      } }); };

  const depositPending = async p => { staffOnly(p.actor); adminCap(p.actor, p.amount);
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: 'deposit_pending', target: p.target, params: { amount: p.amount, reference: p.reference, description: p.description },
      mutate: async (c, w, idem) => done(p.actor, await post(c, w, p.actor, idem, { kind: 'deposit_pending', amount: p.amount, dA: 0, dR: 0, dP: p.amount, reference: p.reference, description: p.description, provider: 'sandbox' }), 'wallet_deposit_pending', { reason: p.description }) }); };

  // Resolves a pending deposit: confirm = pending -> available, cancel = pending removed. Exactly once (DB unique index + check below).
  async function resolvePendingTx(c, w, actor, idem, pendingTxId, confirm, description) {
    const orig = await repo.getTxForWallet(c, w.id, pendingTxId);
    if (!orig) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found.');
    if (orig.kind !== 'deposit_pending') throw new AppError(409, 'NOT_A_PENDING_DEPOSIT', 'This transaction is not a pending deposit.');
    if (await repo.findPendingResolution(c, orig.id)) throw new AppError(409, 'PENDING_ALREADY_RESOLVED', 'This pending deposit was already confirmed or cancelled.');
    return post(c, w, actor, idem, { kind: confirm ? 'pending_confirm' : 'pending_cancel', amount: orig.amount, dA: confirm ? orig.amount : 0, dR: 0, dP: -orig.amount, relatedTxId: orig.id, reference: refOf(orig.referenceType, orig.referenceId), description, provider: orig.provider });
  }
  const settlePending = async (confirm, p) => { staffOnly(p.actor);
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: confirm ? 'pending_confirm' : 'pending_cancel', target: { transactionId: p.transactionId }, params: { description: p.description },
      mutate: async (c, w, idem) => { const r = await resolvePendingTx(c, w, p.actor, idem, p.transactionId, confirm, p.description); return done(p.actor, r, confirm ? 'wallet_pending_confirm' : 'wallet_pending_cancel', { relatedTransactionId: r.tx.relatedTxId, reason: p.description }); } }); };
  const confirmPending = p => settlePending(true, p), cancelPending = p => settlePending(false, p);

  // ================= customer operations (sandbox test money only) =================
  async function creditCaps(c, w, amount) {
    if (amount > cfg.selfDepositMaxToman) throw new AppError(422, 'LIMIT_EXCEEDED', 'The amount is above the sandbox limit per request.', { amountToman: 'above_limit', maxToman: cfg.selfDepositMaxToman });
    const used = await repo.sumCustomerCredits24h(c, w.id);
    if (used + amount > cfg.selfDepositDailyToman) throw new AppError(422, 'DAILY_LIMIT_EXCEEDED', 'The sandbox daily limit would be exceeded.', { dailyLimitToman: cfg.selfDepositDailyToman, usedTodayToman: used, remainingTodayToman: Math.max(0, cfg.selfDepositDailyToman - used) });
  }
  async function selfDeposit(p) {
    if (p.actor.type !== 'customer') throw new AppError(403, 'FORBIDDEN', 'This operation is not allowed.');
    if (!cfg.selfDeposit) throw new AppError(403, 'SELF_DEPOSIT_DISABLED', 'Sandbox self-deposit is switched off.');
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: 'self_deposit', target: { customerId: p.actor.id }, params: { amount: p.amount },
      mutate: async (c, w, idem) => { await creditCaps(c, w, p.amount); return done(p.actor, await post(c, w, p.actor, idem, { kind: 'deposit', amount: p.amount, dA: p.amount, dR: 0, dP: 0, description: 'Sandbox test deposit', provider: 'sandbox' }), 'wallet_self_deposit'); } });
  }
  // A deposit that waits for a payment result (customer or staff). Creates the intent + a pending ledger row. Only non-live providers work.
  async function createDepositIntent(p) {
    const provider = usableProvider(p.provider || 'sandbox'), customer = p.actor.type === 'customer';
    if (customer && !cfg.selfDeposit) throw new AppError(403, 'SELF_DEPOSIT_DISABLED', 'Sandbox self-deposit is switched off.');
    if (!customer) { staffOnly(p.actor); adminCap(p.actor, p.amount); }
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: 'deposit_intent', target: p.target, params: { amount: p.amount, provider: provider.name },
      mutate: async (c, w, idem) => {
        if (customer) await creditCaps(c, w, p.amount);
        const intentId = crypto.randomUUID(), charge = await provider.createCharge({ intentId, amountToman: p.amount, currency: M.CURRENCY });
        const r = await post(c, w, p.actor, idem, { kind: 'deposit_pending', amount: p.amount, dA: 0, dR: 0, dP: p.amount, reference: { type: 'deposit_intent', id: intentId }, description: 'Deposit waiting for payment result', provider: provider.name, providerRef: charge.providerRef });
        const intent = await repo.insertIntent(c, { id: intentId, walletId: w.id, provider: provider.name, amount: p.amount, providerRef: charge.providerRef, depositTxId: r.tx.id });
        return done(p.actor, r, 'wallet_deposit_intent', { intentId, provider: provider.name }, { intent: intentView(intent) });
      } });
  }
  const resolveDepositIntent = async p => { staffOnly(p.actor);
    return run({ actor: p.actor, ctx: p.ctx, idemKey: p.idemKey, operation: 'intent_resolve', target: { intentId: p.intentId }, params: { outcome: p.outcome, providerRef: p.providerRef || null, description: p.description },
      mutate: async (c, w, idem) => {
        const intent = await repo.lockIntent(c, p.intentId);
        if (!intent || intent.walletId !== w.id) throw new AppError(404, 'INTENT_NOT_FOUND', 'Payment intent not found.');
        if (intent.status !== 'pending') throw new AppError(409, 'INTENT_ALREADY_RESOLVED', 'This payment intent was already resolved.');
        const ok = p.outcome === 'succeeded', r = await resolvePendingTx(c, w, p.actor, idem, intent.depositTxId, ok, p.description);
        const upd = await repo.resolveIntent(c, intent.id, p.outcome, r.tx.id, p.providerRef || null);
        return done(p.actor, r, 'wallet_intent_' + p.outcome, { intentId: intent.id, reason: p.description }, { intent: intentView(upd) });
      } }); };

  // ================= wallet status (admin) =================
  async function setWalletStatus({ actor, ctx = {}, customerNo, status, reason }) {
    staffOnly(actor);
    try {
      return await db.tx(async c => {
        await repo.setLocalTimeouts(c);
        const w = await resolveWallet(c, actor, { customerNo }, ctx);
        if (status === 'closed' && (w.available || w.reserved || w.pending)) throw new AppError(409, 'WALLET_NOT_EMPTY', 'A wallet can only be closed when all balances are zero.', { availableToman: w.available, reservedToman: w.reserved, pendingToman: w.pending });
        if (w.status !== status) {
          await repo.setWalletStatus(c, w.id, status, reason, actor.id);
          await audit(c, ctx, { actorType: actor.type, actorId: actor.id, action: 'wallet_status_changed', entityType: 'wallet', entityId: w.id, meta: { from: w.status, to: status, reason, customerNo: w.customerNo } });
        }
        return { wallet: walletView({ ...w, status, statusReason: reason }) };
      });
    } catch (e) { throw mapDbError(e); }
  }

  // ================= reads =================
  const lim = (v, d = 25, max = 100) => Math.min(max, Math.max(1, Number.isInteger(v) ? v : d));
  async function ownWallet(customerId, ctx) {
    let w = await repo.getWalletByCustomerId(db, customerId);
    if (!w) { try { await db.tx(c => provisionInTx(c, customerId, ctx || {})); } catch (e) { throw mapDbError(e); } w = await repo.getWalletByCustomerId(db, customerId); }
    if (!w) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
    return w;
  }
  const getWallet = async (customerId, ctx) => ({ wallet: walletView(await ownWallet(customerId, ctx)) });
  async function page(w, { limit, before }, admin) {
    const n = lim(limit), rows = await repo.listTx(db, w.id, { limit: n + 1, beforeSeq: before });
    const more = rows.length > n, items = rows.slice(0, n);
    return { currency: M.CURRENCY, transactions: items.map(t => txView(t, admin)), nextBefore: more ? items[items.length - 1].seq : null };
  }
  const listTransactions = async (customerId, q, ctx) => page(await ownWallet(customerId, ctx), q, false);
  async function getTransaction(customerId, id, ctx) {
    const w = await ownWallet(customerId, ctx), t = await repo.getTxForWallet(db, w.id, id);
    if (!t) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found.'); // also the answer for another customer's transaction
    return { transaction: txView(t, false) };
  }
  async function listReservations(customerId, { activeOnly = true, limit } = {}, ctx) {
    const w = await ownWallet(customerId, ctx);
    return { currency: M.CURRENCY, reservations: (await repo.listReservations(db, w.id, { activeOnly, limit: lim(limit) })).map(reservationView) };
  }
  async function adminWallet(customerNo) {
    const cust = await repo.findCustomerByNo(db, customerNo); if (!cust) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    const w = await repo.getWalletByCustomerId(db, cust.id); if (!w) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
    return w;
  }
  const adminGetWallet = async customerNo => { const w = await adminWallet(customerNo); return { wallet: walletView({ ...w }), customerStatus: w.customerStatus, reservations: (await repo.listReservations(db, w.id, { activeOnly: true, limit: 50 })).map(reservationView) }; };
  const adminListTransactions = async (customerNo, q) => page(await adminWallet(customerNo), q, true);
  async function adminListWallets(q, limit) {
    const term = String(q || '').trim().slice(0, 100) || null;
    return { currency: M.CURRENCY, wallets: (await repo.listWallets(db, { q: term, limit: lim(limit) })).map(w => ({ ...walletView(w), customerStatus: w.customerStatus })) };
  }

  // ================= integrity =================
  // Recomputes one wallet from its ledger inside a single consistent snapshot. issues = [] means every number agrees.
  async function verifyWalletId(walletId) {
    return db.tx(async c => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const w = await repo.getWalletById(c, walletId); if (!w) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
      const t = await repo.ledgerTotals(c, w.id), last = await repo.lastTx(c, w.id), issues = [];
      if (t.available !== w.available || t.reserved !== w.reserved || t.pending !== w.pending) issues.push('BALANCES_DIFFER_FROM_LEDGER_SUM');
      if (t.count !== t.maxSeq || t.maxSeq !== w.version) issues.push('SEQUENCE_GAP_OR_VERSION_MISMATCH');
      if (last ? (last.availableAfter !== w.available || last.reservedAfter !== w.reserved || last.pendingAfter !== w.pending) : (w.available || w.reserved || w.pending)) issues.push('LAST_ROW_BALANCES_DIFFER');
      if ((await repo.activeReservationRemaining(c, w.id)) !== w.reserved) issues.push('RESERVED_DIFFERS_FROM_OPEN_RESERVATIONS');
      if ((await repo.unresolvedPendingTotal(c, w.id)) !== w.pending) issues.push('PENDING_DIFFERS_FROM_UNRESOLVED_DEPOSITS');
      return { walletId: w.id, customerNo: w.customerNo, ok: issues.length === 0, issues, ledgerEntries: t.count };
    });
  }
  const verifyWallet = async customerNo => verifyWalletId((await adminWallet(customerNo)).id);
  async function verifyAll({ limit = 100, afterId = null } = {}) {
    const ids = await repo.walletIdsAfter(db, afterId, lim(limit, 100, 200)), bad = []; let entries = 0;
    for (const id of ids) { const r = await verifyWalletId(id); entries += r.ledgerEntries; if (!r.ok) bad.push({ walletId: r.walletId, customerNo: r.customerNo, issues: r.issues }); }
    return { ok: bad.length === 0, walletsChecked: ids.length, ledgerEntriesChecked: entries, problems: bad, nextAfter: ids.length ? ids[ids.length - 1] : null };
  }
  // For a future scheduler: releases reservations whose time is up (each one in its own transaction; failures are counted, never fatal).
  async function releaseExpired({ limit = 50 } = {}) {
    const rows = await repo.findExpiredReservations(db, lim(limit, 50, 200)); let released = 0, skipped = 0;
    for (const r of rows) {
      try { await release({ actor: { type: 'system', id: 'expiry' }, ctx: {}, idemKey: 'expire_' + r.id, reservationId: r.id, amount: null, description: 'Reservation expired' }); released++; }
      catch (e) { skipped++; log('warn', 'expiry skipped', { code: e && e.code }); }
    }
    return { found: rows.length, released, skipped };
  }

  return { provision: provisionInTx, deposit, debit, reserve, release, capture, refund, depositPending, confirmPending, cancelPending, selfDeposit, createDepositIntent, resolveDepositIntent, setWalletStatus,
    getWallet, listTransactions, getTransaction, listReservations, adminGetWallet, adminListTransactions, adminListWallets, verifyWallet, verifyAll, releaseExpired, views: { walletView, txView, reservationView, intentView } };
}
module.exports = { createLedgerService, walletView, txView, reservationView, effectiveStatus };
