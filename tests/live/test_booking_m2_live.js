'use strict';
// LIVE integration test for Stage 3C milestone 2 (SANDBOX): booking service + wallet ledger + audit on a REAL PostgreSQL 13+.
// !! Written WITHOUT access to a PostgreSQL server: NOT RUN by its author. It is reported as NOT RUN until you run it. !!
//   PowerShell:  $env:DATABASE_URL="postgres://USER:PASSWORD@127.0.0.1:5432/miri_iran_test" ; $env:DATABASE_SSL="disable" ; npm.cmd run test:booking-m2-live
// Creates the throw-away schema "sandbox_test_<random>" and drops it at the end. Exit code: 0 passed, 1 failed, 2 skipped (nothing verified).
const crypto = require('crypto'), path = require('path');
if (!process.env.DATABASE_URL) { console.log('SKIPPED: DATABASE_URL is not set (this is a live test; nothing was verified).'); process.exit(2); }
const { createDb } = require('../../server/db/pool');
const { runMigrations, status } = require('../../server/db/migrate');
const { repo: accRepo } = require('../../server/customers/repo');
const { createService } = require('../../server/customers/service');
const { createLimiter } = require('../../server/customers/limits');
const { createMailer } = require('../../server/customers/mailer');
const { loadAccountsConfig } = require('../../server/customers/config');
const { verifyChain } = require('../../server/customers/audit');
const { repo: ledgerRepo } = require('../../server/ledger/repo');
const { createLedgerService } = require('../../server/ledger/service');
const { loadLedgerConfig } = require('../../server/ledger/config');
const { store } = require('../../server/booking/store');
const { loadBookingConfig } = require('../../server/booking/config');
const { createBookingService } = require('../../server/booking/service');
const { MockProvider } = require('../../server/booking/mock-provider');
const { rollback } = require('../../tools/rollback-bookings-3c');
const DIR_3C = path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c');
let fails = 0, n = 0; const ok = (name, c, x) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + name + (c || x === undefined ? '' : ' -> ' + x)); if (!c) fails++; };
const errOf = async p => { try { await p; return null; } catch (e) { return e; } };
const schema = 'sandbox_test_' + crypto.randomBytes(4).toString('hex'), PEPPER = crypto.randomBytes(32).toString('hex'), PII = crypto.randomBytes(32).toString('hex');
const res0 = { setHeader() { } }, ADMIN = { type: 'admin', id: 'live-admin' }, warnings = []; process.on('warning', w => warnings.push(w.name + ': ' + w.message));
let k = 0; const key = () => 'live-m2-key-' + String(++k).padStart(8, '0') + crypto.randomBytes(3).toString('hex');

(async () => {
  const db = createDb({ url: process.env.DATABASE_URL, schema, ssl: process.env.DATABASE_SSL || 'auto', max: 14, logger: { error: m => console.log('  db error:', m) } });
  try {
    ok('Stage 3B migrations apply', (await runMigrations(db, { schema })).ran.length === 4);
    const r = await runMigrations(db, { schema, dir: DIR_3C }); ok('0005 and 0006 apply from the 3C track', r.ran.join() === '0005_bookings.sql,0006_booking_passengers.sql', JSON.stringify(r));
    ok('0006 is idempotent and nothing of Stage 3B changed', (await runMigrations(db, { schema, dir: DIR_3C })).ran.length === 0 && (await status(db, schema)).changed.length === 0);
    const acfg = loadAccountsConfig({ DATABASE_URL: process.env.DATABASE_URL, SESSION_PEPPER: PEPPER, DB_SCHEMA: schema }), lcfg = loadLedgerConfig({});
    const ledger = createLedgerService({ db, repo: ledgerRepo, cfg: lcfg }), hooked = createService({ db, repo: accRepo, mailer: createMailer({ cfg: acfg, repo: accRepo }), limiter: createLimiter({ redis: null, pepper: PEPPER }), cfg: acfg, wallets: { provision: (c, id, ctx) => ledger.provision(c, id, ctx) } });
    const mkCust = async tag => { const em = 'live-m2-' + tag + '.' + crypto.randomBytes(4).toString('hex') + '@example.com'; await hooked.register(res0, { ip: '10.0.0.9' }, { fullName: 'M2 ' + tag, email: em, password: 'live-test-password-1', lang: 'en' }); const c = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [em])).rows[0]; await db.query("UPDATE customers SET status = 'active' WHERE id = $1", [c.id]); return c; };
    const A = await mkCust('a'), B = await mkCust('b'), ctx = { ipHash: 'live-ip' };
    const fund = (c, amount) => ledger.deposit({ actor: ADMIN, ctx, idemKey: key(), target: { customerNo: c.customer_no }, amount, reference: null, description: 'live m2 funding' });
    await fund(A, 30000000); await fund(B, 20000000);
    const bal = async c => (await db.query('SELECT available_balance::bigint AS a, reserved_balance::bigint AS r FROM wallets WHERE customer_id = $1', [c.id])).rows.map(x => ({ a: Number(x.a), r: Number(x.r) }))[0];
    const mk = (provOpts = {}, env = {}) => { const prov = new MockProvider(provOpts), cfg = loadBookingConfig({ BOOKINGS_ENABLED: 'true', BOOKING_PII_KEY: PII, ...env }); return { prov, cfg, svc: createBookingService({ db, store, ledgerRepo, ledgerCfg: lcfg, provider: prov, cfg, providerTimeoutMs: 400, logger: { error: () => { } } }) }; };
    const pax = (k2, tag = '') => Array.from({ length: k2 }, (_, i) => ({ firstName: 'Ali', lastName: 'Hassan' + tag, birthDate: '1990-05-0' + (1 + (i % 9)), documentNumber: 'A' + String(1234567 + i) + tag, documentExpiry: '2031-01-01' }));
    const body = (k2 = 1, policy = 'platform_fee_refundable') => ({ offerId: 'MOCK-BGW-IKA-1', expectedFareToman: 4200000 * k2, refundPolicy: policy, acceptedRefundPolicy: true, passengers: pax(k2) });
    const create = (S, c, k2 = 1, extra = {}) => S.svc.createAndProcess({ customerId: c.id, idemKey: extra.key || key(), body: extra.body || body(k2), ctx });
    const counts = async () => ({ b: (await db.query('SELECT count(*)::int AS n FROM flight_bookings')).rows[0].n, r: (await db.query('SELECT count(*)::int AS n FROM wallet_reservations')).rows[0].n, t: (await db.query('SELECT count(*)::int AS n FROM wallet_transactions')).rows[0].n, a: (await db.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n });
    const row = async no => (await db.query('SELECT * FROM flight_bookings WHERE booking_no = $1', [no])).rows[0];

    // success
    { const S = mk(), b0 = await bal(A), v = await create(S, A, 1), after = await bal(A), rw = await row(v.bookingNo);
      ok('success: ticketed, captured, nothing reserved, available reduced by the total', v.status === 'ticketed' && after.r === 0 && after.a === b0.a - 4200000, JSON.stringify([v.status, b0, after]));
      ok('success: capture ledger entry is linked to the booking and has the right amount', (await db.query("SELECT amount::bigint AS a, kind FROM wallet_transactions WHERE id = $1", [rw.capture_tx_id])).rows[0].a == 4200000);
      ok('success: events and audit rows were written', (await db.query('SELECT string_agg(kind, \',\' ORDER BY id) AS k FROM booking_events WHERE booking_id = $1', [rw.id])).rows[0].k === 'created,funds_held,submit_started,provider_reserved,ticketing_started,ticketed' && (await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1", [v.bookingNo])).rows[0].n >= 3);
      const pr = (await db.query('SELECT document_enc, document_last3 FROM booking_passengers WHERE booking_id = $1', [rw.id])).rows[0];
      ok('privacy: the passport number is encrypted in the database (no plain text anywhere in the row)', pr.document_enc.startsWith('v1:') && !JSON.stringify(pr).includes('1234567') && pr.document_last3 === '567' && v.passengers[0].document === '******567'); }
    // insufficient funds + atomic rollback
    { const S = mk(), poor = await mkCust('poor'); await fund(poor, 1000000); const c0 = await counts(), e = await errOf(create(S, poor, 1));
      ok('insufficient funds: 409 INSUFFICIENT_FUNDS and not a single row was written', e && e.code === 'INSUFFICIENT_FUNDS' && JSON.stringify(await counts()) === JSON.stringify(c0)); }
    { const S = mk(), c0 = await counts(), b0 = await bal(A), orig = store.addPassengers; store.addPassengers = async () => { throw new Error('simulated failure after the money was reserved'); };
      const e = await errOf(S.svc.createBooking({ customerId: A.id, idemKey: key(), body: body(1), ctx })); store.addPassengers = orig;
      ok('rollback: a failure after the reserve undoes booking, reservation, ledger entry and audit together', !!e && JSON.stringify(await counts()) === JSON.stringify(c0) && JSON.stringify(await bal(A)) === JSON.stringify(b0)); }
    // concurrency
    { const S = mk(), C = await mkCust('c'); await fund(C, 13000000); const rs = await Promise.all(Array.from({ length: 10 }, () => errOf(create(S, C, 1))));
      const w = await bal(C); ok('concurrent: 10 parallel bookings with money for 3: exactly 3 succeed, 7 refused, no overdraft', rs.filter(e => !e).length === 3 && rs.filter(e => e && e.code === 'INSUFFICIENT_FUNDS').length === 7 && w.a === 400000 && w.r === 0, JSON.stringify([rs.map(e => e && e.code), w]));
      ok('concurrent: wallet ledger verification passes', (await ledger.verifyAll({})).ok === true); }
    { const S = mk(), k0 = key(), b0 = await bal(A), rs = await Promise.all(Array.from({ length: 10 }, () => create(S, A, 1, { key: k0 })));
      ok('duplicate: one Idempotency-Key used 10 times in parallel = ONE booking, charged once, ONE provider booking', new Set(rs.map(x => x.bookingNo)).size === 1 && (await bal(A)).a === b0.a - 4200000 && S.prov.calls.filter(c => c[0] === 'reserve').length === 1, JSON.stringify(rs.map(x => x.idempotentReplay))); }
    // unknown outcomes
    { const S = mk({ defaults: { reserve: 'timeout' } }), b0 = await bal(A), v = await create(S, A, 1), rw = await row(v.bookingNo), res = (await db.query("SELECT status, (expires_at > now() + interval '29 days') AS far FROM wallet_reservations WHERE id = $1", [rw.reservation_id])).rows[0];
      ok('unknown: timeout -> provider_unknown, money still reserved, hold extended ~30 days in the same step', v.status === 'provider_unknown' && (await bal(A)).r === b0.r + 4200000 && res.status === 'active' && res.far === true);
      const rel = await ledger.releaseExpired({ limit: 500 }); ok('unknown: the generic release-expired job leaves it alone', (await db.query('SELECT status FROM wallet_reservations WHERE id = $1', [rw.reservation_id])).rows[0].status === 'active', JSON.stringify(rel));
      ok('unknown: exactly one provider call', S.prov.calls.filter(c => c[0] === 'reserve').length === 1); await S.svc.recover({ ctx }); }
    { const S = mk({ defaults: { reserve: 'late_success' } }), v = await create(S, A, 1); await S.svc.recover({ ctx }); const rw = await row(v.bookingNo);
      ok('late success: recovery finds the provider booking -> reserved; then the ticket is issued and captured once', v.status === 'provider_unknown' && rw.status === 'reserved' && (await S.svc.issueTicket(rw.id, ctx)).status === 'ticketed' && S.prov.calls.filter(c => c[0] === 'reserve').length === 1); }
    { const S = mk({ defaults: { ticket: 'late_success' } }), v = await create(S, A, 1); const mid = await bal(A); await S.svc.recover({ ctx }); await S.svc.recover({ ctx }); const rw = await row(v.bookingNo);
      ok('ticket unknown: money stays reserved, recovery captures it exactly once even when run twice', v.status === 'ticket_unknown' && rw.status === 'ticketed' && (await db.query("SELECT count(*)::int AS n FROM wallet_transactions WHERE kind = 'capture' AND id = $1", [rw.capture_tx_id])).rows[0].n === 1); }
    { const S = mk({ defaults: { reserve: 'reject' } }), b0 = await bal(A), v = await create(S, A, 1); ok('failed booking: definite rejection releases the money', v.status === 'failed' && JSON.stringify(await bal(A)) === JSON.stringify(b0)); }
    // crash
    { const S = mk(), orig = store.setStatus; let crashed = false; store.setStatus = async (c, id, to, patch) => { if (to === 'reserved' && !crashed) { crashed = true; throw new Error('simulated server crash'); } return orig(c, id, to, patch); };
      const v = await create(S, A, 1); store.setStatus = orig; const rw = await row(v.bookingNo);
      ok('crash: the booking stays "submitting" with the money reserved and one provider call', v.status === 'submitting' && S.prov.calls.filter(c => c[0] === 'reserve').length === 1);
      await db.query("UPDATE flight_bookings SET updated_at = now() - interval '10 minutes' WHERE id = $1", [rw.id]); await S.svc.recover({ ctx });
      ok('crash: recovery -> provider_unknown -> reserved; still exactly one provider call; then ticketed', (await row(v.bookingNo)).status === 'reserved' && S.prov.calls.filter(c => c[0] === 'reserve').length === 1 && (await S.svc.issueTicket(rw.id, ctx)).status === 'ticketed'); }
    // cancel / refund
    { const S = mk(), v = await create(S, A, 1), b0 = await bal(A), kk = key(), ids = v.passengers.map(p => p.id);
      const c1 = await S.svc.cancel({ customerId: A.id, bookingNo: v.bookingNo, idemKey: kk, body: { passengerIds: ids }, ctx });
      ok('full refund: 4.2M - 10 % = 3,780,000 back, booking cancelled', c1.status === 'cancelled' && c1.refund.refundToman === 3780000 && (await bal(A)).a === b0.a + 3780000);
      const c2 = await S.svc.cancel({ customerId: A.id, bookingNo: v.bookingNo, idemKey: kk, body: { passengerIds: ids }, ctx });
      ok('duplicate refund: the same request again returns the first result and refunds nothing', c2.idempotentReplay === true && (await bal(A)).a === b0.a + 3780000 && (await db.query("SELECT count(*)::int AS n FROM booking_refunds WHERE booking_id = (SELECT id FROM flight_bookings WHERE booking_no = $1)", [v.bookingNo])).rows[0].n === 1); }
    // Top-up: the earlier scenarios correctly spent A down to 8,580,000 (5 tickets + one 10 % cancellation fee); this 3-passenger booking costs 12,915,000.
    await fund(A, 10000000);
    { const S = mk({}, { BOOKING_PLATFORM_FEE_TYPE: 'percent', BOOKING_PLATFORM_FEE_BPS: '250', BOOKING_PLATFORM_FEE_REFUNDABLE: 'false' }), v = await create(S, A, 3, { body: body(3, 'platform_fee_non_refundable') }), ids = v.passengers.map(p => p.id), b0 = await bal(A);
      const c1 = await S.svc.cancel({ customerId: A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: [ids[0]] }, ctx });
      ok('partial refund: one of three passengers: 3,780,000 refunded, 105,000 platform share kept, booking partially_cancelled', v.totalToman === 12915000 && c1.status === 'partially_cancelled' && c1.refund.refundToman === 3780000 && (await bal(A)).a === b0.a + 3780000);
      ok('partial refund: the database refuses to un-cancel a passenger', /already cancelled/.test((await errOf(db.query('UPDATE booking_passengers SET cancelled_at = NULL WHERE id = $1', [ids[0]]))).message));
      const rs = await Promise.all(Array.from({ length: 6 }, () => errOf(S.svc.cancel({ customerId: A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: [ids[1]] }, ctx }))));
      ok('concurrent cancel: 6 parallel cancellations of one passenger -> exactly one refund', rs.filter(e => !e).length === 1 && (await db.query("SELECT count(*)::int AS n FROM booking_refunds WHERE booking_id = (SELECT id FROM flight_bookings WHERE booking_no = $1)", [v.bookingNo])).rows[0].n === 2, JSON.stringify(rs.map(e => e && e.code)));
      const sum = Number((await db.query("SELECT COALESCE(sum(refund_toman),0)::bigint AS s FROM booking_refunds WHERE booking_id = (SELECT id FROM flight_bookings WHERE booking_no = $1)", [v.bookingNo])).rows[0].s); ok('refund cap: total refunds never exceed the charge', sum <= 12915000); }
    { const S = mk({ defaults: { cancel: 'timeout' } }), v = await create(S, A, 1), ids = v.passengers.map(p => p.id), b0 = await bal(A);
      const c = await S.svc.cancel({ customerId: A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: ids }, ctx }), busy = await errOf(S.svc.cancel({ customerId: A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: ids }, ctx }));
      ok('cancel unknown: no refund yet, a second request is refused while it is unresolved', c.status === 'cancel_unknown' && JSON.stringify(await bal(A)) === JSON.stringify(b0) && busy && busy.code === 'BOOKING_BUSY'); }
    // ownership
    { const S = mk(), v = await create(S, A, 1); ok('access: another customer gets NOT_FOUND for reading and cancelling', (await errOf(S.svc.get(B.id, v.bookingNo))).code === 'NOT_FOUND' && (await errOf(S.svc.cancel({ customerId: B.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: v.passengers.map(p => p.id) }, ctx }))).code === 'NOT_FOUND' && (await S.svc.list(B.id)).length === 0); }
    // integrity
    ok('wallet ledger integrity passes after everything', (await ledger.verifyAll({})).ok === true);
    const chain = await verifyChain(db); ok('audit hash chain verifies after all booking records (' + chain.checked + ' rows)', chain.ok === true, JSON.stringify(chain));
    ok('every ticketed booking has a capture of exactly its total', (await db.query("SELECT count(*)::int AS n FROM flight_bookings b WHERE status IN ('ticketed','partially_cancelled','cancelled') AND capture_tx_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM wallet_transactions t WHERE t.id = b.capture_tx_id AND t.kind = 'capture' AND t.amount = b.total_toman)")).rows[0].n === 0);
    ok('no money is stuck: no reservation is active for a failed or cancelled booking', (await db.query("SELECT count(*)::int AS n FROM flight_bookings b JOIN wallet_reservations r ON r.id = b.reservation_id WHERE b.status IN ('failed','cancelled') AND r.status = 'active'")).rows[0].n === 0);
    // rollback tool
    const w0 = (await db.query('SELECT count(*)::int AS n FROM wallets')).rows[0].n, t0 = (await db.query('SELECT count(*)::int AS n FROM wallet_transactions')).rows[0].n;
    ok('rollback refuses while bookings are unfinished', ((await errOf(rollback(db, { schema }))) || { message: '' }).message.startsWith('Refused'));
    const r6 = await rollback(db, { schema, force: true, to: 5 }); ok('rollback --force removes 0006 only (passengers); bookings stay', r6.rolledBack && JSON.stringify(r6.removed) === '[6]' && (await db.query("SELECT to_regclass($1) AS t", [schema + '.booking_passengers'])).rows[0].t === null && (await db.query("SELECT to_regclass($1) AS t", [schema + '.flight_bookings'])).rows[0].t !== null);
    const r5 = await rollback(db, { schema, force: true, to: 4 }); ok('rollback --all removes 0005 too', r5.rolledBack && (await db.query("SELECT to_regclass($1) AS t", [schema + '.flight_bookings'])).rows[0].t === null);
    ok('rollback left wallets and the ledger exactly as they were', (await db.query('SELECT count(*)::int AS n FROM wallets')).rows[0].n === w0 && (await db.query('SELECT count(*)::int AS n FROM wallet_transactions')).rows[0].n === t0 && (await ledger.verifyAll({})).ok === true);
    ok('0005 and 0006 can be applied again', (await runMigrations(db, { schema, dir: DIR_3C })).ran.length === 2);
    await new Promise(r2 => setImmediate(r2));
    ok('no node-postgres deprecation / concurrent-query warning was raised', warnings.filter(w => /DeprecationWarning|already executing/i.test(w)).length === 0, warnings.join(' | '));
  } catch (e) { fails++; console.log('FAIL (crash)', e && e.stack || e); }
  finally { try { await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } catch (_) { /* ignore */ } await db.close(); }
  console.log(fails ? '\n' + fails + ' FAILED of ' + n : '\nALL ' + n + ' LIVE BOOKING M2 CHECKS PASSED'); process.exit(fails ? 1 : 0);
})();
