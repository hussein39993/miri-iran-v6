'use strict';
// R6.4 D5: operator resolution of stuck bookings through the admin API on REAL PostgreSQL. Evidence required, permissions by money impact,
// money moved exactly once (same idempotency keys as the automatic path), state machine respected, audit written.
//   OPS_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_ops_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes node --test tests/live/test_booking_operator_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');
const { createLedgerService } = require('../../server/ledger/service'), { repo: ledgerRepo } = require('../../server/ledger/repo'), { loadLedgerConfig } = require('../../server/ledger/config');
const { store } = require('../../server/booking/store'), { loadBookingConfig } = require('../../server/booking/config'), { createBookingService } = require('../../server/booking/service'), { MockProvider } = require('../../server/booking/mock-provider');

test('operator resolves stuck bookings with evidence; money moves once; owner-only for money', async () => {
  const url = process.env.OPS_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_ops_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_op_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-op-' + crypto.randomBytes(3).toString('hex'), ownerPass = crypto.randomBytes(18).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', BOOKINGS_ENABLED: 'false',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|PG)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema, max: 8 }); let server, app, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env });
    assert.equal((await app.accounts.init()).status, 'ready'); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const req = async (route, body, extra = {}) => { const r = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); return { status: r.status, body: await r.json(), cookie: ck ? ck.split(';')[0] : '' }; };
    // a funded customer and stuck bookings created by the real booking service
    const lcfg = loadLedgerConfig({}), ledger = createLedgerService({ db, repo: ledgerRepo, cfg: lcfg });
    const email = 'op-' + crypto.randomBytes(3).toString('hex') + '@example.com';
    assert.equal((await req('/api/auth/register', { fullName: 'Op QA', email, password: crypto.randomBytes(16).toString('hex'), lang: 'en' })).status, 200);
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
    assert.equal((await req('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] })).status, 200);
    const cust = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [email])).rows[0], cid = cust.id;
    await ledger.deposit({ actor: { type: 'admin', id: 'qa' }, ctx: {}, idemKey: 'fund-op-0001', target: { customerNo: cust.customer_no }, amount: 50000000, reference: null, description: 'qa' });
    const PII = crypto.randomBytes(32).toString('hex'), k = () => 'op-key-' + crypto.randomBytes(6).toString('hex');
    const svc = (opts, extra = {}) => createBookingService({ db, store, ledgerRepo, ledgerCfg: lcfg, provider: new MockProvider(opts), cfg: loadBookingConfig({ BOOKINGS_ENABLED: 'true', BOOKING_PII_KEY: PII, ...extra }), providerTimeoutMs: 300, logger: { error() {} } });
    const body = () => ({ offerId: 'MOCK-BGW-IKA-1', expectedFareToman: 4200000, refundPolicy: 'platform_fee_refundable', acceptedRefundPolicy: true, passengers: [{ firstName: 'Ali', lastName: 'Op', birthDate: '1990-05-01', documentNumber: 'A7654321', documentExpiry: '2031-01-01' }] });
    const mk = async (opts, extra) => (await svc(opts, extra).createAndProcess({ customerId: cid, idemKey: k(), body: body(), ctx: {} })).bookingNo;
    const assisted = await mk({ assisted: true }, { BOOKING_MODE: 'assisted' }), unknown = await mk({ defaults: { reserve: 'timeout' } }), tUnknown = await mk({ defaults: { ticket: 'late_success' } }), failMe = await mk({ defaults: { reserve: 'timeout' } });
    const st = async no => (await db.query('SELECT status FROM flight_bookings WHERE booking_no = $1', [no])).rows[0].status;
    assert.deepEqual([await st(assisted), await st(unknown), await st(tUnknown), await st(failMe)], ['awaiting_operator', 'provider_unknown', 'ticket_unknown', 'provider_unknown']);
    const bal = async () => (await db.query('SELECT available_balance::bigint a, reserved_balance::bigint r FROM wallets WHERE customer_id = $1', [cid])).rows.map(x => ({ a: Number(x.a), r: Number(x.r) }))[0];
    assert.deepEqual(await bal(), { a: 50000000 - 4 * 4200000, r: 4 * 4200000 }, 'four holds');

    // staff: employee with bookings.manage
    const OWNER = { Cookie: (await req('/api/auth/unified-login', { identifier: owner, password: ownerPass })).cookie };
    const empPw = 'booking-desk-' + crypto.randomBytes(8).toString('hex');
    const cr = await req('/api/admin/staff/create', { username: 'book.desk', displayName: 'Booking Desk', role: 'employee', permissions: ['bookings.read', 'bookings.manage'], password: empPw }, OWNER); assert.equal(cr.status, 200);
    const EMP = { Cookie: (await req('/api/auth/unified-login', { identifier: 'book.desk', password: empPw, otp: TOTP.hotp(TOTP.base32Decode(cr.body.mfa.secret), Math.floor(Date.now() / 30000)) })).cookie };
    const det = await req('/api/admin/bookings/detail?no=' + assisted, undefined, EMP); assert.equal(det.status, 200); assert.equal(det.body.booking.status, 'awaiting_operator');
    assert.ok(!JSON.stringify(det.body).includes('A7654321') && !JSON.stringify(det.body).includes('document_enc'), 'no passenger documents');
    assert.deepEqual(det.body.resolvable.map(r => r.outcome).sort(), ['failed', 'reserved']);

    // validation and permissions
    const R = (h, b) => req('/api/admin/bookings/resolve', b, h);
    assert.equal((await R(EMP, { bookingNo: assisted, outcome: 'reserved', providerRef: 'PNR-123' })).body.error.code, 'VALIDATION', 'evidence required');
    assert.equal((await R(EMP, { bookingNo: assisted, outcome: 'reserved', evidence: 'Provider phone call, agent Sara, 10:30' })).body.error.code, 'VALIDATION', 'provider reference required');
    assert.equal((await R(EMP, { bookingNo: assisted, outcome: 'reserved', providerRef: 'PNR-123', evidence: 'ok' })).body.error.code, 'VALIDATION', 'evidence too short');
    assert.equal((await R(EMP, { bookingNo: unknown, outcome: 'ticketed', ticketNo: 'TK-1', evidence: 'Ticket seen in provider panel' })).status, 403, 'capture is owner-only');
    assert.equal((await R(EMP, { bookingNo: failMe, outcome: 'failed', evidence: 'Provider confirmed no booking exists' })).status, 403, 'release is owner-only');
    assert.equal((await R({}, { bookingNo: assisted, outcome: 'reserved', providerRef: 'PNR-123', evidence: 'xxxxxxxxxxxx' })).status, 401);

    // employee: assisted -> reserved (no money), twice = replay
    const r1 = await R(EMP, { bookingNo: assisted, outcome: 'reserved', providerRef: 'PNR-ASSIST-1', evidence: 'Booked by phone with the provider, ref given' }); assert.equal(r1.status, 200); assert.equal(r1.body.status, 'reserved');
    assert.equal((await R(EMP, { bookingNo: assisted, outcome: 'reserved', providerRef: 'PNR-ASSIST-1', evidence: 'Booked by phone with the provider, ref given' })).body.idempotentReplay, true);
    assert.deepEqual(await bal(), { a: 50000000 - 4 * 4200000, r: 4 * 4200000 }, 'reserved moves no money');
    assert.equal((await R(EMP, { bookingNo: assisted, outcome: 'failed', evidence: 'should not be allowed from reserved' })).status, 403, 'still owner-only');
    assert.equal((await R(OWNER, { bookingNo: assisted, outcome: 'failed', evidence: 'not allowed from reserved state' })).status, 409, 'state machine: reserved cannot be resolved by operator');

    // owner: ticket_unknown -> ticketed (capture once), provider_unknown -> failed (release once); in parallel twice
    const t2 = await Promise.all([1, 2].map(() => R(OWNER, { bookingNo: tUnknown, outcome: 'ticketed', ticketNo: 'TKT-998877', evidence: 'Ticket number confirmed in provider panel' })));
    assert.ok(t2.every(r => r.status === 200), JSON.stringify(t2.map(r => r.status))); assert.equal(t2.filter(r => r.body.idempotentReplay === false).length, 1);
    const f2 = await Promise.all([1, 2].map(() => R(OWNER, { bookingNo: failMe, outcome: 'failed', evidence: 'Provider support: no booking under our request key' })));
    assert.ok(f2.every(r => r.status === 200)); assert.equal(f2.filter(r => r.body.idempotentReplay === false).length, 1);
    assert.deepEqual(await bal(), { a: 50000000 - 3 * 4200000, r: 2 * 4200000 }, 'one capture (stays spent) + one release (back) - exactly once each');
    assert.equal((await db.query("SELECT count(*)::int n FROM wallet_transactions WHERE kind = 'capture'")).rows[0].n, 1);
    assert.equal((await db.query("SELECT count(*)::int n FROM wallet_transactions WHERE kind = 'release'")).rows[0].n, 1);
    assert.equal((await ledger.verifyAll({})).ok, true);
    const ev = (await db.query("SELECT count(*)::int n FROM booking_events WHERE kind = 'operator_resolved'")).rows[0].n; assert.equal(ev, 3);
    assert.equal((await db.query("SELECT count(*)::int n FROM customer_notifications WHERE customer_id = $1 AND kind = 'booking_resolved'", [cid])).rows[0].n, 3, 'one notification per resolution');
    const au = (await db.query("SELECT meta FROM audit_logs WHERE action = 'booking_operator_resolved' ORDER BY id")).rows; assert.equal(au.length, 3); assert.ok(au.every(a => a.meta.evidence && a.meta.by));
    // the same through the admin panel (Chrome): owner resolves the remaining provider_unknown booking to 'reserved'
    if (process.env.CHROME_PATH) {
      const { chromium } = require('playwright'); const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
      try {
        const ctx = await browser.newContext({ viewport: { width: 1200, height: 1300 } }); await ctx.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
        const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.on('dialog', d => d.accept());
        await pg.goto(base + '/#/profile'); await pg.locator('#ac-email').waitFor({ timeout: 12000 }); await pg.locator('#ac-email').fill(owner); await pg.locator('#ac-pw').fill(ownerPass);
        await pg.locator('form:has(#ac-pw) button[type=submit]').click(); await pg.waitForURL(base + '/admin', { timeout: 12000 });
        await pg.locator('[data-booking="' + unknown + '"]').click();
        const card = pg.locator('section:has(h2:text-is("حجوزات الطيران (تجريبي)"))');
        await card.locator('select').selectOption('reserved'); await card.locator('input[placeholder^="مرجع المزوّد"]').fill('PNR-UI-777');
        await card.locator('input[placeholder^="الدليل"]').fill('Confirmed with provider support by phone at 11:05'); await card.getByRole('button', { name: 'حسم الحالة', exact: true }).click();
        await card.getByText('تم الحسم: reserved', { exact: true }).waitFor({ timeout: 12000 });
        assert.equal(await st(unknown), 'reserved'); assert.deepEqual(errs, []);
      } finally { await browser.close(); }
    }
  } finally {
    if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
