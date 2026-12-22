'use strict';
// R7.1 security tests on REAL PostgreSQL + Chrome in the PRODUCTION runtime shape (owner-only release, accounts test stage, test bookings):
//   headers + cookie flags, CSRF (header, Origin, Sec-Fetch-Site), RBAC (agent vs owner-only tools), IDOR between two customers
//   (tickets, hotel documents, cancellations, orders), SQL injection probes, stored XSS rendered as text, rate limiting, body limits,
//   secrets never in responses or logs, passport numbers encrypted at rest and absent from logs.
//   SECURITY_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_security_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=... node --test tests/live/test_security_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');

test('security: CSRF, RBAC, IDOR, injection, XSS, rate limits, secrets and PII', async () => {
  const url = process.env.SECURITY_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_security_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_sc_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-sc-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex'), totp = TOTP.newSecret();
  const A = 'alice+' + crypto.randomBytes(3).toString('hex') + '@example.com', B = 'bob+' + crypto.randomBytes(3).toString('hex') + '@example.com';
  const SECRETS = { SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), BOOKING_PII_KEY: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), MAIL_API_KEY: 're_' + crypto.randomBytes(16).toString('hex'), WALLET_ADMIN_TOTP_SECRET: totp };
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, WALLET_ENV: 'sandbox', WALLET_PAYMENT_PROVIDER: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', WALLET_ADMIN_MONEY_OPS: 'true', OWNER_ADMIN_WRITES: 'yes', VPN_ORDERS_MODE: 'off',
    ACCOUNTS_MODE: 'test', ACCOUNTS_TEST_EMAILS: A + ',' + B, ALLOW_LIVE_TRANSACTIONS: 'false', WALLET_SANDBOX_SELF_DEPOSIT: 'false', TEST_COMMERCE: 'yes', BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox',
    SNAPPTRIP_TRANSPORT: 'simulator', SNAPPTRIP_SIM_VARIETY: 'yes', TELECOM_ORDERS_MODE: 'sandbox', MAIL_DELIVERY: 'resend', MAIL_FROM: 'Miri Iran <onboarding@resend.dev>',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), FRONTEND_URL: 'https://miri-iran-v6.onrender.com', MAIL_LOG_LINKS: 'false', ...SECRETS };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_|OWNER_|ACCOUNTS_|TEST_COMMERCE|EVENT_MAIL|ADMIN_ALERT)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const logs = []; const logger = { info: (m, x) => logs.push(m + ' ' + JSON.stringify(x || {})), warn: (m, x) => logs.push(m + ' ' + JSON.stringify(x || {})), error: (m, x) => logs.push(m + ' ' + JSON.stringify(x || {})), log: (...a) => logs.push(JSON.stringify(a)) };
  const mails = [], mailFetch = async (u, init) => { mails.push(JSON.parse(init.body)); return { status: 200, json: async () => ({}) }; };
  const db = createDb({ url, schema }); let server, app, browser, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger });
    app = createApp({ ...loadConfig(env, null), mode: 'demo', allowLiveTransactions: false, serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, ownerOnly: true, trustProxy: false, walletHandler: wallet, env, mailFetch, logger, bookingOptions: { env } });
    await app.accounts.init(); await app.staff.init(); const worker = app.accounts.mailDelivery; worker.stop(); await worker.tick();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, host = '127.0.0.1:' + server.address().port;
    const raw = (p, o = {}) => fetch(base + p, o);
    const api = async (p, b, hd = {}) => { const r = await raw(p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...hd }, body: b === undefined ? undefined : typeof b === 'string' ? b : JSON.stringify(b) });
      const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [], ck = sc.find(c => /^mi_(admin|staff)=[^;]/.test(c)); const ct = r.headers.get('content-type') || '';
      let j = null; if (ct.includes('pdf')) j = Buffer.from(await r.arrayBuffer()); else { const t = await r.text(); try { j = JSON.parse(t); } catch (_) { j = t; } }
      return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '', setCookie: ck || '', headers: r.headers }; };
    let n = 0; const key = t => t + '-' + String(++n).padStart(4, '0') + crypto.randomBytes(4).toString('hex');

    // ---- 1. headers + cookies ----
    for (const p of ['/', '/admin', '/api/health']) { const r = await raw(p); assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
      assert.ok(/frame-ancestors 'none'/.test(r.headers.get('content-security-policy') || '') || r.headers.get('x-frame-options') === 'DENY', 'no framing: ' + p); }
    const L = await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: TOTP.hotp(TOTP.base32Decode(totp), Math.floor(Date.now() / 30000)) }); assert.equal(L.status, 200); const O = { Cookie: L.cookie };
    assert.match(L.setCookie, /HttpOnly/i); assert.match(L.setCookie, /SameSite=Strict/i); assert.match(L.setCookie, /Path=\//);

    // ---- 2. CSRF on owner writes ----
    const w = { whatsapp: '+9647701234567' };
    assert.equal((await api('/api/admin/vpn/settings', w, { Cookie: L.cookie, 'X-Miri-Admin': '' })).status, 403, 'no admin header');
    assert.equal((await api('/api/admin/vpn/settings', w, { ...O, Origin: 'https://evil.example' })).status, 403, 'foreign Origin');
    assert.equal((await api('/api/admin/vpn/settings', w, { ...O, 'Sec-Fetch-Site': 'cross-site' })).status, 403, 'cross-site fetch');
    assert.equal((await api('/api/admin/vpn/settings', w, { ...O, Origin: 'http://' + host })).status, 200, 'same origin works');

    // ---- 3. customers A and B ----
    const reg = async (email) => { const pw = 'Pass-' + crypto.randomBytes(8).toString('hex'); const rg = await api("/api/auth/register", { fullName: "User " + email.slice(0, 3), email, password: pw, lang: "en" }); assert.equal(rg.status, 200, JSON.stringify(rg.body));
      const up = await db.query('UPDATE customers SET email_verified_at = now(), status = \'active\' WHERE lower(email) = $1', [email]); assert.equal(up.rowCount, 1, 'rows ' + JSON.stringify((await db.query('SELECT email, email_norm FROM customers')).rows)); const l = await api('/api/auth/unified-login', { identifier: email, password: pw }); assert.equal(l.status, 200, JSON.stringify(l.body)); return { Authorization: 'Bearer ' + l.body.token }; };
    const CA = await reg(A), CB = await reg(B);
    const cno = async e => (await db.query('SELECT customer_no FROM customers WHERE lower(email) = $1', [e])).rows[0].customer_no;
    for (const e of [A, B]) assert.equal((await api('/api/admin/wallet/deposit', { customerNo: await cno(e), amountToman: 30000000, currency: 'IRT', reason: 'security test funds' }, { ...O, 'Idempotency-Key': key('d') })).status, 200);

    // ---- 4. A books a flight, a hotel, a top-up and a taxi ----
    const day = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
    const s = await api('/api/bookings/search', { adult: 1, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'MHD', date: day(25) }] }, CA); const o = s.body.offers[0];
    const pax = [{ firstName: 'Alice', lastName: 'Test', birthDate: '1990-01-01', documentNumber: 'P98765432', documentExpiry: '2033-01-01', profile: { gender: 'FEMALE', nationality: 'IR', nationalId: '0012345008', phoneNumber: '+989121234567' } }];
    const bk = (await api('/api/bookings', { offerId: o.offerId, expectedFareToman: o.totalFareToman, refundPolicy: 'platform_fee_refundable', acceptedRefundPolicy: true, passengers: pax }, { ...CA, 'Idempotency-Key': key('b') })).body.booking;
    assert.equal(bk.status, 'ticketed');
    await api('/api/admin/hotels/save', { slug: 'sec-hotel', city: 'mashhad', stars: 3, nameAr: '<img src=x onerror=alert(1)>فندق', nameFa: 'هتل <script>alert(2)</script>', nameEn: '"><svg onload=alert(3)>', active: true }, O);
    await api('/api/admin/hotels/room', { hotelSlug: 'sec-hotel', code: 'single', nameAr: 'غرفة', nameFa: 'اتاق', nameEn: 'Room', capacity: 1, priceIqd: 50000, priceToman: 3000000, active: true }, O);
    const hr = (await api('/api/hotels/requests', { hotelSlug: 'sec-hotel', roomCode: 'single', checkIn: day(10), checkOut: day(12), guests: 1 }, { ...CA, 'Idempotency-Key': key('h') })).body;
    await api('/api/admin/hotels/requests/status', { requestNo: hr.requestNo, status: 'confirmed_offline' }, O);
    await api('/api/admin/telecom/products/save', { code: 'iq-zain-topup-10k', country: 'IQ', operator: 'zain', kind: 'topup', nameAr: 'رصيد زين', nameFa: 'شارژ زین', nameEn: 'Zain', faceValue: 10000, priceToman: 800000, active: true }, O);
    assert.equal((await api('/api/telecom/orders', { productCode: 'iq-zain-topup-10k', msisdn: '07801234567', expectedPriceToman: 800000 }, { ...CA, 'Idempotency-Key': key('t') })).status, 201);
    const tx = (await api('/api/taxi/requests', { city: 'tehran', pickup: { lat: 35.7, lon: 51.4, label: 'Azadi' }, dest: { lat: 35.76, lon: 51.41, label: 'Tajrish' }, passengers: 1, vehicle: 'eco', phone: '09121234567' }, { ...CA, 'Idempotency-Key': key('x') })).body.request;

    // ---- 5. IDOR: B cannot see or change anything of A ----
    assert.ok([403, 404].includes((await api('/api/bookings/' + bk.bookingNo + '/ticket?lang=en', undefined, CB)).status), 'ticket');
    assert.ok([403, 404].includes((await api('/api/bookings/' + bk.bookingNo, undefined, CB)).status), 'booking detail');
    assert.ok([403, 404, 409, 422].includes((await api('/api/bookings/' + bk.bookingNo + '/cancel', { passengerIds: bk.passengers.map(p => p.id) }, { ...CB, 'Idempotency-Key': key('c') })).status), 'cancel');
    assert.equal((await api('/api/hotels/requests/' + hr.requestNo + '/voucher?lang=en', undefined, CB)).status, 404, 'hotel document');
    assert.equal((await api('/api/hotels/requests/cancel', { requestNo: hr.requestNo }, CB)).status, 404, 'hotel cancel');
    assert.ok([403, 404].includes((await api('/api/taxi/requests/cancel', { requestNo: tx.requestNo }, CB)).status), 'taxi cancel');
    for (const p of ['/api/bookings', '/api/hotels/requests', '/api/telecom/orders', '/api/taxi/requests', '/api/wallet/me/transactions']) {
      const r = await api(p, undefined, CB); assert.equal(r.status, 200, p); const t = JSON.stringify(r.body);
      for (const x of [bk.bookingNo, hr.requestNo, tx.requestNo, '4567', 'P98765432']) assert.ok(!t.includes(x), p + ' leaks ' + x);
    }
    assert.equal((await db.query('SELECT status FROM flight_bookings WHERE booking_no = $1', [bk.bookingNo])).rows[0].status, 'ticketed', 'A booking untouched');

    // ---- 6. RBAC: an agent with every agent permission still cannot reach owner tools or money ----
    const ag = await api('/api/admin/staff/create', { username: 'sec.agent', displayName: 'Agent', role: 'agent', permissions: ['bookings.read', 'customers.read', 'telecom.manage', 'taxi.manage'], password: 'agent-' + crypto.randomBytes(10).toString('hex') }, O);
    const agPass = 'agent-pass-' + crypto.randomBytes(8).toString('hex'), rc = await api('/api/admin/staff/reset-credentials', { id: ag.body.staff.id, password: agPass }, O);
    const AG = await api('/api/auth/unified-login', { identifier: 'sec.agent', password: agPass, otp: TOTP.hotp(TOTP.base32Decode(rc.body.mfa.secret), Math.floor(Date.now() / 30000)) }); assert.equal(AG.status, 200); const G = { Cookie: AG.cookie };
    for (const [p, b] of [['/api/admin/wallet/deposit', { customerNo: await cno(B), amountToman: 1000, currency: 'IRT', reason: 'nope nope' }], ['/api/admin/vpn/settings', { whatsapp: '+9647700000000' }], ['/api/admin/vpn/plans/save', { nameAr: 'xx', nameFa: 'yy', nameEn: 'zz', dataGb: 1, months: 1, priceIqd: 1, priceToman: 1 }],
      ['/api/admin/settings/commission', { type: 'none', refundable: true }], ['/api/admin/staff/create', { username: 'x.y.z', displayName: 'X', role: 'admin', permissions: [], password: 'p'.repeat(20) }], ['/api/admin/customers/status', { customerId: crypto.randomUUID(), status: 'suspended', reason: 'x' }],
      ['/api/admin/telecom/orders/refund', { orderNo: 'TEL-AAAAAAAA', reason: 'x' }], ['/api/admin/mail/test', { to: A }]])
      assert.ok([401, 403].includes((await api(p, b, { ...G, 'Idempotency-Key': key('g') })).status), 'agent blocked: ' + p);
    assert.equal((await api('/api/admin/customers', undefined, G)).status, 200, 'granted read works');
    for (const p of ['/api/admin/customers', '/api/admin/bookings', '/api/admin/audit']) assert.equal((await api(p, undefined, CA)).status, 401, 'customer token is not an admin session: ' + p);

    // ---- 7. injection probes ----
    for (const id of ["' OR '1'='1", "admin'--", 'x" OR 1=1;--', "owner'; DROP TABLE customers;--"]) assert.equal((await api('/api/auth/unified-login', { identifier: id, password: "' OR '1'='1" })).status, 401, 'login: ' + id);
    assert.ok([400, 422].includes((await api('/api/bookings/search', { adult: 1, tripType: 'ONE_WAY', legs: [{ origin: "THR' OR 1=1--", destination: 'MHD', date: day(5) }] }, CA)).status), 'search input validated');
    assert.equal((await api('/api/vpn/inquiries', { planId: "1' OR '1'='1", lang: 'ar' })).status, 400);
    const q = await api("/api/admin/customers?q=" + encodeURIComponent("' OR 1=1 --"), undefined, O); assert.equal(q.status, 200); assert.ok(Array.isArray(q.body.customers) ? q.body.customers.length === 0 : true, 'search treats input as text');
    assert.equal((await api('/api/admin/hotels/requests?status=' + encodeURIComponent("new' OR '1'='1"), undefined, O)).status, 200);
    assert.equal((await db.query("SELECT count(*)::int n FROM customers")).rows[0].n, 2, 'tables intact');

    // ---- 8. stored XSS renders as text in the real customer page ----
    const { chromium } = require('playwright'); browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
    const page = await browser.newPage(), dialogs = []; page.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
    await page.goto(base + '/#/'); await page.evaluate(t => localStorage.setItem('mi_token', t), CA.Authorization.slice(7)).catch(() => {});
    await page.addInitScript(t => { try { sessionStorage.setItem('mi_customer_token', t); } catch (_) { /* */ } }, CA.Authorization.slice(7));
    await page.goto(base + '/#/s/hotel'); await page.waitForTimeout(2500);
    assert.deepEqual(dialogs, [], 'no script ran'); assert.equal(await page.locator('[data-hotels] img[src="x"], [data-hotels] svg[onload], [data-hotels] script').count(), 0, 'markup stayed text');
    const ap = await browser.newContext(); await ap.addCookies([{ name: 'mi_admin', value: L.cookie.split('=')[1], url: base }]); const apg = await ap.newPage(); apg.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
    await apg.goto(base + '/admin'); await apg.waitForTimeout(3000); assert.deepEqual(dialogs, [], 'admin panel renders the names as text');

    // ---- 9. abuse limits ----
    assert.equal((await api('/api/vpn/plans/../../admin/vpn/plans')).status === 200, false, 'no path traversal into admin');
    assert.equal((await api('/api/auth/register', '{"a":"' + 'x'.repeat(12000) + '"}')).status, 413, 'body size limit');
    assert.equal((await api('/api/auth/register', '{not json')).status, 400);
    let limited = false; for (let i = 0; i < 14 && !limited; i++) limited = (await api('/api/auth/unified-login', { identifier: A, password: 'wrong-' + i })).status === 429;
    assert.ok(limited, 'repeated wrong passwords are rate-limited');
    let inq = false; const plan = (await api('/api/admin/vpn/plans/save', { nameAr: 'باقة', nameFa: 'بسته', nameEn: 'Plan', dataGb: 5, months: 1, priceIqd: 1000, priceToman: 60000, active: true }, O)).body.plan;
    for (let i = 0; i < 25 && !inq; i++) inq = (await api('/api/vpn/inquiries', { planId: plan.id, lang: 'ar' })).status === 429;
    assert.ok(inq, 'WhatsApp order presses are rate-limited');

    // ---- 10. secrets and personal data ----
    const surfaces = [await api('/api/health'), await api('/api/config'), await api('/api/contact'), await api('/api/vpn/plans'), await api('/api/admin/mail/status', undefined, O), await api('/api/admin/providers', undefined, O), await api('/api/admin/system', undefined, O)];
    const all = JSON.stringify(surfaces.map(r => r.body)) + logs.join('\n');
    for (const [k, v] of Object.entries(SECRETS)) assert.ok(!all.includes(v), 'secret leaked: ' + k);
    assert.ok(!all.includes(url.split('@')[0].split(':').pop()) || url.includes('postgres:postgres'), 'database password not exposed');
    assert.ok(!logs.join('\n').includes('P98765432'), 'passport number not in logs');
    const enc = (await db.query('SELECT document_enc, document_last3 FROM booking_passengers')).rows[0]; assert.match(enc.document_enc, /^v1:/); assert.ok(!enc.document_enc.includes('98765432') && enc.document_last3.length <= 3, 'passport encrypted at rest');
    assert.ok(!JSON.stringify(mails).includes('P98765432'), 'no passport in e-mails');
  } finally {
    if (browser) await browser.close(); if (app && app.accounts.mailDelivery) app.accounts.mailDelivery.stop();
    if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
