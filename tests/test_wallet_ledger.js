'use strict';
// Stage 3B Part 1 MOCKED tests: wallet ledger logic, idempotency, locking/concurrency, authorization, integrity and audit
// run against an in-memory emulation of PostgreSQL (tests/helpers/fake_ledger.js). They prove the LOGIC and the interleaving behaviour.
// They do NOT execute the SQL text: that is covered by tests/live/test_wallet_live.js (needs a real PostgreSQL).
const { AppError } = require('../server/errors');
const M = require('../server/ledger/money');
const { loadLedgerConfig } = require('../server/ledger/config');
const { createLedgerService } = require('../server/ledger/service');
const { getProvider, usableProvider } = require('../server/ledger/providers');
const { verifyChain } = require('../server/customers/audit');
const { createFakeLedger } = require('./helpers/fake_ledger');

let fails = 0, n = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };
const rejects = async (p, status, code) => { try { await p; return false; } catch (e) { return e instanceof AppError ? (e.status === status && (!code || e.code === code)) : false; } };
const errOf = async p => { try { await p; return null; } catch (e) { return e; } };
const sync = (f, status, code) => { try { f(); return false; } catch (e) { return e.status === status && (!code || e.code === code); } };

let k = 0; const key = () => 'test-key-' + String(++k).padStart(8, '0');
const ADMIN = { type: 'admin', id: 'boss' }, SYSTEM = { type: 'system', id: 'job' };
function rig(o = {}) {
  const F = createFakeLedger(o), cfg = loadLedgerConfig(o.env || {});
  const svc = createLedgerService({ db: F.db, repo: F.repo, cfg, now: () => new Date(F.clock.t) });
  const cust = F.addCustomer(o.customer || {});
  const R = { F, svc, cfg, cust, ctx: { ipHash: 'iphash-test' } };
  R.t = { customerNo: cust.customer_no };
  R.wallet = () => F.st.wallets.find(w => w.customerId === cust.id);
  R.dep = (amount, x = {}) => svc.deposit({ actor: ADMIN, ctx: R.ctx, idemKey: key(), target: R.t, amount, reference: null, description: 'test deposit', ...x });
  R.deb = (amount, ref, x = {}) => svc.debit({ actor: ADMIN, ctx: R.ctx, idemKey: key(), target: R.t, amount, reference: ref === undefined ? { type: 'booking', id: 'B-' + key() } : ref, description: 'test debit', ...x });
  R.res = (amount, ref, x = {}) => svc.reserve({ actor: ADMIN, ctx: R.ctx, idemKey: key(), target: R.t, amount, reference: ref || { type: 'booking', id: 'R-' + key() }, description: 'test reserve', ...x });
  R.rel = (id, amount = null, x = {}) => svc.release({ actor: ADMIN, ctx: R.ctx, idemKey: key(), reservationId: id, amount, description: 'test release', ...x });
  R.cap = (id, amount = null, x = {}) => svc.capture({ actor: ADMIN, ctx: R.ctx, idemKey: key(), reservationId: id, amount, description: 'test capture', ...x });
  R.ref = (txId, amount = null, x = {}) => svc.refund({ actor: ADMIN, ctx: R.ctx, idemKey: key(), transactionId: txId, amount, description: 'test refund', ...x });
  R.pend = (amount, x = {}) => svc.depositPending({ actor: ADMIN, ctx: R.ctx, idemKey: key(), target: R.t, amount, reference: null, description: 'test pending', ...x });
  R.bal = () => { const w = R.wallet(); return [w.available, w.reserved, w.pending]; };
  R.verify = () => svc.verifyWallet(cust.customer_no);
  R.customer = () => ({ type: 'customer', id: cust.id });
  R.self = (amount, x = {}) => svc.selfDeposit({ actor: R.customer(), ctx: R.ctx, idemKey: key(), amount, ...x });
  return R;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  // ================= money rules =================
  ok('amount: positive safe integer accepted', M.amount(1) === 1 && M.amount(150000) === 150000 && M.amount(M.MAX_TX) === M.MAX_TX);
  for (const [v, why] of [[0, 'not_positive'], [-5, 'not_positive'], [1.5, 'not_an_integer'], ['100', 'not_a_number'], [null, 'not_a_number'], [undefined, 'not_a_number'], [NaN, 'not_a_number'], [Infinity, 'not_a_number'], [2 ** 53, 'not_an_integer'], [M.MAX_TX + 1, 'too_large'], [true, 'not_a_number'], [[5], 'not_a_number']])
    ok('amount rejected: ' + JSON.stringify(v), (() => { try { M.amount(v); return false; } catch (e) { return e.code === 'INVALID_AMOUNT' && e.status === 400 && e.fields.amountToman === why; } })(), why);
  ok('currency: IRT or omitted only; IRR (rial) refused', M.currency(undefined) === 'IRT' && M.currency('IRT') === 'IRT' && sync(() => M.currency('IRR'), 400, 'CURRENCY_MISMATCH') && sync(() => M.currency('irt'), 400, 'CURRENCY_MISMATCH') && sync(() => M.currency('USD'), 400, 'CURRENCY_MISMATCH'));
  ok('idempotency key: required + format', sync(() => M.idempotencyKey(undefined), 400, 'IDEMPOTENCY_KEY_REQUIRED') && sync(() => M.idempotencyKey('short'), 400, 'INVALID_IDEMPOTENCY_KEY') && sync(() => M.idempotencyKey('has space in it'), 400, 'INVALID_IDEMPOTENCY_KEY') && M.idempotencyKey('abc-12345_ok') === 'abc-12345_ok');
  ok('reference: shape validated', eq(M.reference({ type: 'booking', id: 'B-1' }), { type: 'booking', id: 'B-1' }) && M.reference(undefined) === null && sync(() => M.reference({ type: 'Bad Type', id: 'x' }), 400, 'VALIDATION') && sync(() => M.reference({ type: 'booking', id: 'x', extra: 1 }), 400, 'VALIDATION') && sync(() => M.reference(undefined, { required: true }), 400, 'VALIDATION'));
  ok('only(): unknown fields rejected', sync(() => M.only({ amount: 5 }, ['amountToman']), 400, 'VALIDATION'));
  ok('customerNo / uuid validators', M.customerNo(' mi-abcd2345 ') === 'MI-ABCD2345' && sync(() => M.customerNo('xx'), 400, 'VALIDATION') && sync(() => M.uuid('nope', 'id'), 400, 'VALIDATION'));
  const cfg0 = loadLedgerConfig({});
  ok('config: sandbox defaults, real money impossible', cfg0.configured && cfg0.environment === 'sandbox' && cfg0.paymentProvider === 'sandbox' && cfg0.enabled);
  ok('config: WALLET_ENV=production refused', !loadLedgerConfig({ WALLET_ENV: 'production' }).configured);
  ok('config: payment provider tomancash refused (fail closed)', loadLedgerConfig({ WALLET_PAYMENT_PROVIDER: 'tomancash' }).problems.some(p => /not available/.test(p)) && !loadLedgerConfig({ WALLET_PAYMENT_PROVIDER: 'tomancash' }).configured);
  ok('config: kill switch', !loadLedgerConfig({ WALLET_LEDGER_ENABLED: 'false' }).enabled);
  ok('config: gateway credentials are never read or echoed', !JSON.stringify(loadLedgerConfig({ TOMANCASH_API_KEY: 'sekret-value' })).includes('sekret'));
  ok('provider: tomancash is a disabled placeholder; unknown refused; sandbox works', await rejects(getProvider('tomancash').createCharge({}), 503, 'PROVIDER_DISABLED') && sync(() => usableProvider('tomancash'), 503, 'PROVIDER_DISABLED') && sync(() => getProvider('x'), 400, 'UNKNOWN_PROVIDER') && usableProvider('sandbox').live === false);

  // ================= provisioning =================
  let R = rig();
  ok('no wallet before first use', R.F.st.wallets.length === 0);
  const g1 = await R.svc.getWallet(R.cust.id, R.ctx);
  ok('wallet is created on first access (lazy fallback) with zero balances in IRT/toman', R.F.st.wallets.length === 1 && g1.wallet.currency === 'IRT' && g1.wallet.currencyUnit === 'toman' && g1.wallet.availableToman === 0 && g1.wallet.reservedToman === 0 && g1.wallet.pendingToman === 0 && g1.wallet.environment === 'sandbox');
  await R.svc.getWallet(R.cust.id, R.ctx);
  ok('second access does not create another wallet or audit row', R.F.st.wallets.length === 1 && R.F.st.audit.filter(a => a.action === 'wallet_created').length === 1);
  R = rig(); await Promise.all(Array.from({ length: 12 }, () => R.svc.getWallet(R.cust.id, R.ctx)));
  ok('12 parallel first accesses create exactly one wallet', R.F.st.wallets.length === 1 && R.F.st.audit.filter(a => a.action === 'wallet_created').length === 1);
  R = rig(); await R.F.db.tx(c => R.svc.provision(c, R.cust.id, R.ctx)); await R.F.db.tx(c => R.svc.provision(c, R.cust.id, R.ctx));
  ok('provision hook (registration) is idempotent and audited once', R.F.st.wallets.length === 1 && R.F.st.audit.filter(a => a.action === 'wallet_created' && a.actor_type === 'system').length === 1);
  ok('unknown customer id: reading a wallet is refused and nothing is created', await rejects(R.svc.getWallet('00000000-0000-4000-8000-000000000000', R.ctx), 404) && R.F.st.wallets.length === 1);
  ok('admin target with unknown customer number => 404 CUSTOMER_NOT_FOUND', await rejects(R.svc.deposit({ actor: ADMIN, ctx: R.ctx, idemKey: key(), target: { customerNo: 'MI-NOSUCH22' }, amount: 5, reference: null, description: 'x' }), 404, 'CUSTOMER_NOT_FOUND'));

  // ================= operations =================
  R = rig();
  const d1 = await R.dep(100000);
  ok('deposit: balances, view shape, seq 1', eq(R.bal(), [100000, 0, 0]) && d1.transaction.kind === 'deposit' && d1.transaction.amountToman === 100000 && d1.transaction.currency === 'IRT' && d1.transaction.seq === 1 && d1.wallet.availableToman === 100000 && d1.wallet.totalToman === 100000 && d1.idempotentReplay === false);
  ok('deposit: effect + balanceAfter recorded', eq(d1.transaction.effect, { availableToman: 100000, reservedToman: 0, pendingToman: 0 }) && d1.transaction.balanceAfter.availableToman === 100000);
  const db1 = await R.deb(30000, { type: 'booking', id: 'B-1' });
  ok('debit: available decreases', eq(R.bal(), [70000, 0, 0]) && db1.transaction.kind === 'debit' && db1.transaction.effect.availableToman === -30000 && db1.transaction.reference.id === 'B-1');
  const rs1 = await R.res(20000, { type: 'booking', id: 'B-2' });
  ok('reserve: available -> reserved, reservation created', eq(R.bal(), [50000, 20000, 0]) && rs1.reservation.remainingToman === 20000 && rs1.reservation.status === 'active' && rs1.wallet.totalToman === 70000 && !!rs1.reservation.expiresAt);
  const cp1 = await R.cap(rs1.reservation.id, 5000);
  ok('capture (partial): reserved decreases, available unchanged, reservation stays active', eq(R.bal(), [50000, 15000, 0]) && cp1.reservation.remainingToman === 15000 && cp1.reservation.capturedToman === 5000 && cp1.reservation.status === 'active');
  const rl1 = await R.rel(rs1.reservation.id);
  ok('release (default = all remaining): reserved -> available, reservation settled', eq(R.bal(), [65000, 0, 0]) && rl1.reservation.status === 'settled' && rl1.reservation.releasedToman === 15000 && rl1.transaction.amountToman === 15000);
  ok('settled reservation: cannot be captured or released again', await rejects(R.cap(rs1.reservation.id, 1), 409, 'RESERVATION_NOT_ACTIVE') && await rejects(R.rel(rs1.reservation.id, 1), 409, 'RESERVATION_NOT_ACTIVE'));
  const rf1 = await R.ref(cp1.transaction.id, 2000);
  ok('refund (partial) of a capture credits available', eq(R.bal(), [67000, 0, 0]) && rf1.transaction.kind === 'refund' && rf1.transaction.relatedTransactionId === cp1.transaction.id);
  await R.ref(cp1.transaction.id);
  ok('refund default = rest of the original (3000)', eq(R.bal(), [70000, 0, 0]));
  ok('refund beyond the original is refused (fully refunded capture)', await rejects(R.ref(cp1.transaction.id, 1), 409, 'REFUND_EXCEEDS_ORIGINAL'));
  ok('refund of a debit: cannot exceed original', await rejects(R.ref(db1.transaction.id, 30001), 409, 'REFUND_EXCEEDS_ORIGINAL') && (await R.ref(db1.transaction.id, 30000)).wallet.availableToman === 100000);
  ok('refund of a deposit is not allowed', await rejects(R.ref(d1.transaction.id, 1), 409, 'REFUND_NOT_ALLOWED'));
  ok('refund of unknown / foreign transaction => 404', await rejects(R.ref('00000000-0000-4000-8000-000000000009', 1), 404, 'TRANSACTION_NOT_FOUND'));
  ok('ledger: seq contiguous, 1..N, integrity OK', R.F.st.txs.every((t, i) => t.seq === i + 1) && (await R.verify()).ok);
  // pending
  const pd = await R.pend(40000);
  ok('pending deposit: only pending grows', eq(R.bal(), [100000, 0, 40000]) && pd.transaction.kind === 'deposit_pending' && pd.wallet.totalToman === 100000 && pd.wallet.pendingToman === 40000);
  const pc = await R.svc.confirmPending({ actor: ADMIN, ctx: R.ctx, idemKey: key(), transactionId: pd.transaction.id, description: 'ok' });
  ok('pending confirm: pending -> available', eq(R.bal(), [140000, 0, 0]) && pc.transaction.kind === 'pending_confirm' && pc.transaction.amountToman === 40000);
  ok('pending cannot be resolved twice (confirm or cancel)', await rejects(R.svc.confirmPending({ actor: ADMIN, ctx: R.ctx, idemKey: key(), transactionId: pd.transaction.id, description: 'again' }), 409, 'PENDING_ALREADY_RESOLVED') && await rejects(R.svc.cancelPending({ actor: ADMIN, ctx: R.ctx, idemKey: key(), transactionId: pd.transaction.id, description: 'again' }), 409, 'PENDING_ALREADY_RESOLVED'));
  const pd2 = await R.pend(7000); await R.svc.cancelPending({ actor: ADMIN, ctx: R.ctx, idemKey: key(), transactionId: pd2.transaction.id, description: 'declined' });
  ok('pending cancel: pending removed, available unchanged', eq(R.bal(), [140000, 0, 0]));
  ok('confirm on a non-pending transaction refused', await rejects(R.svc.confirmPending({ actor: ADMIN, ctx: R.ctx, idemKey: key(), transactionId: d1.transaction.id, description: 'x' }), 409, 'NOT_A_PENDING_DEPOSIT'));
  ok('after all operations the ledger and the wallet agree', (await R.verify()).ok);

  // ================= no negative balances =================
  R = rig(); await R.dep(1000);
  ok('debit above available => 409 INSUFFICIENT_FUNDS, nothing written', await rejects(R.deb(1001), 409, 'INSUFFICIENT_FUNDS') && eq(R.bal(), [1000, 0, 0]) && R.F.st.txs.length === 1);
  const ie = await errOf(R.deb(1001)); ok('INSUFFICIENT_FUNDS tells the owner the numbers', ie.fields.availableToman === 1000 && ie.fields.requestedToman === 1001);
  ok('reserve above available refused', await rejects(R.res(1001), 409, 'INSUFFICIENT_FUNDS'));
  ok('debit of exactly the balance is allowed and leaves 0 (never negative)', (await R.deb(1000)).wallet.availableToman === 0 && eq(R.bal(), [0, 0, 0]));
  ok('debit on an empty wallet refused', await rejects(R.deb(1), 409, 'INSUFFICIENT_FUNDS'));
  await R.dep(500); const rr = await R.res(500);
  ok('release / capture above the reserved remainder refused', await rejects(R.rel(rr.reservation.id, 501), 409, 'RESERVATION_INSUFFICIENT') && await rejects(R.cap(rr.reservation.id, 501), 409, 'RESERVATION_INSUFFICIENT') && eq(R.bal(), [0, 500, 0]));
  ok('unknown reservation => 404', await rejects(R.rel('00000000-0000-4000-8000-000000000001'), 404, 'RESERVATION_NOT_FOUND'));
    const bigW = rig(); for (let i = 0; i < 100; i++) await bigW.dep(M.MAX_TX, { actor: SYSTEM });
  ok('balance ceiling: 10^13 reached exactly, next deposit refused', bigW.bal()[0] === M.MAX_BALANCE && await rejects(bigW.dep(1, { actor: SYSTEM }), 409, 'BALANCE_LIMIT_EXCEEDED') && bigW.bal()[0] === M.MAX_BALANCE);

  // ================= idempotency =================
  R = rig(); const K = 'idem-key-0001';
  const a1 = await R.dep(5000, { idemKey: K }), a2 = await R.dep(5000, { idemKey: K });
  ok('same key + same request: replayed, money moved once', a1.idempotentReplay === false && a2.idempotentReplay === true && a1.transaction.id === a2.transaction.id && eq(R.bal(), [5000, 0, 0]) && R.F.st.txs.length === 1);
  ok('same key + different amount => 422 IDEMPOTENCY_KEY_REUSED', await rejects(R.dep(6000, { idemKey: K }), 422, 'IDEMPOTENCY_KEY_REUSED'));
  ok('same key + different operation => 422', await rejects(R.deb(1, undefined, { idemKey: K }), 422, 'IDEMPOTENCY_KEY_REUSED'));
  ok('same key + different description => 422 (whole request is compared)', await rejects(R.dep(5000, { idemKey: K, description: 'other' }), 422, 'IDEMPOTENCY_KEY_REUSED'));
  const oc = R.F.addCustomer();
  ok('same key + different wallet => 422', await rejects(R.svc.deposit({ actor: ADMIN, ctx: R.ctx, idemKey: K, target: { customerNo: oc.customer_no }, amount: 5000, reference: null, description: 'test deposit' }), 422, 'IDEMPOTENCY_KEY_REUSED') && R.F.st.wallets.length === 1);
  ok('missing key => 400 IDEMPOTENCY_KEY_REQUIRED, nothing written', await rejects(R.dep(1, { idemKey: undefined }), 400, 'IDEMPOTENCY_KEY_REQUIRED') && R.F.st.txs.length === 1);
  const low = rig(); await low.dep(100);
  const lk = 'retry-key-0001'; ok('a FAILED request does not burn its key', await rejects(low.deb(500, undefined, { idemKey: lk }), 409, 'INSUFFICIENT_FUNDS') && low.F.st.idem.length === 1);
  await low.dep(1000); const retry = await low.deb(500, { type: 'booking', id: 'late' }, { idemKey: lk }); ok('...and the same key works once the cause is fixed', retry.idempotentReplay === false && low.bal()[0] === 600);
  ok('keys are scoped per caller: admin and customer may use the same key text', (await R.dep(1, { idemKey: 'shared-key-001' })).transaction.seq === 2 && (await R.self(1, { idemKey: 'shared-key-001' })).transaction.seq === 3);
  const dupRef = rig(); await dupRef.dep(10000);
  await dupRef.deb(100, { type: 'booking', id: 'ONE' });
  ok('same business reference with a NEW key cannot debit twice (double-click guard)', await rejects(dupRef.deb(100, { type: 'booking', id: 'ONE' }), 409, 'DUPLICATE_REFERENCE') && dupRef.bal()[0] === 9900);
  ok('same deposit reference twice refused', (await dupRef.dep(50, { reference: { type: 'bank_ref', id: 'P-1' } })).transaction.seq === 3 && await rejects(dupRef.dep(50, { reference: { type: 'bank_ref', id: 'P-1' } }), 409, 'DUPLICATE_REFERENCE'));
  await dupRef.res(100, { type: 'booking', id: 'RES-1' });
  ok('same reservation reference twice refused', await rejects(dupRef.res(100, { type: 'booking', id: 'RES-1' }), 409, 'DUPLICATE_RESERVATION') && dupRef.bal()[1] === 100);
  ok('a refused duplicate leaves no partial rows (reservation / key rolled back)', dupRef.F.st.reservations.length === 1 && dupRef.F.st.idem.length === dupRef.F.st.txs.length);

  // ================= concurrency =================
  R = rig(); await R.dep(10000);
  const storm = await Promise.all(Array.from({ length: 50 }, (_, i) => R.deb(1000, { type: 'booking', id: 'S' + i }).then(() => 'ok', e => e.code)));
  ok('50 parallel debits of 1000 on 10000: exactly 10 succeed, 40 INSUFFICIENT_FUNDS', storm.filter(x => x === 'ok').length === 10 && storm.filter(x => x === 'INSUFFICIENT_FUNDS').length === 40, JSON.stringify(storm.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {})));
  ok('...balance is exactly 0, never negative, ledger consistent', eq(R.bal(), [0, 0, 0]) && (await R.verify()).ok && R.F.st.txs.length === 11);
  R = rig(); const shared = 'same-key-parallel';
  const par = await Promise.all(Array.from({ length: 20 }, () => R.dep(7777, { idemKey: shared })));
  ok('20 parallel requests with ONE idempotency key: money moves once, all get the same answer', R.bal()[0] === 7777 && R.F.st.txs.length === 1 && new Set(par.map(x => x.transaction.id)).size === 1 && par.filter(x => !x.idempotentReplay).length === 1);
  R = rig(); await R.dep(10000); const rv = await R.res(10000);
  const race = await Promise.all([...Array.from({ length: 10 }, () => R.cap(rv.reservation.id, 3000).then(() => 'cap', e => e.code)), ...Array.from({ length: 10 }, () => R.rel(rv.reservation.id, 3000).then(() => 'rel', e => e.code))]);
  const won = race.filter(x => x === 'cap' || x === 'rel').length, resNow = R.F.st.reservations[0];
  ok('capture vs release race on one reservation: at most 3 of 3000 win, rest refused', won === 3 && race.filter(x => x === 'RESERVATION_INSUFFICIENT').length === 17, JSON.stringify(race.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {})));
  ok('...reservation never over-settled, reserved bucket equals what is left, integrity OK', resNow.captured + resNow.released === 9000 && R.bal()[1] === 1000 && (await R.verify()).ok);
  R = rig(); await R.dep(20000); const dbt = await R.deb(5000);
  const rfs = await Promise.all(Array.from({ length: 20 }, () => R.ref(dbt.transaction.id, 1000).then(() => 'ok', e => e.code)));
  ok('20 parallel refunds of 1000 against a 5000 debit: exactly 5 succeed (never more than the original)', rfs.filter(x => x === 'ok').length === 5 && R.bal()[0] === 20000 && (await R.verify()).ok);
  R = rig(); const pp = await R.pend(9000);
  const cf = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? R.svc.confirmPending : R.svc.cancelPending)({ actor: ADMIN, ctx: R.ctx, idemKey: key(), transactionId: pp.transaction.id, description: 'race' }).then(() => 'ok', e => e.code)));
  ok('10 parallel confirm/cancel of one pending deposit: resolved exactly once', cf.filter(x => x === 'ok').length === 1 && cf.filter(x => x === 'PENDING_ALREADY_RESOLVED').length === 9 && R.bal()[2] === 0 && (R.bal()[0] === 9000 || R.bal()[0] === 0) && (await R.verify()).ok);
  // mixed storm over 3 wallets with a seeded generator
  const S = rig(), ws = [S.cust, S.F.addCustomer(), S.F.addCustomer()]; let seed = 12345; const rnd = m => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % m; };
  const tgt = i => ({ customerNo: ws[i].customer_no }); let ops = [], resIds = [], txIds = [];
  for (let i = 0; i < 3; i++) await S.svc.deposit({ actor: ADMIN, ctx: S.ctx, idemKey: key(), target: tgt(i), amount: 50000, reference: null, description: 's' });
  for (let i = 0; i < 150; i++) {
    const w = rnd(3), amt = (1 + rnd(20)) * 500, kind = rnd(7);
    const A = { actor: ADMIN, ctx: S.ctx, idemKey: key() };
    if (kind === 0) ops.push(S.svc.deposit({ ...A, target: tgt(w), amount: amt, reference: null, description: 's' }));
    else if (kind === 1) ops.push(S.svc.debit({ ...A, target: tgt(w), amount: amt, reference: { type: 'booking', id: 'M' + i }, description: 's' }).then(r => (txIds.push(r.transaction.id), r)));
    else if (kind === 2) ops.push(S.svc.reserve({ ...A, target: tgt(w), amount: amt, reference: { type: 'booking', id: 'MR' + i }, description: 's' }).then(r => (resIds.push(r.reservation.id), r)));
    else if (kind === 3 && resIds.length) ops.push(S.svc.release({ ...A, reservationId: resIds[rnd(resIds.length)], amount: null, description: 's' }));
    else if (kind === 4 && resIds.length) ops.push(S.svc.capture({ ...A, reservationId: resIds[rnd(resIds.length)], amount: 500, description: 's' }));
    else if (kind === 5 && txIds.length) ops.push(S.svc.refund({ ...A, transactionId: txIds[rnd(txIds.length)], amount: 500, description: 's' }));
    else ops.push(S.svc.depositPending({ ...A, target: tgt(w), amount: amt, reference: null, description: 's' }));
    if (i % 10 === 9) await Promise.all(ops.map(p => p.catch(() => null))), ops = []; // waves, so later operations can use earlier results
  }
  await Promise.all(ops.map(p => p.catch(() => null)));
  const all = await S.svc.verifyAll({ limit: 100 });
  ok('mixed storm (150 random operations in waves over 3 wallets): every wallet consistent with its ledger', all.ok && all.walletsChecked === 3 && all.ledgerEntriesChecked > 20, JSON.stringify(all.problems));
  ok('...no bucket is ever negative, no reservation over-settled', S.F.st.wallets.every(w => w.available >= 0 && w.reserved >= 0 && w.pending >= 0) && S.F.st.reservations.every(r => r.captured + r.released <= r.amount && r.status === (r.captured + r.released === r.amount ? 'settled' : 'active')));
  ok('...money is conserved: ledger deltas sum to the wallet balances', S.F.st.wallets.every(w => { const t = S.F.st.txs.filter(x => x.walletId === w.id); return t.reduce((s, x) => s + x.dAvailable, 0) === w.available && t.reduce((s, x) => s + x.dReserved, 0) === w.reserved && t.reduce((s, x) => s + x.dPending, 0) === w.pending; }));
  // negative control: with the row lock switched off, the optimistic version check alone must still prevent corruption
  const N = rig({ noLocks: true }); await N.dep(10000);
  const nl = await Promise.all(Array.from({ length: 30 }, (_, i) => N.deb(1000, { type: 'booking', id: 'N' + i }).then(() => 'ok', e => e.code)));
  ok('negative control (locks OFF): the sequence/version guards turn lost updates into CONCURRENT_UPDATE, balance stays correct', nl.some(x => x === 'CONCURRENT_UPDATE') && N.bal()[0] === 10000 - 1000 * nl.filter(x => x === 'ok').length && N.bal()[0] >= 0 && (await N.verify()).ok, JSON.stringify(nl.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {})));

  // ================= authorization =================
  R = rig(); const other = R.F.addCustomer(); await R.dep(50000);
  const cust = R.customer();
  const forb = p => rejects(p, 403, 'FORBIDDEN');
  ok('customer cannot call deposit / debit / reserve / release / capture / refund / pending ops', await forb(R.svc.deposit({ actor: cust, ctx: R.ctx, idemKey: key(), target: R.t, amount: 5, reference: null, description: 'x' }))
    && await forb(R.svc.debit({ actor: cust, ctx: R.ctx, idemKey: key(), target: R.t, amount: 5, reference: { type: 'booking', id: 'c1' }, description: 'x' }))
    && await forb(R.svc.reserve({ actor: cust, ctx: R.ctx, idemKey: key(), target: R.t, amount: 5, reference: { type: 'booking', id: 'c2' }, description: 'x' }))
    && await forb(R.svc.release({ actor: cust, ctx: R.ctx, idemKey: key(), reservationId: '00000000-0000-4000-8000-000000000001', amount: null, description: 'x' }))
    && await forb(R.svc.capture({ actor: cust, ctx: R.ctx, idemKey: key(), reservationId: '00000000-0000-4000-8000-000000000001', amount: null, description: 'x' }))
    && await forb(R.svc.refund({ actor: cust, ctx: R.ctx, idemKey: key(), transactionId: '00000000-0000-4000-8000-000000000001', amount: null, description: 'x' }))
    && await forb(R.svc.depositPending({ actor: cust, ctx: R.ctx, idemKey: key(), target: R.t, amount: 5, reference: null, description: 'x' }))
    && await forb(R.svc.confirmPending({ actor: cust, ctx: R.ctx, idemKey: key(), transactionId: '00000000-0000-4000-8000-000000000001', description: 'x' }))
    && await forb(R.svc.setWalletStatus({ actor: cust, ctx: R.ctx, customerNo: R.cust.customer_no, status: 'frozen', reason: 'xxx' }))
    && R.bal()[0] === 50000);
  ok('unknown actor types are refused', await forb(R.svc.deposit({ actor: { type: 'guest', id: '1' }, ctx: R.ctx, idemKey: key(), target: R.t, amount: 5, reference: null, description: 'x' })) && await forb(R.svc.deposit({ actor: undefined, ctx: R.ctx, idemKey: key(), target: R.t, amount: 5, reference: null, description: 'x' })));
  ok('customer cannot target another customer\'s wallet', await forb(R.svc.createDepositIntent({ actor: cust, ctx: R.ctx, idemKey: key(), target: { customerId: other.id }, amount: 5, provider: 'sandbox' })));
  const mine = await R.self(100);
  ok('customer reads only their own ledger rows; another customer gets 404 for the same id', (await R.svc.getTransaction(R.cust.id, mine.transaction.id, R.ctx)).transaction.id === mine.transaction.id && await rejects(R.svc.getTransaction(other.id, mine.transaction.id, R.ctx), 404, 'TRANSACTION_NOT_FOUND'));
  const cv = await R.svc.listTransactions(R.cust.id, { limit: 10 }, R.ctx), av = await R.svc.adminListTransactions(R.cust.customer_no, { limit: 10 });
  ok('customer view hides actor / idempotency data, admin view shows it', cv.transactions.every(t => !('actorId' in t) && !('idempotencyKey' in t) && t.currency === 'IRT') && av.transactions.every(t => 'actorId' in t && 'idempotencyKey' in t));
  const before = R.bal()[0]; ok('admin amount above the sandbox admin limit => 422 LIMIT_EXCEEDED; exactly the limit is fine', await rejects(R.dep(50000001), 422, 'LIMIT_EXCEEDED') && (await R.dep(50000000)).wallet.availableToman === before + 50000000);
  ok('system actor is not subject to the admin cap but still to the balance ceiling', (await R.dep(60000000, { actor: SYSTEM })).transaction.actorType === 'system');
  // self deposit rules
  R = rig();
  ok('self-deposit: credits available, labelled sandbox, actor customer', (await R.self(1000)).wallet.availableToman === 1000 && R.F.st.txs[0].actorType === 'customer' && R.F.st.txs[0].provider === 'sandbox');
  ok('self-deposit: per-request cap (1,000,000)', await rejects(R.self(1000001), 422, 'LIMIT_EXCEEDED'));
  await R.self(1000000); await R.self(1000000); await R.self(1000000); await R.self(1000000); await R.self(999000);
  const dl = await errOf(R.self(1)); ok('self-deposit: daily cap (5,000,000) => 422 DAILY_LIMIT_EXCEEDED with remaining 0', dl && dl.code === 'DAILY_LIMIT_EXCEEDED' && dl.fields.remainingTodayToman === 0 && R.bal()[0] === 5000000);
  R.F.clock.t += 25 * 3600000; ok('self-deposit: cap resets after 24 hours', (await R.self(10)).wallet.availableToman === 5000010);
  const off = rig({ env: { WALLET_SANDBOX_SELF_DEPOSIT: 'false' } }); ok('self-deposit can be switched off', await rejects(off.self(10), 403, 'SELF_DEPOSIT_DISABLED') && await rejects(off.svc.createDepositIntent({ actor: off.customer(), ctx: off.ctx, idemKey: key(), target: { customerId: off.cust.id }, amount: 5, provider: 'sandbox' }), 403, 'SELF_DEPOSIT_DISABLED'));
  ok('self-deposit: invalid key / amount refused before anything is written', await rejects(R.self(10, { idemKey: 'x' }), 400, 'INVALID_IDEMPOTENCY_KEY'));
  // account / wallet status
  const rs = rig({ customer: { status: 'restricted' } }); await rs.dep(5000);
  ok('restricted account: customer cannot add money; admin can still operate; reading works', await rejects(rs.self(10), 403, 'ACCOUNT_RESTRICTED') && (await rs.deb(100)).wallet.availableToman === 4900 && (await rs.svc.getWallet(rs.cust.id, rs.ctx)).wallet.availableToman === 4900);
  const sp = rig({ customer: { status: 'suspended' } }); await sp.dep(5000);
  ok('suspended account: wallet behaves as frozen (no debit/reserve), admin may still credit and release', await rejects(sp.deb(1), 403, 'WALLET_FROZEN') && await rejects(sp.res(1), 403, 'WALLET_FROZEN') && (await sp.dep(1)).transaction.seq === 2);
  R = rig(); await R.dep(5000); const hold = await R.res(1000);
  const fz = await R.svc.setWalletStatus({ actor: ADMIN, ctx: R.ctx, customerNo: R.cust.customer_no, status: 'frozen', reason: 'fraud review' });
  ok('freeze: status changes, audited', fz.wallet.status === 'frozen' && R.F.st.audit.some(a => a.action === 'wallet_status_changed' && a.meta.to === 'frozen'));
  ok('frozen: customer blocked, admin debit/reserve blocked', await rejects(R.self(10), 403, 'WALLET_FROZEN') && await rejects(R.deb(1), 403, 'WALLET_FROZEN') && await rejects(R.res(1), 403, 'WALLET_FROZEN'));
  ok('frozen: existing reservation can still be released or captured, refunds and deposits by admin still work', (await R.rel(hold.reservation.id, 400)).wallet.reservedToman === 600 && (await R.cap(hold.reservation.id, 100)).wallet.reservedToman === 500 && (await R.dep(1)).transaction.kind === 'deposit');
  const un = await R.svc.setWalletStatus({ actor: ADMIN, ctx: R.ctx, customerNo: R.cust.customer_no, status: 'active', reason: 'cleared' });
  ok('unfreeze: back to active, reason stored, customer can deposit again', un.wallet.status === 'active' && un.wallet.statusReason === 'cleared' && (await R.self(10)).transaction.kind === 'deposit');
  ok('closing a wallet with money is refused', await rejects(R.svc.setWalletStatus({ actor: ADMIN, ctx: R.ctx, customerNo: R.cust.customer_no, status: 'closed', reason: 'close it' }), 409, 'WALLET_NOT_EMPTY'));
  const em = rig(); await em.svc.getWallet(em.cust.id, em.ctx); await em.svc.setWalletStatus({ actor: ADMIN, ctx: em.ctx, customerNo: em.cust.customer_no, status: 'closed', reason: 'account closed' });
  ok('closed wallet: every operation refused (customer and admin)', await rejects(em.dep(5), 403, 'WALLET_CLOSED') && await rejects(em.self(5), 403, 'WALLET_CLOSED') && await rejects(em.deb(5), 403, 'WALLET_CLOSED'));

  // ================= reservations: expiry =================
  R = rig(); await R.dep(10000); const ex1 = await R.res(3000, undefined, { expiresInSec: 60 }), ex2 = await R.res(2000, undefined, { expiresInSec: 600 }), ex3 = await R.res(1000, undefined, { expiresInSec: 60 });
  await R.cap(ex3.reservation.id, 1000);
  R.F.clock.t += 61000; const exp = await R.svc.releaseExpired({ limit: 10 });
  ok('expiry: only overdue ACTIVE reservations are released (the settled one and the long one are untouched)', exp.found === 1 && exp.released === 1 && eq(R.bal(), [7000, 2000, 0]) && R.F.st.reservations.find(r => r.id === ex1.reservation.id).status === 'settled');
  ok('expiry job is repeatable', (await R.svc.releaseExpired({})).found === 0 && (await R.verify()).ok && R.F.st.txs.some(t => t.actorType === 'system' && t.kind === 'release'));
  const expRun = rig(); await expRun.dep(5000); await expRun.res(1000, undefined, { expiresInSec: 60 }); expRun.F.clock.t += 61000;
  await Promise.all([expRun.svc.releaseExpired({}), expRun.svc.releaseExpired({})]);
  ok('two expiry jobs at the same time release once', eq(expRun.bal(), [5000, 0, 0]) && expRun.F.st.txs.filter(t => t.kind === 'release').length === 1);

  // ================= payment intents (future gateway path) =================
  R = rig();
  const it = await R.svc.createDepositIntent({ actor: R.customer(), ctx: R.ctx, idemKey: key(), target: { customerId: R.cust.id }, amount: 25000, provider: 'sandbox' });
  ok('intent: creates a pending deposit and a pending intent (sandbox provider, no redirect)', it.intent.status === 'pending' && it.intent.provider === 'sandbox' && /^sbx_/.test(it.intent.providerRef) && eq(R.bal(), [0, 0, 25000]) && it.transaction.kind === 'deposit_pending');
  ok('intent: the customer cannot resolve it', await rejects(R.svc.resolveDepositIntent({ actor: R.customer(), ctx: R.ctx, idemKey: key(), intentId: it.intent.id, outcome: 'succeeded', description: 'x' }), 403, 'FORBIDDEN'));
  const rsl = await R.svc.resolveDepositIntent({ actor: ADMIN, ctx: R.ctx, idemKey: key(), intentId: it.intent.id, outcome: 'succeeded', providerRef: 'sbx_final', description: 'sandbox paid' });
  ok('intent resolved "succeeded": pending -> available, intent closed', rsl.intent.status === 'succeeded' && rsl.intent.providerRef === 'sbx_final' && eq(R.bal(), [25000, 0, 0]) && !!rsl.intent.resolvedAt);
  ok('intent cannot be resolved twice', await rejects(R.svc.resolveDepositIntent({ actor: ADMIN, ctx: R.ctx, idemKey: key(), intentId: it.intent.id, outcome: 'failed', description: 'x' }), 409, 'INTENT_ALREADY_RESOLVED'));
  const it2 = await R.svc.createDepositIntent({ actor: ADMIN, ctx: R.ctx, idemKey: key(), target: R.t, amount: 9000, provider: 'sandbox' });
  await R.svc.resolveDepositIntent({ actor: ADMIN, ctx: R.ctx, idemKey: key(), intentId: it2.intent.id, outcome: 'failed', description: 'declined' });
  ok('intent resolved "failed": pending removed, nothing credited', eq(R.bal(), [25000, 0, 0]) && R.F.st.intents.find(i => i.id === it2.intent.id).status === 'failed' && (await R.verify()).ok);
  ok('Toman Cash is not activated: creating an intent with it fails closed, nothing written', await rejects(R.svc.createDepositIntent({ actor: ADMIN, ctx: R.ctx, idemKey: key(), target: R.t, amount: 5, provider: 'tomancash' }), 503, 'PROVIDER_DISABLED') && R.F.st.intents.length === 2);
  ok('unknown intent => 404', await rejects(R.svc.resolveDepositIntent({ actor: ADMIN, ctx: R.ctx, idemKey: key(), intentId: '00000000-0000-4000-8000-000000000003', outcome: 'failed', description: 'x' }), 404, 'INTENT_NOT_FOUND'));
  const par2 = rig(); const pi = await par2.svc.createDepositIntent({ actor: ADMIN, ctx: par2.ctx, idemKey: key(), target: par2.t, amount: 4000, provider: 'sandbox' });
  const pr = await Promise.all(Array.from({ length: 8 }, (_, i) => par2.svc.resolveDepositIntent({ actor: ADMIN, ctx: par2.ctx, idemKey: key(), intentId: pi.intent.id, outcome: i % 2 ? 'succeeded' : 'failed', description: 'race' }).then(() => 'ok', e => e.code)));
  ok('8 parallel resolutions of one intent: exactly one wins', pr.filter(x => x === 'ok').length === 1 && (par2.bal()[0] === 4000 || par2.bal()[0] === 0) && par2.bal()[2] === 0 && (await par2.verify()).ok);

  // ================= integrity detection =================
  R = rig(); await R.dep(1000); await R.res(100); await R.pend(50);
  ok('integrity: healthy wallet passes (balances, sequence, reservations, pending)', (await R.verify()).ok);
  R.wallet().available += 1; let v = await R.verify(); ok('integrity: tampered balance detected', !v.ok && v.issues.includes('BALANCES_DIFFER_FROM_LEDGER_SUM')); R.wallet().available -= 1;
  const gone = R.F.st.txs.splice(1, 1)[0]; v = await R.verify(); ok('integrity: missing ledger row (sequence gap) detected', !v.ok && v.issues.includes('SEQUENCE_GAP_OR_VERSION_MISMATCH')); R.F.st.txs.splice(1, 0, gone);
  R.F.st.reservations[0].released = 50; v = await R.verify(); ok('integrity: reserved bucket vs open reservations mismatch detected', !v.ok && v.issues.includes('RESERVED_DIFFERS_FROM_OPEN_RESERVATIONS')); R.F.st.reservations[0].released = 0;
  ok('integrity: verifyAll reports the bad wallet by customer number only', (await R.verify()).ok && (await R.svc.verifyAll({})).ok);
  R.wallet().pending = 0; const va = await R.svc.verifyAll({}); ok('integrity: verifyAll lists problems', !va.ok && va.problems[0].customerNo === R.cust.customer_no);

  // ================= atomicity, audit =================
  R = rig(); await R.svc.getWallet(R.cust.id, R.ctx); R.F.st.opts.failAuditOnce = true; const AK = 'atomic-key-0001';
  ok('audit failure rolls back the whole operation (no ledger row, no balance, no key)', !!(await errOf(R.dep(900, { idemKey: AK }))) && R.F.st.txs.length === 0 && eq(R.bal(), [0, 0, 0]) && R.F.st.idem.length === 0);
  ok('...and the same key can simply be retried', (await R.dep(900, { idemKey: AK })).wallet.availableToman === 900);
  R = rig(); await R.dep(5000); const q1 = await R.res(1000); await R.cap(q1.reservation.id, 400); await R.rel(q1.reservation.id); const dd = await R.deb(100); await R.ref(dd.transaction.id, 50); await R.self(10);
  const actions = new Set(R.F.st.audit.map(a => a.action));
  ok('every operation wrote an audit row', ['wallet_created', 'wallet_deposit', 'wallet_reserve', 'wallet_capture', 'wallet_release', 'wallet_debit', 'wallet_refund', 'wallet_self_deposit'].every(a => actions.has(a)), [...actions].join());
  ok('audit rows carry the wallet, the actor and amounts in toman', R.F.st.audit.filter(a => a.action === 'wallet_debit').every(a => a.entity_type === 'wallet' && a.actor_type === 'admin' && a.actor_id === 'boss' && a.meta.amountToman === 100 && a.meta.currency === 'IRT'));
  ok('audit hash chain stays valid across ledger writes', (await verifyChain(R.F.auditDb)).ok);
  ok('audit meta never contains secrets', !JSON.stringify(R.F.st.audit).match(/password|secret|authorization|bearer/i));
  R.F.st.audit[2].meta.amountToman = 1; ok('audit chain detects tampering', !(await verifyChain(R.F.auditDb)).ok);

  // ================= read APIs =================
  R = rig(); for (let i = 0; i < 7; i++) await R.dep(100 + i);
  const p1 = await R.svc.listTransactions(R.cust.id, { limit: 3 }, R.ctx), p2 = await R.svc.listTransactions(R.cust.id, { limit: 3, before: p1.nextBefore }, R.ctx), p3 = await R.svc.listTransactions(R.cust.id, { limit: 3, before: p2.nextBefore }, R.ctx);
  ok('pagination: newest first, cursor by seq, last page has nextBefore null', eq(p1.transactions.map(t => t.seq), [7, 6, 5]) && p1.nextBefore === 5 && eq(p2.transactions.map(t => t.seq), [4, 3, 2]) && p3.transactions.length === 1 && p3.nextBefore === null && p1.currency === 'IRT');
  ok('every amount in every view is a safe integer', [...p1.transactions, ...p2.transactions].every(t => Number.isSafeInteger(t.amountToman) && Number.isSafeInteger(t.balanceAfter.availableToman) && Number.isSafeInteger(t.effect.availableToman)));
  ok('admin wallet list / get', (await R.svc.adminListWallets('MI-TEST', 10)).wallets.length === 1 && (await R.svc.adminGetWallet(R.cust.customer_no)).wallet.customerNo === R.cust.customer_no && await rejects(R.svc.adminGetWallet('MI-NOSUCH22'), 404, 'CUSTOMER_NOT_FOUND'));

  console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' MOCKED WALLET LEDGER TESTS PASSED (SQL not executed: see tests/live)');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
