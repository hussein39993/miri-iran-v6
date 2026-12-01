'use strict';
// LIVE integration test for Stage 3B Part 1: runs the REAL migrations and the REAL SQL against a REAL PostgreSQL (version 13 or newer).
// Needs DATABASE_URL (EXTERNAL url from a PC, or the internal one from the Render Shell). Not part of "npm test".
// It creates a throw-away schema "sandbox_test_<random>" and drops it at the end. It never touches the "sandbox" schema.
//   Windows PowerShell:   $env:DATABASE_URL="postgres://..." ; $env:DATABASE_SSL="require" ; npm run test:wallet-live
// Exit code: 0 = all passed, 1 = a check failed, 2 = skipped (no DATABASE_URL: NOTHING was verified).
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
if (!process.env.DATABASE_URL) { console.log('SKIPPED: DATABASE_URL is not set (this is a live test; nothing was verified).'); process.exit(2); }
const { createDb } = require('../../server/db/pool');
const { runMigrations, status, loadMigrations } = require('../../server/db/migrate');
const { repo: accRepo } = require('../../server/customers/repo');
const { createService } = require('../../server/customers/service');
const { createLimiter } = require('../../server/customers/limits');
const { createMailer } = require('../../server/customers/mailer');
const { loadAccountsConfig } = require('../../server/customers/config');
const { verifyChain } = require('../../server/customers/audit');
const { repo } = require('../../server/ledger/repo');
const { createLedgerService } = require('../../server/ledger/service');
const { loadLedgerConfig } = require('../../server/ledger/config');
const { rollback } = require('../../tools/rollback-wallet-3b');

let fails = 0, n = 0; const ok = (name, c, x) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + name + (c || x === undefined ? '' : ' -> ' + x)); if (!c) fails++; };
const code = async p => { try { await p; return 'none'; } catch (e) { return e.code || e.message; } };
const schema = 'sandbox_test_' + crypto.randomBytes(4).toString('hex'), PEPPER = crypto.randomBytes(32).toString('hex');
const warnings = []; process.on('warning', w => warnings.push(w.name + ': ' + w.message));   // Stage 3B: catches the node-postgres concurrent-query deprecation
const res0 = { setHeader() { } }, ADMIN = { type: 'admin', id: 'live-admin' };
let k = 0; const key = () => 'live-key-' + String(++k).padStart(8, '0') + crypto.randomBytes(3).toString('hex');

(async () => {
  const db = createDb({ url: process.env.DATABASE_URL, schema, ssl: process.env.DATABASE_SSL || 'auto', max: 12, logger: { error: m => console.log('  db error:', m) } });
  try {
    // ---- migrations, including the back-fill for customers that already exist ----
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-')); for (const m of loadMigrations().filter(x => x.version <= 2)) fs.writeFileSync(path.join(tmp, m.file), m.sql);
    const r12 = await runMigrations(db, { schema, dir: tmp }); ok('baseline migrations 0001+0002 apply (Stage 3A state)', r12.ran.length === 2);
    const cfgA = loadAccountsConfig({ DATABASE_URL: process.env.DATABASE_URL, SESSION_PEPPER: PEPPER, DB_SCHEMA: schema });
    const limiter = createLimiter({ redis: null, pepper: PEPPER }), mailer = createMailer({ cfg: cfgA, repo: accRepo });
    const oldSvc = createService({ db, repo: accRepo, mailer, limiter, cfg: cfgA });   // Stage 3A behaviour: no wallet hook
    const em = () => 'live.' + crypto.randomBytes(4).toString('hex') + '@example.com';
    const e0 = em(); await oldSvc.register(res0, { ip: '10.0.0.1' }, { fullName: 'Existing Customer', email: e0, password: 'live-test-password-1', lang: 'en' });
    ok('a customer that exists BEFORE the wallet migration is present', (await db.query('SELECT count(*)::int AS n FROM customers')).rows[0].n === 1);
    const r34 = await runMigrations(db, { schema }); ok('migrations 0003 + 0004 apply on top', r34.ran.join() === '0003_wallet_core.sql,0004_wallet_payment_intents.sql', JSON.stringify(r34));
    ok('migrations are idempotent', (await runMigrations(db, { schema })).ran.length === 0);
    const st = await status(db, schema); ok('status: 4 applied, 0 pending, 0 changed', st.applied === 4 && st.pending.length === 0 && st.changed.length === 0, JSON.stringify(st));
    const db2 = createDb({ url: process.env.DATABASE_URL, schema, ssl: process.env.DATABASE_SSL || 'auto' });
    ok('concurrent migration runs are safe', (await Promise.all([runMigrations(db, { schema }), runMigrations(db2, { schema })])).every(x => x.ran.length === 0)); await db2.close();
    const old = (await db.query('SELECT id FROM customers')).rows[0].id;
    const bw = (await db.query('SELECT * FROM wallets WHERE customer_id = $1', [old])).rows[0];
    ok('back-fill: the existing customer received an empty IRT wallet, nothing else changed', !!bw && bw.currency === 'IRT' && bw.available_balance === '0' && bw.version === '0' && bw.status === 'active' && (await db.query('SELECT count(*)::int AS n FROM customers')).rows[0].n === 1);

    const svc = createLedgerService({ db, repo, cfg: loadLedgerConfig({}) });
    const cfg = cfgA, hooked = createService({ db, repo: accRepo, mailer, limiter, cfg, wallets: { provision: (c, id, ctx) => svc.provision(c, id, ctx) } });
    const mk = async name => { const e = em(); await hooked.register(res0, { ip: '10.0.0.2' }, { fullName: name, email: e, password: 'live-test-password-1', lang: 'en' }); const row = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [e])).rows[0]; await db.query("UPDATE customers SET status = 'active' WHERE id = $1", [row.id]); return row; };
    const A = await mk('Alice Live'), B = await mk('Bob Live');
    ok('registration creates the wallet in the same transaction (system audit row)', (await db.query('SELECT count(*)::int AS n FROM wallets WHERE customer_id = ANY($1::uuid[])', [[A.id, B.id]])).rows[0].n === 2 && (await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'wallet_created'")).rows[0].n >= 2);
    const T = c => ({ customerNo: c.customer_no }), ctx = { ipHash: 'live-ip-hash' };
    const dep = (c, amount, x = {}) => svc.deposit({ actor: ADMIN, ctx, idemKey: key(), target: T(c), amount, reference: null, description: 'live', ...x });
    const deb = (c, amount, id, x = {}) => svc.debit({ actor: ADMIN, ctx, idemKey: key(), target: T(c), amount, reference: { type: 'booking', id: id || crypto.randomBytes(5).toString('hex') }, description: 'live', ...x });
    const bal = async c => (await db.query('SELECT available_balance::int AS a, reserved_balance::int AS r, pending_balance::int AS p, version::int AS v FROM wallets WHERE customer_id = $1', [c.id])).rows[0];

    // ---- operations with the real SQL ----
    const d1 = await dep(A, 100000); ok('deposit', d1.wallet.availableToman === 100000 && d1.transaction.seq === 1);
    const db1 = await deb(A, 30000, 'B1'); ok('debit', db1.wallet.availableToman === 70000);
    const rs = await svc.reserve({ actor: ADMIN, ctx, idemKey: key(), target: T(A), amount: 20000, reference: { type: 'booking', id: 'R1' }, description: 'live' }); ok('reserve', rs.wallet.reservedToman === 20000 && rs.wallet.availableToman === 50000);
    const cp = await svc.capture({ actor: ADMIN, ctx, idemKey: key(), reservationId: rs.reservation.id, amount: 5000, description: 'live' }); ok('capture (partial)', cp.reservation.remainingToman === 15000);
    const rl = await svc.release({ actor: ADMIN, ctx, idemKey: key(), reservationId: rs.reservation.id, amount: null, description: 'live' }); ok('release (rest)', rl.reservation.status === 'settled' && rl.wallet.availableToman === 65000 && rl.wallet.reservedToman === 0);
    const rf = await svc.refund({ actor: ADMIN, ctx, idemKey: key(), transactionId: cp.transaction.id, amount: 5000, description: 'live' }); ok('refund of a capture', rf.wallet.availableToman === 70000);
    const pd = await svc.depositPending({ actor: ADMIN, ctx, idemKey: key(), target: T(A), amount: 9000, reference: null, description: 'live' });
    const pc = await svc.confirmPending({ actor: ADMIN, ctx, idemKey: key(), transactionId: pd.transaction.id, description: 'live' }); ok('pending deposit then confirm', pc.wallet.pendingToman === 0 && pc.wallet.availableToman === 79000);
    const it = await svc.createDepositIntent({ actor: { type: 'customer', id: A.id }, ctx, idemKey: key(), target: { customerId: A.id }, amount: 4000, provider: 'sandbox' });
    const ri = await svc.resolveDepositIntent({ actor: ADMIN, ctx, idemKey: key(), intentId: it.intent.id, outcome: 'succeeded', description: 'live' }); ok('payment intent flow (sandbox)', ri.intent.status === 'succeeded' && ri.wallet.availableToman === 83000);
    const same = key(), x1 = await dep(B, 777, { idemKey: same }), x2 = await dep(B, 777, { idemKey: same }); ok('idempotent replay (real jsonb round-trip)', x2.idempotentReplay === true && x2.transaction.id === x1.transaction.id && (await bal(B)).a === 777);
    ok('same key + different body => 422', await code(dep(B, 778, { idemKey: same })) === 'IDEMPOTENCY_KEY_REUSED');
    ok('insufficient funds => 409 and nothing written', await code(deb(B, 778)) === 'INSUFFICIENT_FUNDS' && (await bal(B)).a === 777);
    ok('duplicate business reference => DUPLICATE_REFERENCE (unique index)', await code(deb(A, 1, 'B1')) === 'DUPLICATE_REFERENCE');
    ok('integrity: wallet agrees with its ledger', (await svc.verifyWallet(A.customer_no)).ok && (await svc.verifyWallet(B.customer_no)).ok);

    // ---- database-level protection (what the DB itself refuses, even to buggy code) ----
    const anyTx = (await db.query('SELECT id FROM wallet_transactions LIMIT 1')).rows[0].id, aw = (await db.query('SELECT id FROM wallets WHERE customer_id = $1', [A.id])).rows[0].id;
    ok('ledger rows cannot be UPDATEd', (await code(db.query('UPDATE wallet_transactions SET amount = 1 WHERE id = $1', [anyTx]))) === 'P0001');
    ok('ledger rows cannot be DELETEd', (await code(db.query('DELETE FROM wallet_transactions WHERE id = $1', [anyTx]))) === 'P0001');
    ok('ledger cannot be TRUNCATEd (trigger or foreign-key guard)', ['P0001', '0A000'].includes(await code(db.query('TRUNCATE wallet_transactions'))));
    ok('a negative balance is refused by the database', (await code(db.query('UPDATE wallets SET available_balance = -1 WHERE id = $1', [aw]))) === '23514');
    ok('balance changed WITHOUT a ledger row is refused at COMMIT', (await code(db.tx(c => c.query('UPDATE wallets SET available_balance = available_balance + 1 WHERE id = $1', [aw])))) === 'P0001' && (await svc.verifyWallet(A.customer_no)).ok);
    ok('a ledger row with an impossible shape is refused', (await code(db.query("INSERT INTO wallet_transactions (wallet_id, seq, kind, amount, delta_available, delta_reserved, delta_pending, available_after, reserved_after, pending_after, idempotency_scope, idempotency_key, actor_type) VALUES ($1, 999, 'deposit', 5, -5, 0, 0, 0, 0, 0, 's', 'shape-key-001', 'admin')", [aw]))) === '23514');
    ok('a non-positive amount is refused', (await code(db.query("INSERT INTO wallet_transactions (wallet_id, seq, kind, amount, delta_available, delta_reserved, delta_pending, available_after, reserved_after, pending_after, idempotency_scope, idempotency_key, actor_type) VALUES ($1, 998, 'deposit', 0, 0, 0, 0, 0, 0, 0, 's', 'shape-key-002', 'admin')", [aw]))) === '23514');
    ok('currency other than IRT is refused', (await code(db.query("UPDATE wallets SET currency = 'USD' WHERE id = $1", [aw]))) === '23514');
    ok('environment other than sandbox is refused', (await code(db.query("UPDATE wallets SET environment = 'production' WHERE id = $1", [aw]))) === '23514');
    ok('a duplicate sequence number is refused', (await code(db.query("INSERT INTO wallet_transactions (wallet_id, seq, kind, amount, delta_available, delta_reserved, delta_pending, available_after, reserved_after, pending_after, idempotency_scope, idempotency_key, actor_type) VALUES ($1, 1, 'deposit', 5, 5, 0, 0, 5, 0, 0, 's', 'dup-seq-key-1', 'admin')", [aw]))) === '23505');
    // Stage 3B fix: the assertion is unchanged in intent (the DELETE must be refused by the database), but it now reports the real
    // SQLSTATE, accepts both integrity-violation codes PostgreSQL uses for RESTRICT (23503 foreign_key_violation, 23001 restrict_violation),
    // and ALSO proves that the customer and the wallet are still there afterwards.
    const delErr = await db.query('DELETE FROM customers WHERE id = $1', [A.id]).then(() => null, e => e);
    ok('a customer that owns a wallet cannot be deleted (RESTRICT)', !!delErr && ['23503', '23001'].includes(delErr.code), delErr ? 'SQLSTATE ' + delErr.code + ' / ' + delErr.message : 'the DELETE succeeded');
    ok('the refused DELETE names the wallets foreign key and removed nothing', !!delErr && /wallets/.test(String(delErr.constraint) + ' ' + delErr.message) && (await db.query('SELECT count(*)::int AS n FROM customers WHERE id = $1', [A.id])).rows[0].n === 1 && (await db.query('SELECT count(*)::int AS n FROM wallets WHERE customer_id = $1', [A.id])).rows[0].n === 1, delErr && delErr.message);
    ok('a second wallet for the same customer is refused', (await code(db.query('INSERT INTO wallets (customer_id) VALUES ($1)', [A.id]))) === '23505');

    // ---- concurrency on real connections ----
    const C = await mk('Carol Live'); await dep(C, 10000);
    const storm = await Promise.all(Array.from({ length: 40 }, () => deb(C, 1000).then(() => 'ok', e => e.code)));
    ok('40 parallel debits of 1000 on 10000: exactly 10 succeed, 30 INSUFFICIENT_FUNDS', storm.filter(x => x === 'ok').length === 10 && storm.filter(x => x === 'INSUFFICIENT_FUNDS').length === 30, JSON.stringify(storm.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {})));
    ok('...balance exactly 0 and ledger consistent', (await bal(C)).a === 0 && (await svc.verifyWallet(C.customer_no)).ok);
    const D = await mk('Dave Live'), sk = key(); const par = await Promise.all(Array.from({ length: 20 }, () => dep(D, 4242, { idemKey: sk })));
    ok('20 parallel requests with ONE idempotency key: money moves once', (await bal(D)).a === 4242 && new Set(par.map(x => x.transaction.id)).size === 1 && par.filter(x => !x.idempotentReplay).length === 1);
    await dep(D, 10000); const rv = await svc.reserve({ actor: ADMIN, ctx, idemKey: key(), target: T(D), amount: 10000, reference: { type: 'booking', id: 'RACE' }, description: 'live' });
    const race = await Promise.all([...Array.from({ length: 8 }, () => svc.capture({ actor: ADMIN, ctx, idemKey: key(), reservationId: rv.reservation.id, amount: 3000, description: 'live' }).then(() => 'c', e => e.code)), ...Array.from({ length: 8 }, () => svc.release({ actor: ADMIN, ctx, idemKey: key(), reservationId: rv.reservation.id, amount: 3000, description: 'live' }).then(() => 'r', e => e.code))]);
    ok('capture vs release race: at most 3 of 3000 win', race.filter(x => x === 'c' || x === 'r').length === 3 && (await svc.verifyWallet(D.customer_no)).ok, JSON.stringify(race));
    const E = await mk('Erin Live'); await dep(E, 20000); const ed = await deb(E, 5000);
    const rfs = await Promise.all(Array.from({ length: 12 }, () => svc.refund({ actor: ADMIN, ctx, idemKey: key(), transactionId: ed.transaction.id, amount: 1000, description: 'live' }).then(() => 'ok', e => e.code)));
    ok('12 parallel refunds of 1000 against a 5000 debit: exactly 5 succeed', rfs.filter(x => x === 'ok').length === 5 && (await bal(E)).a === 20000);
    const P = await mk('Pat Live'), pp = await svc.depositPending({ actor: ADMIN, ctx, idemKey: key(), target: T(P), amount: 6000, reference: null, description: 'live' });
    const cf = await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? svc.confirmPending : svc.cancelPending)({ actor: ADMIN, ctx, idemKey: key(), transactionId: pp.transaction.id, description: 'live' }).then(() => 'ok', e => e.code)));
    ok('parallel confirm / cancel of one pending deposit: exactly one wins', cf.filter(x => x === 'ok').length === 1 && (await bal(P)).p === 0 && (await svc.verifyWallet(P.customer_no)).ok);
    const F = await mk('Fay Live'); await db.query('DELETE FROM wallets WHERE customer_id = $1', [F.id]);
    const gw = await Promise.all(Array.from({ length: 20 }, () => svc.getWallet(F.id, ctx)));
    ok('20 parallel first accesses of a customer without wallet create exactly one', gw.every(x => x.wallet.id === gw[0].wallet.id) && (await db.query('SELECT count(*)::int AS n FROM wallets WHERE customer_id = $1', [F.id])).rows[0].n === 1);
    await dep(F, 50000); const exr = await svc.reserve({ actor: ADMIN, ctx, idemKey: key(), target: T(F), amount: 1000, reference: { type: 'booking', id: 'EXP' }, expiresInSec: 60, description: 'live' });
    await db.query("UPDATE wallet_reservations SET expires_at = now() - interval '1 minute' WHERE id = $1", [exr.reservation.id]);
    const ej = await Promise.all([svc.releaseExpired({}), svc.releaseExpired({})]); ok('two expiry jobs at once release the reservation once', (await bal(F)).r === 0 && (await bal(F)).a === 50000 && (await db.query("SELECT count(*)::int AS n FROM wallet_transactions WHERE kind = 'release' AND reservation_id = $1", [exr.reservation.id])).rows[0].n === 1, JSON.stringify(ej));
    const all = await svc.verifyAll({ limit: 200 }); ok('verifyAll: every wallet agrees with its ledger after the storms', all.ok && all.walletsChecked >= 7, JSON.stringify(all.problems));
    ok('audit hash chain is valid after all wallet writes', (await verifyChain(db)).ok);
    ok('every ledger row has a matching audit row', (await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'wallet_%'")).rows[0].n >= (await db.query('SELECT count(*)::int AS n FROM wallet_transactions')).rows[0].n);
    const sumOk = (await db.query(`SELECT count(*)::int AS bad FROM wallets w WHERE w.available_balance <> COALESCE((SELECT sum(delta_available) FROM wallet_transactions t WHERE t.wallet_id = w.id), 0)
      OR w.reserved_balance <> COALESCE((SELECT sum(delta_reserved) FROM wallet_transactions t WHERE t.wallet_id = w.id), 0) OR w.pending_balance <> COALESCE((SELECT sum(delta_pending) FROM wallet_transactions t WHERE t.wallet_id = w.id), 0)`)).rows[0].bad;
    ok('SQL cross-check: no wallet differs from the sum of its ledger deltas', sumOk === 0);

    // ---- rollback tool against the real database ----
    let refused = 'none'; try { await rollback(db, { schema, to: 2 }); } catch (e) { refused = e.message; } ok('rollback refuses while wallets hold money', /REFUSED/.test(refused));
    const rb = await rollback(db, { schema, to: 3 }, null).catch(e => ({ err: e.message })); ok('rollback --to 3 (pending intents) is refused or removes 0004', rb.err ? /REFUSED/.test(rb.err) : rb.rolledBack.join() === '4');
    const rb2 = await rollback(db, { schema, to: 2, force: true }); ok('rollback --to 2 --force removes wallet tables, keeps customers and audit', rb2.rolledBack.length >= 1 && (await db.query("SELECT to_regclass($1) AS t", [schema + '.wallets'])).rows[0].t === null && (await db.query('SELECT count(*)::int AS n FROM customers')).rows[0].n >= 7 && (await verifyChain(db)).ok);
    const st2 = await status(db, schema); ok('after rollback the two wallet migrations are pending again', st2.applied === 2 && st2.pending.length === 2);
    ok('migrations re-apply cleanly after a rollback (with back-fill)', (await runMigrations(db, { schema })).ran.length === 2 && (await db.query('SELECT count(*)::int AS w FROM wallets')).rows[0].w >= 7);
    await new Promise(r => setImmediate(r));
    ok('no node-postgres deprecation / concurrent-query warning was raised', warnings.filter(w => /DeprecationWarning|already executing/i.test(w)).length === 0, warnings.join(' | '));
  } catch (e) { fails++; console.log('FAIL (crash)', e && e.stack || e); }
  finally { try { await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } catch (_) { /* ignore */ } await db.close(); }
  console.log(fails ? '\n' + fails + ' FAILED of ' + n : '\nALL ' + n + ' LIVE WALLET CHECKS PASSED'); process.exit(fails ? 1 : 0);
})();
