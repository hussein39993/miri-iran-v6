'use strict';
// R7.0 services on REAL PostgreSQL through the HTTP API: telecom top-up/internet (wallet hold -> capture/release/refund, recovery),
// taxi assisted requests, staff booking cancellation, e-ticket PDFs (3 languages, with/without price), profit report, permissions,
// and the owner-only production guard keeping every new commercial route closed.
//   R70_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_r70_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes node --test tests/live/test_r70_services_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');
const { createLedgerService } = require('../../server/ledger/service'), { repo: ledgerRepo } = require('../../server/ledger/repo'), { loadLedgerConfig } = require('../../server/ledger/config');
const { MockTelecomProvider } = require('../../server/telecom/provider'), { ownerReleaseAccess } = require('../../server/owner-release-guard');

test('R7.0: telecom, taxi, staff cancel, ticket PDF, profit, permissions, owner-only guard', async () => {
  const url = process.env.R70_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_r70_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_r70_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-r70-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex');
  const ownerTotp = TOTP.newSecret(); let lastStep = 0;
  const code = async s => { let st = Math.floor(Date.now() / 30000); while (st <= lastStep) { await new Promise(r => setTimeout(r, 500)); st = Math.floor(Date.now() / 30000); } lastStep = st; return TOTP.hotp(TOTP.base32Decode(s), st); };
  const staffCode = s => TOTP.hotp(TOTP.base32Decode(s), Math.floor(Date.now() / 30000));
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false',
    BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox', SNAPPTRIP_TRANSPORT: 'simulator', BOOKING_PII_KEY: crypto.randomBytes(32).toString('hex'), BOOKING_WRITES_PER_MIN: '60',
    BOOKING_PLATFORM_FEE_TYPE: 'percent', BOOKING_PLATFORM_FEE_BPS: '200', TELECOM_ORDERS_MODE: 'sandbox', VPN_ORDERS_MODE: 'off',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: ownerTotp,
    FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const tel = new MockTelecomProvider();
  const db = createDb({ url, schema, max: 8 }); let server, app, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: false, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env, bookingOptions: { env }, telecomProvider: tel });
    assert.equal((await app.accounts.init()).status, 'ready'); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const raw = (p, b, h = {}) => fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...h }, body: b === undefined ? undefined : JSON.stringify(b) });
    const api = async (p, b, h = {}) => { const r = await raw(p, b, h); const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); let j = null; try { j = await r.json(); } catch (_) { /* */ } return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' }; };
    const OWN = { Cookie: (await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: await code(ownerTotp) })).cookie }; assert.ok(OWN.Cookie);
    const mkStaff = async (username, role, permissions) => { const pw = 'staff-' + crypto.randomBytes(10).toString('hex'), r = await api('/api/admin/staff/create', { username, displayName: role, role, permissions, password: pw }, OWN); assert.equal(r.status, 200, JSON.stringify(r.body));
      const l = await api('/api/auth/unified-login', { identifier: username, password: pw, otp: staffCode(r.body.mfa.secret) }); assert.equal(l.status, 200); return { Cookie: l.cookie }; };
    const EMP = await mkStaff('qa.r70.employee', 'employee', ['customers.read', 'bookings.read', 'bookings.manage', 'reports.read', 'telecom.manage', 'taxi.manage']);
    const AGT = await mkStaff('qa.r70.agent', 'agent', ['bookings.read']);
    const email = 'r70-' + crypto.randomBytes(3).toString('hex') + '@example.com', cpw = crypto.randomBytes(14).toString('hex');
    assert.equal((await api('/api/auth/register', { fullName: 'R70 QA', email, password: cpw, lang: 'ar' })).status, 200);
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
    assert.equal((await api('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] })).status, 200);
    const H = { Authorization: 'Bearer ' + (await api('/api/auth/login', { email, password: cpw })).body.token };
    const cust = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [email])).rows[0];
    const ledger = createLedgerService({ db, repo: ledgerRepo, cfg: loadLedgerConfig({}) });
    await ledger.deposit({ actor: { type: 'admin', id: 'qa' }, ctx: {}, idemKey: 'r70-fund-0001', target: { customerNo: cust.customer_no }, amount: 30000000, reference: null, description: 'qa' });
    const bal = async () => (await db.query('SELECT available_balance::bigint a, reserved_balance::bigint r FROM wallets WHERE customer_id = $1', [cust.id])).rows.map(x => ({ a: Number(x.a), r: Number(x.r) }))[0];
    let n = 0; const key = p => p + '-' + String(++n).padStart(4, '0') + crypto.randomBytes(4).toString('hex');

    // ---------------- telecom ----------------
    let cat = await api('/api/telecom/products'); assert.equal(cat.status, 200); assert.equal(cat.body.salesOpen, true); assert.equal(cat.body.products.length, 0, 'starter catalogue is inactive and unpriced');
    assert.equal((await api('/api/admin/telecom/products/save', { code: 'iq-zain-topup-10k', country: 'IQ', operator: 'zain', kind: 'topup', nameAr: 'رصيد زين', nameFa: 'شارژ زین', nameEn: 'Zain', faceValue: 10000, priceToman: 800000, active: true }, AGT)).status, 403, 'agent without telecom.manage');
    assert.equal((await api('/api/admin/telecom/products/save', { code: 'iq-zain-topup-10k', country: 'IR', operator: 'zain', kind: 'topup', nameAr: 'رصيد زين', nameFa: 'شارژ زین', nameEn: 'Zain', faceValue: 10000, priceToman: 800000, active: true }, EMP)).status, 400, 'operator/country mismatch');
    assert.equal((await api('/api/admin/telecom/products/save', { code: 'iq-zain-topup-10k', country: 'IQ', operator: 'zain', kind: 'topup', nameAr: 'رصيد زين', nameFa: 'شارژ زین', nameEn: 'Zain', faceValue: 10000, priceToman: null, active: true }, EMP)).status, 400, 'cannot activate without a price');
    const sv = await api('/api/admin/telecom/products/save', { code: 'iq-zain-topup-10k', country: 'IQ', operator: 'zain', kind: 'topup', nameAr: 'رصيد زين 10 آلاف', nameFa: 'شارژ زین ۱۰ هزار', nameEn: 'Zain 10k', faceValue: 10000, priceToman: 800000, priceIqd: 10500, active: true }, EMP);
    assert.equal(sv.status, 200, JSON.stringify(sv.body));
    await api('/api/admin/telecom/products/save', { code: 'ir-irancell-data-10gb-30d', country: 'IR', operator: 'irancell', kind: 'data', nameAr: 'إيرانسل 10 غيغا', nameFa: 'ایرانسل ۱۰ گیگ', nameEn: 'Irancell 10GB', dataMb: 10240, validityDays: 30, priceToman: 350000, active: true }, EMP);
    cat = await api('/api/telecom/products?country=IQ'); assert.deepEqual(cat.body.products.map(p => p.code), ['iq-zain-topup-10k']);
    const order = (b, k) => api('/api/telecom/orders', b, { ...H, 'Idempotency-Key': k });
    assert.equal((await order({ productCode: 'iq-zain-topup-10k', msisdn: '09121234567', expectedPriceToman: 800000 }, key('tel'))).status, 400, 'Iranian number for an Iraqi product');
    assert.equal((await order({ productCode: 'iq-zain-topup-10k', msisdn: '07801234567', expectedPriceToman: 700000 }, key('tel'))).status, 409, 'price changed');
    const k1 = key('tel'), o1 = await order({ productCode: 'iq-zain-topup-10k', msisdn: '٠٧٨٠١٢٣٤٥٦٧', expectedPriceToman: 800000 }, k1);
    assert.equal(o1.status, 201, JSON.stringify(o1.body)); assert.equal(o1.body.order.status, 'fulfilled'); assert.equal(o1.body.order.msisdnLast4, '4567', 'Arabic-Indic digits normalised');
    assert.deepEqual(await bal(), { a: 30000000 - 800000, r: 0 });
    const rep = await order({ productCode: 'iq-zain-topup-10k', msisdn: '٠٧٨٠١٢٣٤٥٦٧', expectedPriceToman: 800000 }, k1); assert.equal(rep.status, 200); assert.equal(rep.body.order.idempotentReplay, true);
    assert.equal((await order({ productCode: 'iq-zain-topup-10k', msisdn: '07809999999', expectedPriceToman: 800000 }, k1)).status, 422, 'key reused for a different order');
    assert.equal(tel.calls.filter(c => c[0] === 'fulfil').length, 1, 'supplier called once'); assert.deepEqual(await bal(), { a: 30000000 - 800000, r: 0 }, 'charged once');
    const enc = (await db.query('SELECT msisdn_enc FROM telecom_orders WHERE order_no = $1', [o1.body.order.orderNo])).rows[0].msisdn_enc; assert.ok(!enc.includes('7801234567'), 'number encrypted');
    tel.o.defaults.fulfil = 'reject'; const o2 = await order({ productCode: 'ir-irancell-data-10gb-30d', msisdn: '+989121234567', expectedPriceToman: 350000 }, key('tel'));
    assert.equal(o2.body.order.status, 'failed'); assert.deepEqual(await bal(), { a: 30000000 - 800000, r: 0 }, 'released on rejection');
    tel.o.defaults.fulfil = 'late_success'; const o3 = await order({ productCode: 'ir-irancell-data-10gb-30d', msisdn: '09121234567', expectedPriceToman: 350000 }, key('tel'));
    assert.equal(o3.body.order.status, 'fulfil_unknown'); assert.deepEqual(await bal(), { a: 30000000 - 800000 - 350000, r: 350000 }, 'held while unknown');
    tel.o.defaults.fulfil = undefined;
    const { createTelecomService } = require('../../server/telecom/service');
    const tsvc = createTelecomService({ db, ledgerRepo, ledgerCfg: loadLedgerConfig({}), provider: tel, pepper: env.SESSION_PEPPER, mode: 'sandbox' });
    assert.ok((await tsvc.recover({})).some(x => x.status === 'fulfilled')); assert.deepEqual(await bal(), { a: 30000000 - 800000 - 350000, r: 0 }, 'captured once after lookup');
    assert.equal((await api('/api/admin/telecom/orders/refund', { orderNo: o1.body.order.orderNo, reason: 'supplier confirmed not delivered' }, EMP)).status, 403, 'refund is owner-only');
    const rf = await api('/api/admin/telecom/orders/refund', { orderNo: o1.body.order.orderNo, reason: 'supplier confirmed not delivered' }, OWN); assert.equal(rf.status, 200); assert.equal(rf.body.status, 'refunded');
    assert.equal((await api('/api/admin/telecom/orders/refund', { orderNo: o1.body.order.orderNo, reason: 'again' }, OWN)).body.idempotentReplay, true, 'refund is idempotent');
    assert.deepEqual(await bal(), { a: 30000000 - 350000, r: 0 });
    const tl = await api('/api/admin/telecom/orders', undefined, EMP); assert.equal(tl.status, 200); assert.ok(!JSON.stringify(tl.body).includes('7801234567'), 'staff list shows last 4 only');

    // ---------------- taxi (assisted) ----------------
    const tq = await api('/api/taxi/quote', { city: 'tehran', pickup: { lat: 35.7, lon: 51.4, label: 'Azadi' }, dest: { lat: 35.76, lon: 51.41, label: 'Tajrish' }, passengers: 2, vehicle: 'eco' }, H);
    assert.equal(tq.status, 200, JSON.stringify(tq.body)); assert.ok(tq.body.distanceKm > 6 && tq.body.estimateToman > 0); assert.equal(tq.body.payment, 'to_driver');
    assert.equal((await api('/api/taxi/requests', { city: 'tehran', pickup: { lat: 35.7, lon: 51.4, label: 'Azadi' }, dest: { lat: 35.7, lon: 51.4, label: 'same' }, passengers: 1, vehicle: 'eco', phone: '09121234567' }, { ...H, 'Idempotency-Key': key('tx') })).status, 400, 'same place');
    assert.equal((await api('/api/taxi/requests', { city: 'tehran', pickup: { lat: 51.4, lon: 35.7, label: 'swapped' }, dest: { lat: 35.76, lon: 51.41, label: 'T' }, passengers: 1, vehicle: 'eco', phone: '09121234567' }, { ...H, 'Idempotency-Key': key('tx') })).status, 400, 'outside the region');
    assert.equal((await api('/api/taxi/requests', { city: 'tehran', pickup: { lat: 35.7, lon: 51.4, label: 'Azadi' }, dest: { lat: 35.76, lon: 51.41, label: 'Tajrish' }, passengers: 6, vehicle: 'eco', phone: '09121234567' }, { ...H, 'Idempotency-Key': key('tx') })).status, 400, '6 passengers need a van');
    const tk = key('tx'), t1 = await api('/api/taxi/requests', { city: 'tehran', pickup: { lat: 35.7, lon: 51.4, label: 'Azadi' }, dest: { lat: 35.76, lon: 51.41, label: 'Tajrish' }, passengers: 2, vehicle: 'eco', phone: '09121234567', note: 'gate 2' }, { ...H, 'Idempotency-Key': tk });
    assert.equal(t1.status, 201, JSON.stringify(t1.body)); assert.equal(t1.body.request.status, 'new');
    assert.equal((await api('/api/taxi/requests', { city: 'tehran', pickup: { lat: 35.7, lon: 51.4, label: 'Azadi' }, dest: { lat: 35.76, lon: 51.41, label: 'Tajrish' }, passengers: 2, vehicle: 'eco', phone: '09121234567' }, { ...H, 'Idempotency-Key': tk })).body.request.idempotentReplay, true);
    assert.deepEqual(await bal(), { a: 30000000 - 350000, r: 0 }, 'taxi requests never touch the wallet');
    assert.equal((await api('/api/admin/taxi/requests', undefined, AGT)).status, 403);
    const al = await api('/api/admin/taxi/requests', undefined, EMP); assert.equal(al.body.requests[0].phone, '09121234567', 'staff see the phone to arrange the ride');
    assert.equal((await api('/api/admin/taxi/requests/status', { requestNo: t1.body.request.requestNo, status: 'completed' }, EMP)).status, 409, 'new -> completed not allowed');
    assert.equal((await api('/api/admin/taxi/requests/status', { requestNo: t1.body.request.requestNo, status: 'assigned', driverNote: 'Peugeot 405, 12-345' }, EMP)).status, 200);
    const nt = await api('/api/me/notifications', undefined, H); assert.ok(nt.body.notifications.some(x => x.kind === 'taxi_request_status'));
    assert.equal((await api('/api/taxi/requests/cancel', { requestNo: t1.body.request.requestNo }, H)).body.request.status, 'cancelled');
    const enc2 = (await db.query('SELECT phone_enc FROM taxi_requests LIMIT 1')).rows[0].phone_enc; assert.ok(!enc2.includes('9121234567'));

    // ---------------- flight booking: staff cancel, ticket PDF, profit ----------------
    const day = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const s = await api('/api/bookings/search', { adult: 1, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'MHD', date: day }] }, H), o = s.body.offers[0];
    const q = await api('/api/bookings/quote', { offerId: o.offerId, passengerCount: 1 }, H);
    const bk = await api('/api/bookings', { offerId: o.offerId, expectedFareToman: q.body.fareToman, refundPolicy: q.body.refundPolicy, acceptedRefundPolicy: true,
      passengers: [{ firstName: 'Ali', lastName: 'Karimi', birthDate: '1991-01-01', documentNumber: 'K12345678', documentExpiry: '2031-01-01', profile: { gender: 'MALE', nationality: 'IR', nationalId: '0012345008', phoneNumber: '+989121234567' } }] }, { ...H, 'Idempotency-Key': key('bk') });
    const B = bk.body.booking; assert.equal(B.status, 'ticketed'); assert.equal(B.itinerary.from, 'THR'); assert.match(B.ticketNo, /^TKT/);
    for (const [lang, price] of [['ar', 1], ['fa', 0], ['en', 1]]) {
      const r = await raw('/api/bookings/' + B.bookingNo + '/ticket?lang=' + lang + '&price=' + price, undefined, H); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/pdf');
      const buf = Buffer.from(await r.arrayBuffer()); assert.equal(buf.slice(0, 5).toString(), '%PDF-'); assert.ok(buf.length > 8000, lang + ' pdf size ' + buf.length);
    }
    const ar = await raw('/api/admin/bookings/ticket?bookingNo=' + B.bookingNo + '&lang=fa&price=0', undefined, EMP); assert.equal(ar.status, 200, 'staff print'); assert.equal(Buffer.from(await ar.arrayBuffer()).slice(0, 5).toString(), '%PDF-');
    assert.equal((await raw('/api/admin/bookings/ticket?bookingNo=' + B.bookingNo, undefined, {})).status === 200, false, 'no session, no ticket');
    assert.equal((await api('/api/admin/bookings/cancel', { bookingNo: B.bookingNo, reason: 'customer called', idempotencyKey: key('adm') }, AGT)).status, 403, 'agent without bookings.manage');
    assert.equal((await api('/api/admin/bookings/cancel', { bookingNo: B.bookingNo, reason: '', idempotencyKey: key('adm') }, EMP)).status, 400, 'reason required');
    const before = await bal(), ck = key('adm'), c = await api('/api/admin/bookings/cancel', { bookingNo: B.bookingNo, reason: 'customer called the office', idempotencyKey: ck }, EMP);
    assert.equal(c.status, 200, JSON.stringify(c.body)); assert.equal(c.body.booking.status, 'cancelled');
    assert.equal((await bal()).a, before.a + c.body.booking.refund.refundToman, 'refund to the customer wallet');
    const c2 = await api('/api/admin/bookings/cancel', { bookingNo: B.bookingNo, reason: 'customer called the office', idempotencyKey: ck }, EMP); assert.equal(c2.status, 200); assert.equal((await bal()).a, before.a + c.body.booking.refund.refundToman, 'idempotent');
    assert.equal((await db.query("SELECT count(*)::int n FROM audit_logs WHERE action = 'booking_cancelled_by_staff'")).rows[0].n, 1);
    const pr = await api('/api/admin/reports/profit', undefined, EMP); assert.equal(pr.status, 200); const m0 = pr.body.months[0];
    assert.equal(m0.bookings, 1); assert.equal(m0.platform_fees_charged_toman, String(B.platformFeeToman)); assert.equal(m0.platform_fees_kept_toman, '0', 'refundable fee returned on cancellation');
    assert.equal(m0.supplier_commission_toman, '0', 'no supplier commission on a cancelled booking'); assert.equal(pr.body.telecom.orders, 1);
    assert.equal((await api('/api/admin/reports/profit', undefined, AGT)).status, 403);

    // ---------------- owner-only production guard keeps every new commercial route closed ----------------
    for (const [m, p] of [['GET', '/api/telecom/products'], ['POST', '/api/telecom/orders'], ['POST', '/api/taxi/requests'], ['POST', '/api/taxi/quote'], ['GET', '/api/bookings/BK-ABCDEFGH/ticket'], ['POST', '/api/admin/bookings/cancel'],
      ['POST', '/api/admin/telecom/products/save'], ['POST', '/api/admin/telecom/orders/refund'], ['GET', '/api/admin/taxi/requests'], ['POST', '/api/admin/taxi/requests/status']])
      assert.equal(ownerReleaseAccess(m, p), 'deny', m + ' ' + p + ' must stay closed in owner-only production');
  } finally {
    if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
