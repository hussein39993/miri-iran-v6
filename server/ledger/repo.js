'use strict';
// All wallet SQL lives here. Every query is parameterised ($1, $2 ...); no value is ever concatenated into SQL.
// Table names are unqualified: the connection's search_path points to the sandbox schema (see db/pool.js).
// `c` is a pg client (inside a transaction) or the pool. Money columns are bigint: pg returns them as strings, so rows are mapped with num().
const { num } = require('./money');

const WALLET_COLS = `w.id, w.customer_id, w.currency, w.available_balance, w.reserved_balance, w.pending_balance, w.status, w.status_reason, w.version, w.created_at, w.updated_at,
  c.customer_no, c.status AS customer_status`;
const mapWallet = r => r && ({ id: r.id, customerId: r.customer_id, customerNo: r.customer_no, customerStatus: r.customer_status, currency: r.currency, available: num(r.available_balance), reserved: num(r.reserved_balance), pending: num(r.pending_balance), status: r.status, statusReason: r.status_reason || null, version: num(r.version), createdAt: r.created_at, updatedAt: r.updated_at });
const TX_COLS = 'id, wallet_id, seq, kind, amount, currency, delta_available, delta_reserved, delta_pending, available_after, reserved_after, pending_after, reference_type, reference_id, reservation_id, related_tx_id, idempotency_scope, idempotency_key, actor_type, actor_id, description, provider, provider_ref, environment, created_at';
const mapTx = r => r && ({ id: r.id, walletId: r.wallet_id, seq: num(r.seq), kind: r.kind, amount: num(r.amount), currency: r.currency, dAvailable: num(r.delta_available), dReserved: num(r.delta_reserved), dPending: num(r.delta_pending),
  availableAfter: num(r.available_after), reservedAfter: num(r.reserved_after), pendingAfter: num(r.pending_after), referenceType: r.reference_type, referenceId: r.reference_id, reservationId: r.reservation_id, relatedTxId: r.related_tx_id,
  idempotencyScope: r.idempotency_scope, idempotencyKey: r.idempotency_key, actorType: r.actor_type, actorId: r.actor_id, description: r.description, provider: r.provider, providerRef: r.provider_ref, environment: r.environment, createdAt: r.created_at });
const RES_COLS = 'id, wallet_id, amount, captured_amount, released_amount, status, reference_type, reference_id, expires_at, created_at, updated_at';
const mapRes = r => r && ({ id: r.id, walletId: r.wallet_id, amount: num(r.amount), captured: num(r.captured_amount), released: num(r.released_amount), remaining: num(r.amount) - num(r.captured_amount) - num(r.released_amount), status: r.status, referenceType: r.reference_type, referenceId: r.reference_id, expiresAt: r.expires_at, createdAt: r.created_at, updatedAt: r.updated_at });
const INTENT_COLS = 'id, wallet_id, provider, amount, currency, status, provider_ref, deposit_tx_id, resolution_tx_id, created_at, updated_at, resolved_at';
const mapIntent = r => r && ({ id: r.id, walletId: r.wallet_id, provider: r.provider, amount: num(r.amount), currency: r.currency, status: r.status, providerRef: r.provider_ref, depositTxId: r.deposit_tx_id, resolutionTxId: r.resolution_tx_id, createdAt: r.created_at, updatedAt: r.updated_at, resolvedAt: r.resolved_at });

const repo = {
  mapWallet, mapTx, mapRes, mapIntent,
  async setLocalTimeouts(c) { await c.query("SET LOCAL lock_timeout = '5s'"); },

  // ---- customers / wallets ----
  async findCustomerByNo(c, no) { return (await c.query('SELECT id, customer_no, status FROM customers WHERE upper(customer_no) = upper($1)', [no])).rows[0] || null; },
  async findCustomerById(c, id) { return (await c.query('SELECT id, customer_no, status FROM customers WHERE id = $1', [id])).rows[0] || null; },
  // Creates the wallet when it does not exist yet. Returns { id, created }. Safe under concurrency (the unique constraint decides).
  async ensureWallet(c, customerId) {
    const ins = await c.query('INSERT INTO wallets (customer_id) VALUES ($1) ON CONFLICT (customer_id) DO NOTHING RETURNING id', [customerId]);
    if (ins.rows[0]) return { id: ins.rows[0].id, created: true };
    const r = await c.query('SELECT id FROM wallets WHERE customer_id = $1', [customerId]);
    return r.rows[0] ? { id: r.rows[0].id, created: false } : null;
  },
  async getWalletByCustomerId(c, customerId) { return mapWallet((await c.query(`SELECT ${WALLET_COLS} FROM wallets w JOIN customers c ON c.id = w.customer_id WHERE w.customer_id = $1`, [customerId])).rows[0]); },
  async getWalletById(c, id) { return mapWallet((await c.query(`SELECT ${WALLET_COLS} FROM wallets w JOIN customers c ON c.id = w.customer_id WHERE w.id = $1`, [id])).rows[0]); },
  // Row lock: every balance change on one wallet is serialised here. Only the wallet row is locked (not the customer row).
  async lockWallet(c, id) { return mapWallet((await c.query(`SELECT ${WALLET_COLS} FROM wallets w JOIN customers c ON c.id = w.customer_id WHERE w.id = $1 FOR UPDATE OF w`, [id])).rows[0]); },
  // Optimistic check on top of the lock: succeeds only when nobody else moved the wallet since it was read.
  async updateBalances(c, id, next, newVersion, oldVersion) {
    const r = await c.query('UPDATE wallets SET available_balance = $2, reserved_balance = $3, pending_balance = $4, version = $5, updated_at = now() WHERE id = $1 AND version = $6', [id, next.available, next.reserved, next.pending, newVersion, oldVersion]);
    return r.rowCount;
  },
  async setWalletStatus(c, id, status, reason, by) {
    await c.query('UPDATE wallets SET status = $2, status_reason = $3, status_changed_by = $4, status_changed_at = now(), updated_at = now() WHERE id = $1', [id, status, reason, by]);
  },
  async listWallets(c, { q, limit }) {
    const like = q ? '%' + q.replace(/[\\%_]/g, m => '\\' + m).toLowerCase() + '%' : null;
    return (await c.query(`SELECT ${WALLET_COLS} FROM wallets w JOIN customers c ON c.id = w.customer_id
      WHERE ($1::text IS NULL OR c.email_norm LIKE $1 ESCAPE '\\' OR lower(c.full_name) LIKE $1 ESCAPE '\\' OR upper(c.customer_no) = upper($2))
      ORDER BY w.created_at DESC LIMIT $3`, [like, q || '', limit])).rows.map(mapWallet);
  },

  // ---- ledger ----
  async insertTx(c, e) {
    const r = await c.query(`INSERT INTO wallet_transactions (wallet_id, seq, kind, amount, delta_available, delta_reserved, delta_pending, available_after, reserved_after, pending_after,
        reference_type, reference_id, reservation_id, related_tx_id, idempotency_scope, idempotency_key, actor_type, actor_id, description, provider, provider_ref)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING ${TX_COLS}`,
      [e.walletId, e.seq, e.kind, e.amount, e.dAvailable, e.dReserved, e.dPending, e.availableAfter, e.reservedAfter, e.pendingAfter,
        e.referenceType, e.referenceId, e.reservationId, e.relatedTxId, e.idempotencyScope, e.idempotencyKey, e.actorType, e.actorId, e.description, e.provider, e.providerRef]);
    return mapTx(r.rows[0]);
  },
  async getTx(c, id) { return mapTx((await c.query(`SELECT ${TX_COLS} FROM wallet_transactions WHERE id = $1`, [id])).rows[0]); },
  async getTxForWallet(c, walletId, id) { return mapTx((await c.query(`SELECT ${TX_COLS} FROM wallet_transactions WHERE id = $1 AND wallet_id = $2`, [id, walletId])).rows[0]); },
  async listTx(c, walletId, { limit, beforeSeq }) {
    return (await c.query(`SELECT ${TX_COLS} FROM wallet_transactions WHERE wallet_id = $1 AND ($2::bigint IS NULL OR seq < $2::bigint) ORDER BY seq DESC LIMIT $3`, [walletId, beforeSeq === undefined ? null : beforeSeq, limit])).rows.map(mapTx);
  },
  async sumRefunds(c, txId) { return num((await c.query("SELECT COALESCE(SUM(amount), 0)::text AS s FROM wallet_transactions WHERE related_tx_id = $1 AND kind = 'refund'", [txId])).rows[0].s); },
  async findPendingResolution(c, txId) { return mapTx((await c.query(`SELECT ${TX_COLS} FROM wallet_transactions WHERE related_tx_id = $1 AND kind IN ('pending_confirm', 'pending_cancel')`, [txId])).rows[0]); },
  // Customer-initiated credits in the last 24 hours (used for the sandbox self-deposit daily cap).
  async sumCustomerCredits24h(c, walletId) {
    return num((await c.query("SELECT COALESCE(SUM(amount), 0)::text AS s FROM wallet_transactions WHERE wallet_id = $1 AND actor_type = 'customer' AND kind IN ('deposit', 'deposit_pending') AND created_at > now() - interval '24 hours'", [walletId])).rows[0].s);
  },
  async walletIdOfTx(c, txId) { const r = (await c.query('SELECT wallet_id FROM wallet_transactions WHERE id = $1', [txId])).rows[0]; return r ? r.wallet_id : null; },

  // ---- reservations ----
  async insertReservation(c, x) {
    return mapRes((await c.query(`INSERT INTO wallet_reservations (id, wallet_id, amount, reference_type, reference_id, expires_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${RES_COLS}`,
      [x.id, x.walletId, x.amount, x.referenceType, x.referenceId, x.expiresAt])).rows[0]);
  },
  async walletIdOfReservation(c, id) { const r = (await c.query('SELECT wallet_id FROM wallet_reservations WHERE id = $1', [id])).rows[0]; return r ? r.wallet_id : null; },
  async lockReservation(c, id) { return mapRes((await c.query(`SELECT ${RES_COLS} FROM wallet_reservations WHERE id = $1 FOR UPDATE`, [id])).rows[0]); },
  async updateReservation(c, id, x) {
    return mapRes((await c.query(`UPDATE wallet_reservations SET captured_amount = $2, released_amount = $3, status = $4, updated_at = now() WHERE id = $1 RETURNING ${RES_COLS}`, [id, x.captured, x.released, x.status])).rows[0]);
  },
  async listReservations(c, walletId, { activeOnly, limit }) {
    return (await c.query(`SELECT ${RES_COLS} FROM wallet_reservations WHERE wallet_id = $1 AND ($2::boolean = false OR status = 'active') ORDER BY created_at DESC LIMIT $3`, [walletId, !!activeOnly, limit])).rows.map(mapRes);
  },
  async activeReservationRemaining(c, walletId) {
    return num((await c.query("SELECT COALESCE(SUM(amount - captured_amount - released_amount), 0)::text AS s FROM wallet_reservations WHERE wallet_id = $1 AND status = 'active'", [walletId])).rows[0].s);
  },
  async findExpiredReservations(c, limit) {
    return (await c.query(`SELECT ${RES_COLS} FROM wallet_reservations WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at < now() ORDER BY expires_at LIMIT $1`, [limit])).rows.map(mapRes);
  },

  // ---- idempotency ----
  // Returns { fresh:true, id } when this request owns the key, otherwise { fresh:false, existing }.
  // A concurrent request with the same key WAITS here (unique index) until the first transaction commits or rolls back.
  async claimIdempotency(c, x) {
    const ins = await c.query('INSERT INTO wallet_idempotency_keys (scope, idem_key, operation, request_hash) VALUES ($1, $2, $3, $4) ON CONFLICT (scope, idem_key) DO NOTHING RETURNING id', [x.scope, x.key, x.operation, x.requestHash]);
    if (ins.rows[0]) return { fresh: true, id: ins.rows[0].id };
    const r = await c.query('SELECT id, operation, request_hash, response FROM wallet_idempotency_keys WHERE scope = $1 AND idem_key = $2', [x.scope, x.key]);
    return { fresh: false, existing: r.rows[0] || null };
  },
  async saveIdempotency(c, id, txId, response) { await c.query('UPDATE wallet_idempotency_keys SET transaction_id = $2, response = $3::jsonb WHERE id = $1', [id, txId, JSON.stringify(response)]); },

  // ---- payment intents (future gateway deposits) ----
  async insertIntent(c, x) { return mapIntent((await c.query(`INSERT INTO wallet_payment_intents (id, wallet_id, provider, amount, provider_ref, deposit_tx_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${INTENT_COLS}`, [x.id, x.walletId, x.provider, x.amount, x.providerRef, x.depositTxId])).rows[0]); },
  async getIntent(c, id) { return mapIntent((await c.query(`SELECT ${INTENT_COLS} FROM wallet_payment_intents WHERE id = $1`, [id])).rows[0]); },
  async lockIntent(c, id) { return mapIntent((await c.query(`SELECT ${INTENT_COLS} FROM wallet_payment_intents WHERE id = $1 FOR UPDATE`, [id])).rows[0]); },
  async resolveIntent(c, id, status, resolutionTxId, providerRef) {
    return mapIntent((await c.query(`UPDATE wallet_payment_intents SET status = $2, resolution_tx_id = $3, provider_ref = COALESCE($4, provider_ref), resolved_at = now(), updated_at = now() WHERE id = $1 RETURNING ${INTENT_COLS}`, [id, status, resolutionTxId, providerRef])).rows[0]);
  },
  async walletIdOfIntent(c, id) { const r = (await c.query('SELECT wallet_id FROM wallet_payment_intents WHERE id = $1', [id])).rows[0]; return r ? r.wallet_id : null; },

  // ---- integrity ----
  async ledgerTotals(c, walletId) {
    const r = (await c.query('SELECT count(*)::text AS n, COALESCE(max(seq), 0)::text AS max_seq, COALESCE(sum(delta_available), 0)::text AS a, COALESCE(sum(delta_reserved), 0)::text AS r, COALESCE(sum(delta_pending), 0)::text AS p FROM wallet_transactions WHERE wallet_id = $1', [walletId])).rows[0];
    return { count: num(r.n), maxSeq: num(r.max_seq), available: num(r.a), reserved: num(r.r), pending: num(r.p) };
  },
  async lastTx(c, walletId) { return mapTx((await c.query(`SELECT ${TX_COLS} FROM wallet_transactions WHERE wallet_id = $1 ORDER BY seq DESC LIMIT 1`, [walletId])).rows[0]); },
  async unresolvedPendingTotal(c, walletId) {
    return num((await c.query(`SELECT COALESCE(SUM(p.amount), 0)::text AS s FROM wallet_transactions p WHERE p.wallet_id = $1 AND p.kind = 'deposit_pending'
      AND NOT EXISTS (SELECT 1 FROM wallet_transactions x WHERE x.related_tx_id = p.id AND x.kind IN ('pending_confirm', 'pending_cancel'))`, [walletId])).rows[0].s);
  },
  async walletIdsAfter(c, afterId, limit) { return (await c.query('SELECT id FROM wallets WHERE ($1::uuid IS NULL OR id > $1::uuid) ORDER BY id LIMIT $2', [afterId || null, limit])).rows.map(r => r.id); }
};
module.exports = { repo };
