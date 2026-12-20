'use strict';
// LIVE integration test for Stage 3C milestone 1 (SANDBOX): the REAL migrations (0001-0004 + 0005 from migrations-3c) and the REAL SQL against a REAL PostgreSQL 13+.
// !! It was written WITHOUT access to a PostgreSQL server and has NOT been run by its author. It is reported as NOT RUN until you run it. !!
//   PowerShell:  $env:DATABASE_URL="postgres://USER:PASSWORD@127.0.0.1:5432/miri_iran_test" ; $env:DATABASE_SSL="disable" ; npm.cmd run test:booking-live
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
const { repo: ledgerRepo } = require('../../server/ledger/repo');
const { createLedgerService } = require('../../server/ledger/service');
const { loadLedgerConfig } = require('../../server/ledger/config');
const { bind } = require('../../server/booking/repo');
const { submitBooking } = require('../../server/booking/submit');
const { MockProvider } = require('../../server/booking/mock-provider');
const { rollback } = require('../../tools/rollback-bookings-3c');
const DIR_3C = path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c');

let fails = 0, n = 0; const ok = (name, c, x) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + name + (c || x === undefined ? '' : ' -> ' + x)); if (!c) fails++; };
const err = async p => { try { await p; return { code: 'none', message: '' }; } catch (e) { return { code: e.code || 'ERR', message: String(e.message) }; } };
const schema = 'sandbox_test_' + crypto.randomBytes(4).toString('hex'), PEPPER = crypto.randomBytes(32).toString('hex');
const res0 = { setHeader() { } }, ADMIN = { type: 'admin', id: 'live-admin' }, warnings = [];
process.on('warning', w => warnings.push(w.name + ': ' + w.message));
let k = 0; const key = () => 'live3c-key-' + String(++k).padStart(8, '0') + crypto.randomBytes(3).toString('hex');
const bookingNo = () => 'BK-' + Array.from(crypto.randomBytes(8)).map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');

(async () => {
  const db = createDb({ url: process.env.DATABASE_URL, schema, ssl: process.env.DATABASE_SSL || 'auto', max: 12, logger: { error: m => console.log('  db error:', m) } });
  const R = bind(db);
  try {
    const rMain = await runMigrations(db, { schema }); ok('Stage 3B migrations 0001-0004 apply on a fresh schema', rMain.ran.length === 4, JSON.stringify(rMain));
    const r5 = await runMigrations(db, { schema, dir: DIR_3C }); ok('0005_bookings applies from the 3C track (exactly 0005 + 0006, the 3C track since M2)', r5.ran.join() === '0005_bookings.sql,0006_booking_passengers.sql', JSON.stringify(r5));
    ok('0005 is idempotent', (await runMigrations(db, { schema, dir: DIR_3C })).ran.length === 0);
    const stMain = await status(db, schema), st3c = await status(db, schema, DIR_3C);
    ok('status: Stage 3B files unchanged (checksums), 3C has nothing pending', stMain.changed.length === 0 && stMain.pending.length === 0 && st3c.pending.length === 0 && st3c.changed.length === 0, JSON.stringify([stMain, st3c]));

    const cfg = loadAccountsConfig({ DATABASE_URL: process.env.DATABASE_URL, SESSION_PEPPER: PEPPER, DB_SCHEMA: schema });
    const svc = createLedgerService({ db, repo: ledgerRepo, cfg: loadLedgerConfig({}) }), limiter = createLimiter({ redis: null, pepper: PEPPER }), mailer = createMailer({ cfg, repo: accRepo });
    const hooked = createService({ db, repo: accRepo, mailer, limiter, cfg, wallets: { provision: (c, id, ctx) => svc.provision(c, id, ctx) } });
    const em = 'live3c.' + crypto.randomBytes(4).toString('hex') + '@example.com';
    await hooked.register(res0, { ip: '10.0.0.9' }, { fullName: 'Booking Live', email: em, password: 'live-test-password-1', lang: 'en' });
    const cust = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [em])).rows[0]; await db.query("UPDATE customers SET status = 'active' WHERE id = $1", [cust.id]);
    const wallet = (await db.query('SELECT id FROM wallets WHERE customer_id = $1', [cust.id])).rows[0].id, ctx = { ipHash: 'live-ip' }, T = { customerNo: cust.customer_no };
    await svc.deposit({ actor: ADMIN, ctx, idemKey: key(), target: T, amount: 5000000, reference: null, description: 'live 3c funding' });
    const bal = async () => (await db.query('SELECT available_balance::int AS a, reserved_balance::int AS r, pending_balance::int AS p FROM wallets WHERE id = $1', [wallet])).rows[0];
    // helper: a booking whose money is really held in a wallet reservation
    const newBooking = async (amount, extra = {}) => {
      const no = bookingNo(); await svc.reserve({ actor: ADMIN, ctx, idemKey: key(), target: T, amount, reference: { type: 'booking', id: no }, description: 'live 3c hold' });
      const reservationId = (await db.query("SELECT id FROM wallet_reservations WHERE wallet_id = $1 AND reference_id = $2", [wallet, no])).rows[0].id;
      const b = await R.insert({ id: crypto.randomUUID(), bookingNo: no, customerId: cust.id, walletId: wallet, status: extra.status || 'funds_held', fareToman: amount, totalToman: amount, priceSnapshot: { live: true }, providerRequestKey: 'live-req-' + crypto.randomBytes(6).toString('hex'), reservationId, holdExpiresAt: new Date(Date.now() + 900000), actor: { type: 'system' } });
      return b;
    };

    // ---- constraints (the database refuses bad data by itself) ----
    const base = async over => { const no = bookingNo(); return db.query('INSERT INTO flight_bookings (id, booking_no, customer_id, wallet_id, status, mode, fare_toman, platform_fee_toman, total_toman, price_snapshot, provider_request_key, environment, provider, currency) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
      [crypto.randomUUID(), no, cust.id, wallet, over.status || 'created', over.mode || 'mock', over.fare == null ? 1000 : over.fare, over.fee || 0, over.total == null ? 1000 : over.total, '{}', 'live-req-' + crypto.randomBytes(6).toString('hex'), over.env || 'sandbox', over.provider || 'mock', over.cur || 'IRT']); };
    ok('constraint: a plain "created" booking is accepted', (await err(base({}))).code === 'none');
    ok('constraint: mode "provider" (real provider) is refused by the database', (await err(base({ mode: 'provider' }))).code === '23514');
    ok('constraint: provider "charter724" is refused (blocked until officially verified)', (await err(base({ provider: 'charter724' }))).code === '23514');
    ok('constraint: environment other than sandbox is refused', (await err(base({ env: 'production' }))).code === '23514');
    ok('constraint: currency other than IRT is refused', (await err(base({ cur: 'USD' }))).code === '23514');
    ok('constraint: total must equal fare + platform fee', (await err(base({ fare: 1000, fee: 100, total: 1000 }))).code === '23514');
    ok('constraint: negative amounts are refused', (await err(base({ fare: -1, total: -1 }))).code === '23514');
    ok('constraint: a "funds_held" booking without a wallet reservation is refused', (await err(base({ status: 'funds_held' }))).code === '23514');
    ok('constraint: customer / wallet rows that own bookings cannot be deleted (RESTRICT)', ['23503', '23001'].includes((await err(db.query('DELETE FROM customers WHERE id = $1', [cust.id]))).code));

    // ---- state machine in the database ----
    const b1 = await newBooking(300000), bal0 = await bal();
    ok('a held booking exists and the wallet shows the money reserved', b1.status === 'funds_held' && bal0.r >= 300000);
    ok('database refuses an illegal status jump (funds_held -> ticketed)', (await err(db.query("UPDATE flight_bookings SET status = 'ticketed' WHERE id = $1", [b1.id]))).message.includes('illegal booking status change'));
    ok('application refuses an illegal compare-and-set before touching the database', (await err(R.casStatus(b1.id, ['funds_held'], 'ticketed'))).code === 'ILLEGAL_TRANSITION');
    { const bt = await newBooking(1000); await R.casStatus(bt.id, ['funds_held'], 'submitting'); await R.casStatus(bt.id, ['submitting'], 'reserved'); await R.casStatus(bt.id, ['reserved'], 'ticketing');
      ok('"ticketed" without a capture transaction is refused by the database (constraint)', (await err(db.query("UPDATE flight_bookings SET status = 'ticketed' WHERE id = $1", [bt.id]))).code === '23514'); }

    // ---- events are append-only ----
    ok('booking_events cannot be updated, deleted or truncated', (await err(db.query("UPDATE booking_events SET kind = 'x'"))).message.includes('append-only') && (await err(db.query('DELETE FROM booking_events'))).message.includes('append-only') && (await err(db.query('TRUNCATE booking_events'))).message.includes('append-only'));

    // ---- submit with the real SQL ----
    const prov = new MockProvider(); const before = await bal();
    const s1 = await submitBooking({ repo: R, provider: prov, bookingId: b1.id });
    ok('submit: success -> reserved, provider reference stored, money untouched (still reserved, not captured)', s1.status === 'reserved' && /^MOCK-[0-9a-f]{8}-000001$/.test((await R.get(b1.id)).provider_ref) && (await R.get(b1.id)).provider_ref === (() => { const all = [...prov.bookings.values()]; return all.length === 1 ? all[0].ref : null; })() && JSON.stringify(await bal()) === JSON.stringify(before));
    const ev = await R.events(b1.id); ok('events: created -> submit_started -> provider_reserved are recorded in order', ev.map(e => e.kind).join() === 'created,submit_started,provider_reserved', ev.map(e => e.kind).join());

    // ---- timeout: unknown outcome, hold extended atomically, funds never available ----
    const b2 = await newBooking(200000), balB = await bal(), pT = new MockProvider({ defaults: { reserve: 'timeout' } });
    const s2 = await submitBooking({ repo: R, provider: pT, bookingId: b2.id }), after = await bal();
    const exp = (await db.query("SELECT (expires_at > now() + interval '29 days') AS far, status FROM wallet_reservations WHERE id = $1", [b2.reservation_id])).rows[0];
    ok('timeout: booking is provider_unknown, the hold now lasts about 30 days, the reservation is still active', s2.status === 'provider_unknown' && exp.far === true && exp.status === 'active');
    ok('timeout: wallet balances did not change at all (funds never became available)', JSON.stringify(after) === JSON.stringify(balB), JSON.stringify([balB, after]));
    const bc = await newBooking(40000); await db.query("UPDATE wallet_reservations SET expires_at = now() - interval '1 minute' WHERE id = $1", [bc.reservation_id]);   // control: an ordinary hold whose time is up
    await svc.releaseExpired({ limit: 200 });
    const stC = (await db.query('SELECT status FROM wallet_reservations WHERE id = $1', [bc.reservation_id])).rows[0].status, stU = (await db.query('SELECT status FROM wallet_reservations WHERE id = $1', [b2.reservation_id])).rows[0].status;
    ok('the generic "release expired" job releases the ordinary expired hold (control) but NOT the unknown booking\'s money', stC === 'settled' && stU === 'active', stC + '/' + stU);
    ok('timeout: the provider received exactly one reserve call', pT.calls.filter(c => c[0] === 'reserve').length === 1);

    // ---- 20 parallel submits ----
    const b3 = await newBooking(100000), pN = new MockProvider({ idempotent: false }), rs = await Promise.all(Array.from({ length: 20 }, () => submitBooking({ repo: R, provider: pN, bookingId: b3.id })));
    ok('20 parallel submits: exactly one provider call, one winner, no duplicate booking at the provider', pN.calls.filter(c => c[0] === 'reserve').length === 1 && rs.filter(x => !x.skipped).length === 1 && pN.duplicateCreates === 0);

    // ---- refunds: concurrency-safe cap ----
    const b4 = await newBooking(300000, {}); await R.casStatus(b4.id, ['funds_held'], 'submitting'); await R.casStatus(b4.id, ['submitting'], 'reserved');
    const mkRef = (i, amount) => R.recordRefund({ id: crypto.randomUUID(), bookingId: b4.id, kind: 'cancellation', passengerIds: ['p' + i], grossToman: amount, airlineFeeToman: 0, platformFeeToman: 0, refundToman: amount, idempotencyKey: 'live-refund-' + i + '-' + crypto.randomBytes(4).toString('hex'), actor: { type: 'system' } });
    const rr = await Promise.all(Array.from({ length: 10 }, (_, i) => err(mkRef(i, 100000))));
    const sum = Number((await db.query('SELECT COALESCE(sum(refund_toman), 0)::bigint AS s FROM booking_refunds WHERE booking_id = $1', [b4.id])).rows[0].s);
    ok('10 parallel refunds of 100,000 on a 300,000 booking: exactly 3 succeed, 7 are refused, total = 300,000', rr.filter(x => x.code === 'none').length === 3 && rr.filter(x => x.code === 'REFUND_EXCEEDS_CHARGE').length === 7 && sum === 300000, JSON.stringify(rr.map(x => x.code)) + ' sum=' + sum);
    const b5 = await newBooking(300000, {}); await R.casStatus(b5.id, ['funds_held'], 'submitting'); await R.casStatus(b5.id, ['submitting'], 'reserved');
    const raw = (amount, seq) => db.tx(async c => { await c.query('INSERT INTO booking_refunds (id, booking_id, sequence, kind, gross_toman, refund_toman, idempotency_key) VALUES ($1,$2,$3,$4,$5,$5,$6)', [crypto.randomUUID(), b5.id, seq, 'goodwill', amount, 'live-raw-' + crypto.randomBytes(6).toString('hex')]); }, { retries: 0 });
    const raws = await Promise.all([err(raw(200000, 1)), err(raw(200000, 2))]);
    const sum5 = Number((await db.query('SELECT COALESCE(sum(refund_toman), 0)::bigint AS s FROM booking_refunds WHERE booking_id = $1', [b5.id])).rows[0].s);
    ok('DATABASE backstop: two raw concurrent inserts of 200,000 (bypassing the application) -> exactly one commits, total never exceeds 300,000', sum5 <= 300000 && raws.filter(x => x.code === 'none').length === 1 && raws.some(x => /exceed/.test(x.message) || x.code === '40001' || x.code === '40P01'), JSON.stringify(raws) + ' sum=' + sum5);
    const idem = 'live-same-key-' + crypto.randomBytes(5).toString('hex'), b6 = await newBooking(50000, {}); await R.casStatus(b6.id, ['funds_held'], 'submitting'); await R.casStatus(b6.id, ['submitting'], 'reserved');
    const i1 = await R.recordRefund({ id: crypto.randomUUID(), bookingId: b6.id, kind: 'goodwill', passengerIds: [], grossToman: 1000, airlineFeeToman: 0, platformFeeToman: 0, refundToman: 1000, idempotencyKey: idem, actor: { type: 'system' } });
    const i2 = await R.recordRefund({ id: crypto.randomUUID(), bookingId: b6.id, kind: 'goodwill', passengerIds: [], grossToman: 1000, airlineFeeToman: 0, platformFeeToman: 0, refundToman: 1000, idempotencyKey: idem, actor: { type: 'system' } });
    ok('the same refund idempotency key returns the first refund and creates no second row', i1.repeated === false && i2.repeated === true && (await db.query('SELECT count(*)::int AS n FROM booking_refunds WHERE booking_id = $1', [b6.id])).rows[0].n === 1);
    ok('refund arithmetic is enforced by the database (refund = gross - airline fee - platform fee)', (await err(db.query('INSERT INTO booking_refunds (id, booking_id, sequence, kind, gross_toman, airline_fee_toman, refund_toman, idempotency_key) VALUES ($1,$2,99,$3,1000,100,1000,$4)', [crypto.randomUUID(), b6.id, 'goodwill', 'live-math-' + crypto.randomBytes(5).toString('hex')]))).code === '23514');

    // ---- provider inbox ----
    const ev1 = { provider: 'mock', eventKey: 'live-evt-' + crypto.randomBytes(4).toString('hex'), signatureOk: true, payloadHash: 'h' };
    const ins = await Promise.all(Array.from({ length: 20 }, () => R.insertInbox(ev1)));
    ok('provider inbox: the same event delivered 20 times in parallel is stored once', ins.filter(Boolean).length === 1);

    // ---- wallet integrity untouched ----
    const v = await svc.verifyAll({}); ok('wallet ledger integrity still passes after all booking scenarios', v && (v.ok === true || v.pass === true || (v.problems || v.issues || []).length === 0), JSON.stringify(v).slice(0, 200));

    // ---- rollback ----
    ok('rollback refuses a non-sandbox schema name', (await err(rollback(db, { schema: 'public' }))).message.startsWith('Refused'));
    const refused = await err(rollback(db, { schema })); ok('rollback refuses while unfinished bookings / active booking reservations exist', refused.message.startsWith('Refused'), refused.message);
    const walletsBefore = (await db.query('SELECT count(*)::int AS n FROM wallets')).rows[0].n, ledgerBefore = (await db.query('SELECT count(*)::int AS n FROM wallet_transactions')).rows[0].n, custBefore = (await db.query('SELECT count(*)::int AS n FROM customers')).rows[0].n;
    const forced = await rollback(db, { schema, force: true, to: 4 });   // since M2: to: 4 (= --all) removes 0006 and 0005; the default removes 0006 only ok('rollback with --force removes the 3C tables and migration row only', forced.rolledBack === true && (await db.query("SELECT to_regclass($1) AS t", [schema + '.flight_bookings'])).rows[0].t === null && (await db.query('SELECT count(*)::int AS n FROM schema_migrations WHERE version = 5')).rows[0].n === 0);
    ok('rollback left customers, wallets and the whole ledger exactly as they were', (await db.query('SELECT count(*)::int AS n FROM wallets')).rows[0].n === walletsBefore && (await db.query('SELECT count(*)::int AS n FROM wallet_transactions')).rows[0].n === ledgerBefore && (await db.query('SELECT count(*)::int AS n FROM customers')).rows[0].n === custBefore);
    ok('0005 (and 0006) can be applied again after a full rollback', (await runMigrations(db, { schema, dir: DIR_3C })).ran.join() === '0005_bookings.sql,0006_booking_passengers.sql');
    await new Promise(r => setImmediate(r));
    ok('no node-postgres deprecation / concurrent-query warning was raised', warnings.filter(w => /DeprecationWarning|already executing/i.test(w)).length === 0, warnings.join(' | '));
  } catch (e) { fails++; console.log('FAIL (crash)', e && e.stack || e); }
  finally { try { await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } catch (_) { /* ignore */ } await db.close(); }
  console.log(fails ? '\n' + fails + ' FAILED of ' + n : '\nALL ' + n + ' LIVE BOOKING CHECKS PASSED'); process.exit(fails ? 1 : 0);
})();
