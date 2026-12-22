'use strict';
// R7.1 test bookings on REAL PostgreSQL in the PRODUCTION runtime shape (owner-only release, ACCOUNTS_MODE=test, TEST_COMMERCE=yes,
// Snapp Trip SIMULATOR with varied offers, mock top-up supplier, sandbox wallet, real-mail worker with the Resend API recorded, event e-mails):
//   flights: domestic one-way economy + international return business; quote re-check; passport validation; idempotent create; wallet
//            hold -> capture; e-ticket PDF AR/FA/EN with and without price; cancel + refund to the wallet; admin view; insufficient funds;
//   hotels:  owner adds photos/map/country; search data; 2-room request; owner confirms; booking document AR/FA/EN; customer cancels;
//   top-up:  order paid once (same key twice); taxi: quote, request, status, cancel, WhatsApp contact; VPN still WhatsApp-only;
//   gates:   anonymous 401, signed-in customer NOT on the list 403 TEST_ACCOUNTS_ONLY, VPN/deposit routes closed for everyone;
//   e-mail:  wallet credited / booking confirmed / cancelled / refund / admin alert reach LISTED addresses only; ledger consistent.
//   COMMERCE_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_commerce_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes node --test tests/live/test_test_commerce_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');
const { ownerReleaseProblems } = require('../../server/owner-release-guard'), S = require('../../server/customers/security');

test('test bookings for listed accounts: flights, hotels, top-up, taxi end to end; nobody else; e-mails to listed addresses only', async () => {
  const url = process.env.COMMERCE_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_commerce_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_tc_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-tc-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex'), totp = TOTP.newSecret();
  const listed = 'tester+' + crypto.randomBytes(3).toString('hex') + '@example.com', ownerMail = 'owner.alerts@example.com', outsider = 'old-customer-' + crypto.randomBytes(3).toString('hex') + '@example.com';
  const KEY = 're_' + crypto.randomBytes(16).toString('hex'), PEPPER = crypto.randomBytes(32).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: PEPPER, WALLET_ENV: 'sandbox', WALLET_PAYMENT_PROVIDER: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', WALLET_ADMIN_MONEY_OPS: 'true',
    OWNER_ADMIN_WRITES: 'yes', VPN_ORDERS_MODE: 'off', BOOKING_PII_KEY: crypto.randomBytes(32).toString('hex'), ACCOUNTS_MODE: 'test', ACCOUNTS_TEST_EMAILS: listed, ALLOW_LIVE_TRANSACTIONS: 'false', WALLET_SANDBOX_SELF_DEPOSIT: 'false',
    TEST_COMMERCE: 'yes', BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox', SNAPPTRIP_TRANSPORT: 'simulator', SNAPPTRIP_SIM_VARIETY: 'yes', TELECOM_ORDERS_MODE: 'sandbox',
    EVENT_MAIL: 'on', ADMIN_ALERT_EMAIL: ownerMail, MAIL_DELIVERY: 'resend', MAIL_API_KEY: KEY, MAIL_FROM: 'Miri Iran <onboarding@resend.dev>', MAIL_TEST_TO: ownerMail,
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: totp, FRONTEND_URL: 'https://miri-iran-v6.onrender.com', MAIL_LOG_LINKS: 'false' };
  // the production guard accepts this exact shape, and refuses test bookings outside the accounts test stage or with a real supplier transport
  const prodShape = { ...env, OWNER_ONLY_RELEASE: 'yes', RENDER: 'true', DATABASE_SSL: 'auto', DB_SCHEMA: 'sandbox', SESSION_PEPPER: 'a'.repeat(64), BOOKING_PII_KEY: 'b'.repeat(64), WALLET_ADMIN_SECRET: 'c'.repeat(64), WALLET_ADMIN_TOTP_SECRET: 'A'.repeat(32),
    DATABASE_URL: 'postgresql://u:p@ep-silent-surf-bf0uqfrv.c-5.us-west-2.aws.neon.tech/neondb?sslmode=verify-full' };
  assert.deepEqual(ownerReleaseProblems(prodShape), []);
  for (const [k, v] of [['ACCOUNTS_MODE', 'open'], ['SNAPPTRIP_TRANSPORT', 'https'], ['BOOKING_MODE', 'live'], ['TELECOM_ORDERS_MODE', 'live'], ['ALLOW_LIVE_TRANSACTIONS', 'true'], ['WALLET_PAYMENT_PROVIDER', 'tomancash'], ['VPN_ORDERS_MODE', 'sandbox']])
    assert.ok(ownerReleaseProblems({ ...prodShape, [k]: v }).length, 'refused: ' + k + '=' + v);
  assert.ok(ownerReleaseProblems({ ...prodShape, TEST_COMMERCE: 'no' }).length, 'bookings switched on without test commerce is refused');
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_|OWNER_|ACCOUNTS_|TEST_COMMERCE|EVENT_MAIL|ADMIN_ALERT)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const mails = [];
  const mailFetch = async (u, init) => { mails.push(JSON.parse(init.body)); return { status: 200, json: async () => ({ id: 'x' }) }; };
  const db = createDb({ url, schema }); let server, app, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), mode: 'demo', allowLiveTransactions: false, serveStatic: false, rateLimitPerMin: 100000 }, { candidate: true, ownerOnly: true, trustProxy: false, walletHandler: wallet, env, mailFetch, bookingOptions: { env } });
    assert.equal((await app.accounts.init()).status, 'ready'); assert.ok((await app.staff.init()).ready);
    const worker = app.accounts.mailDelivery, events = app.accounts.eventMail; worker.stop(); events.stop(); await worker.tick();
    const flush = async () => { await events.tick(); await worker.tick(); };
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const api = async (p, b, hd = {}) => { const r = await fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...hd }, body: b === undefined ? undefined : JSON.stringify(b) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_admin=[^;]/.test(c)); const ct = r.headers.get('content-type') || '';
      let j = null; if (ct.includes('pdf')) j = Buffer.from(await r.arrayBuffer()); else { try { j = await r.json(); } catch (_) { /* */ } } return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' }; };
    const h0 = (await api('/api/health')).body; assert.equal(h0.testBookings, true); assert.equal(h0.mail, 'real'); assert.equal(h0.payments, false);
    let n = 0; const key = t => t + '-' + String(++n).padStart(4, '0') + crypto.randomBytes(4).toString('hex');

    // ---- accounts: listed tester registers + verifies; an older customer NOT on the list has a session (created before the test stage) ----
    const pw = 'Tester-pass-' + crypto.randomBytes(6).toString('hex');
    assert.equal((await api('/api/auth/register', { fullName: 'Test Customer', email: listed, password: pw, lang: 'fa' })).status, 200);
    await worker.tick(); const vmail = mails.find(m => m.to[0] === listed); assert.ok(vmail, 'verification mail');
    assert.equal((await api('/api/auth/verify-email', { token: /#\/verify\/([A-Za-z0-9_-]{20,})/.exec(vmail.text)[1] })).status, 200);
    const li = await api('/api/auth/unified-login', { identifier: listed, password: pw }); assert.equal(li.status, 200); const C = { Authorization: 'Bearer ' + li.body.token };
    const old = (await db.query("INSERT INTO customers (customer_no, email, email_norm, password_hash, full_name, preferred_lang, status, email_verified_at) VALUES ('MI-OLD00001', $1, $1, 'x', 'Old Customer', 'ar', 'active', now()) RETURNING id", [outsider])).rows[0];
    await db.query('INSERT INTO wallets (customer_id) VALUES ($1)', [old.id]);
    const tok = S.randomToken(); await db.query("INSERT INTO customer_sessions (customer_id, token_hash, idle_expires_at, abs_expires_at) VALUES ($1, $2, now() + interval '1 hour', now() + interval '1 day')", [old.id, S.hmac(PEPPER, tok)]);
    const X = { Authorization: 'Bearer ' + tok };
    assert.equal((await api('/api/me', undefined, X)).status, 200, 'the old session itself works');

    // ---- gates ----
    for (const [p, b] of [['/api/bookings/search', { adult: 1, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'MHD', date: '2027-03-01' }] }], ['/api/hotels', undefined], ['/api/telecom/products', undefined], ['/api/taxi/requests', undefined]]) {
      assert.equal((await api(p, b)).status, 401, 'anonymous: ' + p);
      const x = await api(p, b, X); assert.equal(x.status, 403, 'unlisted: ' + p); assert.equal(x.body.error.code, 'TEST_ACCOUNTS_ONLY');
    }
    for (const p of ['/api/vpn/orders', '/api/wallet/me/deposit-intents', '/api/wallet/me/sandbox-deposit']) assert.equal((await api(p, {}, C)).status, 403, 'closed even for testers: ' + p);

    // ---- owner funds the tester (sandbox money) ----
    const L = await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: TOTP.hotp(TOTP.base32Decode(totp), Math.floor(Date.now() / 30000)) }); assert.equal(L.status, 200); const O = { Cookie: L.cookie };
    const cno = (await db.query('SELECT customer_no FROM customers WHERE email_norm = $1', [listed])).rows[0].customer_no;
    assert.equal((await api('/api/admin/wallet/deposit', { customerNo: cno, amountToman: 60000000, currency: 'IRT', reason: 'above the admin limit' }, { ...O, 'Idempotency-Key': key('dep') })).status, 422, 'admin deposit limit (50M per operation)');
    for (let i = 0; i < 2; i++) { const dep = await api('/api/admin/wallet/deposit', { customerNo: cno, amountToman: 50000000, currency: 'IRT', reason: 'test funds for R7.1 test bookings' }, { ...O, 'Idempotency-Key': key('dep') }); assert.equal(dep.status, 200, JSON.stringify(dep.body)); }
    const bal = async () => (await db.query('SELECT w.available_balance::bigint a, w.reserved_balance::bigint r FROM wallets w JOIN customers c ON c.id = w.customer_id WHERE c.email_norm = $1', [listed])).rows[0];
    assert.deepEqual(await bal(), { a: '100000000', r: '0' });

    // ---- flights ----
    const day = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
    const dom = await api('/api/bookings/search', { adult: 1, child: 1, tripType: 'ONE_WAY', cabin: 'ECONOMY', legs: [{ origin: 'THR', destination: 'MHD', date: day(20) }] }, C);
    assert.equal(dom.status, 200, JSON.stringify(dom.body)); assert.equal(dom.body.offers.length, 4);
    assert.ok(dom.body.offers.some(o => o.stops === 1) && dom.body.offers.some(o => o.stops === 0), 'direct and connecting');
    assert.ok(new Set(dom.body.offers.flatMap(o => o.carriers)).size >= 3, 'several airlines');
    const intl = await api('/api/bookings/search', { adult: 1, tripType: 'RETURN', cabin: 'BUSINESS', legs: [{ origin: 'BGW', destination: 'IKA', date: day(30) }, { origin: 'IKA', destination: 'BGW', date: day(37) }] }, C);
    assert.equal(intl.status, 200, JSON.stringify(intl.body)); assert.ok(intl.body.offers.every(o => o.cabin === 'BUSINESS' && o.legs === 2), 'business, return');
    assert.ok(Math.min(...intl.body.offers.map(o => o.totalFareToman)) > Math.max(...dom.body.offers.map(o => o.totalFareToman)) / 2 * 2, 'international business costs more');
    const o1 = dom.body.offers.find(o => o.stops === 0);
    const q1 = await api('/api/bookings/quote', { offerId: o1.offerId, passengerCount: 2 }, C); assert.equal(q1.status, 200, 'price re-checked before paying');
    const pax2 = [{ firstName: 'Sara', lastName: 'Ahmadi', birthDate: '1988-05-04', documentNumber: 'A12345678', documentExpiry: '2032-01-01', profile: { gender: 'FEMALE', nationality: 'IR', nationalId: '0012345008', phoneNumber: '+989121234567' } },
      { firstName: 'Reza', lastName: 'Ahmadi', birthDate: '2018-09-10', documentNumber: 'A12345679', documentExpiry: '2032-01-01', profile: { gender: 'MALE', nationality: 'IR', nationalId: '0012345016' } }];
    const bkKey = key('bk'), book = (offer, passengers, k) => api('/api/bookings', { offerId: offer.offerId, expectedFareToman: offer.totalFareToman, refundPolicy: 'platform_fee_refundable', acceptedRefundPolicy: true, passengers }, { ...C, 'Idempotency-Key': k });
    const bad = await book(o1, [{ ...pax2[0], documentExpiry: '2020-01-01' }, pax2[1]], key('bk')); assert.ok([400, 422].includes(bad.status), 'expired document refused'); assert.ok(JSON.stringify(bad.body).includes('documentExpiry'));
    const b1 = await book(o1, pax2, bkKey); assert.ok([200, 201].includes(b1.status), JSON.stringify(b1.body)); const B1 = b1.body.booking;
    assert.equal(B1.status, 'ticketed'); const paid = B1.totalToman;
    const rep = await book(o1, pax2, bkKey); assert.equal(rep.body.booking.bookingNo, B1.bookingNo, 'same key = same booking (no double booking)');
    assert.deepEqual(await bal(), { a: String(100000000 - paid), r: '0' }, 'charged exactly once');
    for (const l of ['ar', 'fa', 'en']) for (const price of ['1', '0']) { const t = await api('/api/bookings/' + B1.bookingNo + '/ticket?lang=' + l + '&price=' + price, undefined, C); assert.equal(t.status, 200); assert.equal(t.body.slice(0, 4).toString(), '%PDF'); }
    assert.equal((await api('/api/bookings/' + B1.bookingNo + '/ticket?lang=ar', undefined, X)).status, 403, 'another customer cannot fetch the ticket');
    const ad = await api('/api/admin/bookings', undefined, O); assert.ok(ad.body.bookings.some(b => b.booking_no === B1.bookingNo || b.bookingNo === B1.bookingNo), 'owner sees the booking');
    const ib = intl.body.offers[0], big = await api('/api/bookings', { offerId: ib.offerId, expectedFareToman: ib.totalFareToman, refundPolicy: 'platform_fee_refundable', acceptedRefundPolicy: true,
      passengers: [{ ...pax2[0], profile: { ...pax2[0].profile, documentIssueDate: '2022-01-01' } }] }, { ...C, 'Idempotency-Key': key('bk') });
    const afterIntl = await bal();
    if (big.status >= 400) assert.equal(big.body.error.code, 'INSUFFICIENT_FUNDS'); else assert.equal(big.body.booking.status, 'ticketed');
    assert.ok(Number(afterIntl.a) >= 0, 'never negative');
    const cx = await api('/api/bookings/' + B1.bookingNo + '/cancel', { passengerIds: B1.passengers.map(p => p.id) }, { ...C, 'Idempotency-Key': key('cx') });
    assert.equal(cx.status, 200, JSON.stringify(cx.body)); assert.equal(cx.body.booking.status, 'cancelled'); const refund = cx.body.booking.refund.refundToman; assert.ok(refund > 0 && refund < paid, 'refund per rules (fees kept)');
    assert.equal(Number((await bal()).a), Number(afterIntl.a) + refund, 'refund credited to the wallet');

    // ---- hotels ----
    assert.equal((await api('/api/admin/hotels/save', { slug: 'mashhad-test-hotel', city: 'mashhad', stars: 4, nameAr: 'فندق الاختبار', nameFa: 'هتل آزمایشی', nameEn: 'Test Hotel', address: 'Imam Reza St.', active: true,
      latitude: 36.2880, longitude: 59.6158, imageUrls: ['https://example.com/a.jpg', 'https://example.com/b.jpg'], descriptionAr: 'قريب من الحرم', descriptionFa: 'نزدیک حرم', descriptionEn: 'Near the shrine' }, O)).status, 200);
    assert.equal((await api('/api/admin/hotels/save', { slug: 'bad-hotel', city: 'mashhad', stars: 3, nameAr: 'فندق', nameFa: 'هتل', nameEn: 'Hotel', active: false, imageUrls: ['javascript:alert(1)'] }, O)).status, 400, 'only https images');
    assert.equal((await api('/api/admin/hotels/room', { hotelSlug: 'mashhad-test-hotel', code: 'double', nameAr: 'غرفة مزدوجة', nameFa: 'اتاق دوتخته', nameEn: 'Double room', capacity: 2, priceIqd: 90000, priceToman: 5000000, active: true }, O)).status, 200);
    const cat = await api('/api/hotels', undefined, C); const H = cat.body.hotels.find(h => h.slug === 'mashhad-test-hotel');
    assert.equal(H.country, 'IR'); assert.deepEqual(H.location, { lat: 36.288, lng: 59.6158 }); assert.equal(H.images.length, 2); assert.equal(H.description.fa, 'نزدیک حرم');
    const ci = day(40), co = day(43), hr = await api('/api/hotels/requests', { hotelSlug: 'mashhad-test-hotel', roomCode: 'double', checkIn: ci, checkOut: co, guests: 4, rooms: 2 }, { ...C, 'Idempotency-Key': key('hr') });
    assert.equal(hr.status, 200, JSON.stringify(hr.body)); assert.equal(hr.body.rooms, 2); assert.equal(hr.body.quotedToman, 5000000 * 3 * 2, 'price x nights x rooms');
    assert.equal((await api('/api/hotels/requests', { hotelSlug: 'mashhad-test-hotel', roomCode: 'double', checkIn: ci, checkOut: co, guests: 5, rooms: 2 }, { ...C, 'Idempotency-Key': key('hr') })).status, 400, 'capacity x rooms');
    const HR = hr.body.requestNo;
    assert.equal((await api('/api/hotels/requests/' + HR + '/voucher?lang=ar', undefined, C)).status, 409, 'no document before confirmation');
    assert.equal((await api('/api/admin/hotels/requests/status', { requestNo: HR, status: 'confirmed_offline' }, O)).status, 200);
    for (const l of ['ar', 'fa', 'en']) { const v = await api('/api/hotels/requests/' + HR + '/voucher?lang=' + l, undefined, C); assert.equal(v.status, 200); assert.equal(v.body.slice(0, 4).toString(), '%PDF'); }
    assert.equal((await api('/api/admin/hotels/voucher?requestNo=' + HR + '&lang=en', undefined, O)).body.slice(0, 4).toString(), '%PDF');
    assert.equal((await api('/api/hotels/requests/cancel', { requestNo: HR }, X)).status, 403, 'unlisted customer stopped at the gate');
    assert.equal((await api('/api/hotels/requests/cancel', { requestNo: HR }, C)).body.status, 'cancelled');
    const balH = await bal();

    // ---- top-up (mock supplier) ----
    assert.equal((await api('/api/admin/telecom/products/save', { code: 'iq-zain-topup-10k', country: 'IQ', operator: 'zain', kind: 'topup', nameAr: 'رصيد زين', nameFa: 'شارژ زین', nameEn: 'Zain 10k', faceValue: 10000, priceToman: 800000, active: true }, O)).status, 200);
    const tk = key('tel'), t1 = await api('/api/telecom/orders', { productCode: 'iq-zain-topup-10k', msisdn: '07801234567', expectedPriceToman: 800000 }, { ...C, 'Idempotency-Key': tk });
    assert.equal(t1.status, 201, JSON.stringify(t1.body)); assert.equal(t1.body.order.status, 'fulfilled');
    assert.equal((await api('/api/telecom/orders', { productCode: 'iq-zain-topup-10k', msisdn: '07801234567', expectedPriceToman: 800000 }, { ...C, 'Idempotency-Key': tk })).body.order.idempotentReplay, true);
    assert.equal(Number((await bal()).a), Number(balH.a) - 800000, 'top-up charged once, hotels never charged');

    // ---- taxi (assisted, no money) ----
    assert.equal((await api('/api/admin/vpn/settings', { whatsapp: '+9647701234567' }, O)).status, 200);
    assert.equal((await api('/api/contact')).body.whatsapp, '+9647701234567', 'direct contact number is public');
    const tx1 = await api('/api/taxi/requests', { city: 'tehran', pickup: { lat: 35.7, lon: 51.4, label: 'Azadi' }, dest: { lat: 35.76, lon: 51.41, label: 'Tajrish' }, passengers: 2, vehicle: 'eco', phone: '09121234567' }, { ...C, 'Idempotency-Key': key('tx') });
    assert.equal(tx1.status, 201, JSON.stringify(tx1.body));
    assert.equal((await api('/api/admin/taxi/requests/status', { requestNo: tx1.body.request.requestNo, status: 'assigned' }, O)).status, 200);
    assert.equal((await api('/api/taxi/requests', undefined, C)).body.requests[0].status, 'assigned', 'customer follows the status');
    assert.equal((await api('/api/taxi/requests/cancel', { requestNo: tx1.body.request.requestNo }, C)).status, 200);
    assert.equal(Number((await bal()).a), Number(balH.a) - 800000, 'taxi never touches the wallet');

    // ---- e-mails: right messages, right language, listed addresses only ----
    await flush(); await flush();
    const to = a => mails.filter(m => m.to[0] === a);
    const subj = to(listed).map(m => m.subject).join(' | ');
    for (const s of ['کیف پول شما شارژ شد', 'تأیید رزرو پرواز ' + B1.bookingNo, 'لغو رزرو ' + B1.bookingNo, 'مبلغ به کیف پول شما برگشت']) assert.ok(subj.includes(s), 'Persian mail: ' + s + ' (have: ' + subj + ')');
    assert.ok(to(ownerMail).some(m => m.subject.includes('New hotel request')) && to(ownerMail).some(m => m.subject.includes('New taxi request')), 'admin alerts');
    assert.ok(mails.every(m => [listed, ownerMail].includes(m.to[0])), 'nothing sent to an unlisted address');
    const before = mails.length; await flush(); assert.equal(mails.length, before, 'each event mailed once');
    assert.ok(!JSON.stringify(mails).includes('A12345678'), 'no passport numbers in e-mails');

    // ---- ledger consistency ----
    const L2 = (await db.query(`SELECT w.available_balance::bigint a, w.reserved_balance::bigint r, (SELECT coalesce(sum(delta_available),0) FROM wallet_transactions t WHERE t.wallet_id = w.id)::bigint s
      FROM wallets w JOIN customers c ON c.id = w.customer_id WHERE c.email_norm = $1`, [listed])).rows[0];
    assert.equal(L2.a, L2.s, 'balance equals the sum of its ledger entries'); assert.equal(L2.r, '0', 'no money left on hold');
    assert.equal((await db.query("SELECT count(*)::int n FROM wallet_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE w.customer_id = $1", [old.id])).rows[0].n, 0, 'the unlisted customer was never charged');
  } finally {
    if (app && app.accounts.mailDelivery) app.accounts.mailDelivery.stop(); if (app && app.accounts.eventMail) app.accounts.eventMail.stop();
    if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
