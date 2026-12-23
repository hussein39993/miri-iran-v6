'use strict';
// R7.2 browser test (Chrome) on REAL PostgreSQL. Only SYNTHETIC passports (tests/fixtures/passports/generate.py writes them to a temp
// folder; nothing is committed) and the local Snapp Trip SIMULATOR. Covers: passenger counter rules, modify search, country picker
// (3 languages, codes, flags), passport scan per passenger (image upload, PDF, MRZ text, fake camera), review + confirm, no copy
// between passengers, add / remove passenger with server reprice, seats running out, saved travellers, flight-change recipient,
// price details from the server, booking, tickets (6 options, per passenger, preview, QR check, e-mail refusal), hotel rooms with
// children, privacy (no image or MRZ leaves the page, nothing in browser storage) and phone / tablet / desktop layouts.
//   R72_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_r72_qa PASSPORT_FIXTURES=/tmp/passports [PASSPORT_PHOTOS=/tmp/photos] CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=... node --test tests/live/test_r72_browser_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path'), fs = require('node:fs');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');
const MRZ = require('../../r532-preview/public/js/mrz.js'), { verifyToken } = require('../../server/booking/handler');
const FX = process.env.PASSPORT_FIXTURES || '';

test('R7.2 browser: passport scan, passengers, reprice, saved travellers, tickets, hotel rooms, privacy', { skip: !process.env.CHROME_PATH || !FX || !fs.existsSync(path.join(FX, 'manifest.json')) }, async () => {
  const url = process.env.R72_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_r72_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_r72b_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-r72b-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex'), ownerTotp = TOTP.newSecret();
  let lastStep = 0; const code = async s => { let st = Math.floor(Date.now() / 30000); while (st <= lastStep) { await new Promise(r => setTimeout(r, 500)); st = Math.floor(Date.now() / 30000); } lastStep = st; return TOTP.hotp(TOTP.base32Decode(s), st); };
  const piiKey = crypto.randomBytes(32).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', WALLET_ADMIN_MONEY_OPS: 'true',
    BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox', SNAPPTRIP_TRANSPORT: 'simulator', SNAPPTRIP_SIM_VARIETY: 'yes', BOOKING_PII_KEY: piiKey, BOOKING_WRITES_PER_MIN: '120', BOOKING_READS_PER_MIN: '600',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: ownerTotp, FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, browser, camBrowser, own = false;
  const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env, bookingOptions: { env } });
    assert.equal((await app.accounts.init()).status, 'ready'); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const api = async (p, b, h = {}) => { const r = await fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...h }, body: b === undefined ? undefined : JSON.stringify(b) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); let j = null; try { j = await r.json(); } catch (_) { /* */ } return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' }; };
    const OWN = { Cookie: (await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: await code(ownerTotp) })).cookie };
    await api('/api/admin/hotels/save', { slug: 'karbala-family', city: 'karbala', stars: 4, nameAr: 'فندق العائلة', nameFa: 'هتل خانواده', nameEn: 'Family Hotel', address: 'karbala', active: true }, OWN);
    await api('/api/admin/hotels/room', { hotelSlug: 'karbala-family', code: 'double', nameAr: 'مزدوجة', nameFa: 'دو تخته', nameEn: 'Double', capacity: 2, priceIqd: 90000, priceToman: 5500000, active: true }, OWN);
    await api('/api/admin/hotels/room', { hotelSlug: 'karbala-family', code: 'family', nameAr: 'عائلية', nameFa: 'خانوادگی', nameEn: 'Family', capacity: 4, priceIqd: 150000, priceToman: 9000000, active: true }, OWN);
    const email = 'r72b-' + crypto.randomBytes(3).toString('hex') + '@example.com', cpw = crypto.randomBytes(14).toString('hex');
    await api('/api/auth/register', { fullName: 'زبون تجريبي', email, password: cpw, lang: 'ar' });
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
    await api('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] });
    const cust = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [email])).rows[0];
    for (const k of ['r72b-dep-0001', 'r72b-dep-0002']) assert.equal((await api('/api/admin/wallet/deposit', { customerNo: cust.customer_no, amountToman: 50000000, currency: 'IRT', reason: 'test funds' }, { ...OWN, 'Idempotency-Key': k })).status, 200);

    const { chromium } = require('playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const errors = [], shots = process.env.SCREENSHOT_DIR, snap = async (p, n, view) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: path.join(shots, n + '.png'), fullPage: !view }); } };
    // privacy watch: every request body leaving the page is kept in memory and checked; nothing may go to another host
    const sent = [], foreign = [];
    const watch = c => { c.route('**/*', r => { const u = r.request().url(); if (!u.startsWith(base)) { foreign.push(u); return r.abort(); } return r.continue(); });
      c.on('request', r => { const b = r.postDataBuffer(); sent.push({ url: r.url(), method: r.method(), size: b ? b.length : 0, body: b ? b.toString('latin1') : '', type: r.headers()['content-type'] || '' }); }); };
    const overflow = p => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const login = async (p, lang) => { await p.goto(base + '/#/profile'); await p.locator('#lang').waitFor({ timeout: 15000 }); await p.locator('#lang').selectOption(lang);
      await p.locator('#ac-email').fill(email); await p.locator('#ac-pw').fill(cpw); await p.locator('form:has(#ac-pw) button[type=submit]').click(); await p.locator('[data-notifications]').waitFor({ timeout: 15000 }); };
    const pickCountry = async (scope, label, query, a2) => { const i = scope.getByLabel(label, { exact: true }); await i.click(); await i.fill(query); await scope.locator('[role=option][data-a2="' + a2 + '"]').first().click(); };
    const pickerValue = (scope, name) => scope.locator('[data-country-picker="' + name + '"]').first().getAttribute('data-value');

    // ================= phone, Arabic: search -> scan -> add/remove -> pay =================
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, acceptDownloads: true }); watch(phone);
    const pg = await phone.newPage(); pg.on('pageerror', e => errors.push('phone: ' + e.message)); pg.on('dialog', d => d.accept());
    await login(pg, 'ar');
    await pg.goto(base + '/#/s/flight'); await pg.locator('[data-flight-search]').waitFor({ timeout: 15000 });
    // passenger counter: 1 adult minimum, one infant per adult, 9 at most
    await pg.locator('[data-pax-summary]').click();
    assert.equal(await pg.locator('[data-pax-minus="adult"]').isDisabled(), true, 'at least one adult');
    await pg.locator('[data-pax-plus="infant"]').click(); assert.match(await pg.locator('[data-pax-count="infant"]').textContent(), /^[1١]$/);
    assert.equal(await pg.locator('[data-pax-plus="infant"]').isDisabled(), true, 'one infant per adult');
    await pg.locator('[data-pax-minus="infant"]').click();
    for (let k = 0; k < 8; k++) await pg.locator('[data-pax-plus="adult"]').click();
    assert.equal(await pg.locator('[data-pax-plus="child"]').isDisabled(), true, 'nine passengers at most');
    for (let k = 0; k < 8; k++) await pg.locator('[data-pax-minus="adult"]').click();
    await snap(pg, 'r72-phone-ar-pax-counter'); await pg.locator('[data-pax-summary]').click();
    await pg.locator('[data-flight-booking]').getByLabel('من', { exact: true }).selectOption('THR'); await pg.locator('[data-flight-booking]').getByLabel('إلى', { exact: true }).selectOption('NJF');
    await pg.locator('[data-flight-search]').click(); await pg.locator('[data-flight-results] [data-offer]').first().waitFor({ timeout: 20000 });
    // modify search keeps the criteria
    await pg.locator('[data-modify]').click(); const mod = pg.locator('[data-modify-search]');
    assert.equal(await mod.getByLabel('إلى', { exact: true }).inputValue(), 'NJF', 'modify search starts from the previous criteria');
    await snap(pg, 'r72-phone-ar-modify-search'); await mod.locator('[data-flight-search]').click(); await pg.locator('[data-search-summary]').waitFor();
    await pg.locator('[data-filter-airline]').selectOption('IA'); assert.equal(await pg.locator('[data-flight-results] [data-offer]').count(), 1);
    await pg.locator('[data-flight-results] [data-pick]').first().click(); await pg.locator('[data-quote]').waitFor({ timeout: 20000 });
    assert.equal(await pg.locator('[data-price-type]').count(), 1); await pg.locator('[data-price-total]').waitFor(); await pg.locator('[data-price-iqd="none"]').waitFor();
    assert.equal(await pg.locator('[data-passenger="0"] [data-remove-pax]').isHidden(), true, 'the only passenger cannot be removed');
    // ---- passenger 1: upload a synthetic Iraqi passport photo, review, confirm ----
    const P0 = pg.locator('[data-passenger="0"]'), t0 = Date.now();
    await P0.locator('[data-scan-open]').click(); const dlg = pg.locator('[data-passport-scanner="0"]'); await dlg.locator('[data-scan-privacy]').waitFor();
    await dlg.locator('[data-scan-file]').setInputFiles(path.join(FX, 'iq-standard.jpg')); await dlg.locator('[data-scan-preview]').waitFor({ timeout: 20000 });
    await dlg.locator('[data-scan-read]').click(); await dlg.locator('[data-scan-review]').waitFor({ timeout: 90000 });
    const readMs = Date.now() - t0; assert.equal(await dlg.locator('[data-scan-checks]').getAttribute('data-scan-checks'), '5');
    assert.equal(await dlg.locator('[data-scan-field="documentNumber"] input:not([type=checkbox])').inputValue(), 'A12345678');
    await snap(pg, 'r72-phone-ar-scan-review', true);
    // R7.2.1 nothing is applied while an uncertain field is unchecked or the confirmation is not ticked
    await dlg.locator('[data-scan-confirm]').check();
    // the button stays pressable while not ready (aria-disabled): a press explains what is missing, like a person's tap
    for (const a of await dlg.locator('[data-scan-ack]').all()) { await dlg.locator('[data-scan-apply]').click({ force: true }); await dlg.locator('[data-scan-status].err').waitFor(); assert.equal(await dlg.count(), 1, 'still open while fields are unchecked'); await a.check(); }
    await dlg.locator('[data-scan-confirm]').uncheck(); await dlg.locator('[data-scan-apply]').click({ force: true }); await dlg.locator('.err').filter({ hasText: 'علامة التأكيد' }).waitFor();
    for (const k of ['lastName', 'firstName', 'documentNumber']) assert.equal(await dlg.locator('[data-scan-field="' + k + '"] input:not([type=checkbox])').getAttribute('spellcheck'), 'false', 'no spell check on ' + k);
    assert.equal(await dlg.locator('[data-scan-field="lastName"] input:not([type=checkbox])').getAttribute('dir'), 'ltr');
    const cols = await dlg.locator('.scan-fields').evaluate(e => getComputedStyle(e).gridTemplateColumns.split(' ').length); assert.equal(cols, 1, 'one column on the phone');
    await dlg.locator('[data-scan-confirm]').check(); await dlg.locator('[data-scan-apply]').click(); await dlg.waitFor({ state: 'detached' });
    assert.equal(await P0.getByLabel('الاسم الأول (كما في الجواز)', { exact: true }).inputValue(), 'MOHAMMED ALI');
    assert.equal(await P0.getByLabel('اسم العائلة', { exact: true }).inputValue(), 'AL HASHIMI'); assert.equal(await P0.getByLabel('رقم الجواز', { exact: true }).inputValue(), 'A12345678');
    assert.equal(await P0.getByLabel('تاريخ الميلاد', { exact: true }).inputValue(), '1985-03-14'); assert.equal(await P0.getByLabel('انتهاء الجواز', { exact: true }).inputValue(), '2031-07-01');
    assert.equal(await pickerValue(P0, 'nationality'), 'IQ'); assert.equal(await pickerValue(P0, 'documentCountry'), 'IQ');
    await P0.getByLabel('رقم الهاتف للتواصل', { exact: true }).fill('+9647801234567');
    assert.equal(await pg.locator('canvas, video').count(), 0, 'the passport image is gone from the page after applying');
    // ---- add a child: same flight priced again; the new price must be confirmed ----
    await pg.locator('[data-add-type]').selectOption('CHILD'); await pg.locator('[data-add-pax]').click();
    await pg.locator('[data-passenger="1"][data-pax-type="CHILD"]').waitFor({ timeout: 30000 }); await pg.locator('[data-confirm-price]').waitFor();
    assert.equal(await pg.locator('[data-price-type]').count(), 2); assert.equal(await P0.getByLabel('رقم الجواز', { exact: true }).inputValue(), 'A12345678', 'passenger 1 data kept');
    // ---- passenger 2 (child): a desktop MRZ reader / pasted text; nothing from passenger 1 crosses over ----
    const P1 = pg.locator('[data-passenger="1"]'), [c1, c2] = MRZ.buildTD3({ issuer: 'IRN', surname: 'HOSSEINI', given: 'ALI', number: 'K11223344', nationality: 'IRN', birth: '2018-09-10', sex: 'M', expiry: '2028-05-05' });
    await P1.locator('[data-scan-open]').click(); const dlg1 = pg.locator('[data-passport-scanner="1"]');
    await dlg1.locator('[data-scan-text]').click(); await dlg1.locator('[data-scan-mrz]').fill(c1 + '\n' + c2); await dlg1.locator('[data-scan-mrz-read]').click();
    await dlg1.locator('[data-scan-review]').waitFor({ timeout: 30000 }); for (const a of await dlg1.locator('[data-scan-ack]').all()) await a.check(); await dlg1.locator('[data-scan-confirm]').check(); await dlg1.locator('[data-scan-apply]').click(); await dlg1.waitFor({ state: 'detached' });
    assert.equal(await P1.getByLabel('رقم الجواز', { exact: true }).inputValue(), 'K11223344'); assert.equal(await pickerValue(P1, 'nationality'), 'IR');
    assert.equal(await P1.getByLabel('الرقم الوطني الإيراني (10 أرقام)', { exact: true }).isVisible(), true, 'Iranian passengers also give the national ID');
    await P1.getByLabel('الرقم الوطني الإيراني (10 أرقام)', { exact: true }).fill('0012345008');
    assert.equal(await P0.getByLabel('رقم الجواز', { exact: true }).inputValue(), 'A12345678', 'passenger 1 unchanged by passenger 2 scan');
    // ---- add an adult (3 seats used), then one more: the flight has only 3 seats -> refused, nothing lost ----
    await pg.locator('[data-add-type]').selectOption('ADULT'); await pg.locator('[data-add-pax]').click(); await pg.locator('[data-passenger="2"]').waitFor({ timeout: 30000 });
    const P2 = pg.locator('[data-passenger="2"]');
    await P2.getByLabel('الاسم الأول (كما في الجواز)', { exact: true }).fill('AYSE NUR'); await P2.getByLabel('اسم العائلة', { exact: true }).fill('YILMAZ'); await P2.getByLabel('تاريخ الميلاد', { exact: true }).fill('1978-06-30');
    await P2.getByLabel('الجنس', { exact: true }).selectOption('FEMALE'); await pickCountry(P2, 'الجنسية', 'iraq', 'IQ');
    assert.equal(await pickerValue(P2, 'documentCountry'), 'IQ', 'issuing country suggested from the nationality');
    await pickCountry(P2, 'بلد إصدار الجواز', 'ترك', 'TR'); assert.equal(await pickerValue(P2, 'nationality'), 'IQ', 'nationality and issuing country are independent');
    await P2.getByLabel('رقم الجواز', { exact: true }).fill('U12345678'); await P2.getByLabel('انتهاء الجواز', { exact: true }).fill('2033-09-15');
    await pg.locator('[data-add-type]').selectOption('ADULT'); await pg.locator('[data-add-pax]').click();
    try { await pg.locator('[data-reprice-status]').filter({ hasText: 'لا توجد مقاعد كافية' }).waitFor({ timeout: 30000 }); } catch (e) {   // diagnostics only
      const d = await pg.evaluate(() => ({ status: (document.querySelector('[data-reprice-status]') || {}).textContent, pax: document.querySelectorAll('[data-passenger]').length,
        errs: Array.from(document.querySelectorAll('[data-quote] .err, [data-quote] [role=alert]')).map(x => x.textContent).filter(Boolean).slice(0, 6), add: (document.querySelector('[data-add-pax]') || {}).disabled,
        types: Array.from(document.querySelectorAll('[data-passenger]')).map(x => x.getAttribute('data-pax-type')), quote: ((document.querySelector('[data-quote]') || {}).innerText || '').slice(0, 400), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, now: new Date().toString() }));
      console.log('# R7.2 seats step DIAG ' + JSON.stringify(d)); throw e; }
    assert.ok(await pg.locator('[data-alternatives] [data-offer]').count() >= 1, 'alternatives offered'); assert.equal(await pg.locator('[data-passenger]').count(), 3, 'passenger list unchanged');
    assert.equal(await P2.getByLabel('رقم الجواز', { exact: true }).inputValue(), 'U12345678'); await snap(pg, 'r72-phone-ar-no-seats');
    await pg.locator('[data-reprice-undo]').click();
    // ---- add an infant (lap: no seat) then remove it again ----
    await pg.locator('[data-add-type]').selectOption('INFANT'); await pg.locator('[data-add-pax]').click(); await pg.locator('[data-passenger="3"][data-pax-type="INFANT"]').waitFor({ timeout: 30000 });
    await pg.locator('[data-passenger="3"] [data-remove-pax]').click(); await pg.locator('[data-passenger="3"]').waitFor({ state: 'detached', timeout: 30000 });
    assert.equal(await pg.locator('[data-passenger]').count(), 3); assert.equal(await P1.getByLabel('رقم الجواز', { exact: true }).inputValue(), 'K11223344', 'remaining data kept after removing');
    assert.equal((await db.query('SELECT count(*)::int n FROM flight_bookings')).rows[0].n, 0, 'adding/removing created no booking');
    assert.equal((await db.query("SELECT count(*)::int n FROM wallet_transactions WHERE kind NOT IN ('deposit')")).rows[0].n, 0, 'and moved no money');
    // ---- save passenger 1, notify someone else, confirm the new price, pay ----
    await P0.locator('[data-save-pax]').check();
    await pg.locator('[data-notify-other]').check(); await pg.getByLabel('اسم الشخص', { exact: true }).fill('Sara Hassan'); await pg.getByLabel('بريده الإلكتروني', { exact: true }).fill('sara.r72@example.com');
    await pg.locator('[data-accept]').check();
    if (await pg.locator('[data-confirm-price]').isVisible()) { await pg.locator('[data-pay]').click(); await pg.locator('[role=alert]').filter({ hasText: 'أكّد السعر' }).first().waitFor(); await pg.locator('[data-confirm-price]').check(); }
    const quoted = await pg.locator('[data-price-total] td').last().textContent(); await snap(pg, 'r72-phone-ar-quote-3pax');
    assert.ok(await overflow(pg) <= 1, 'no horizontal overflow (quote, phone)');
    await pg.locator('[data-pay]').click(); await pg.locator('[data-booking-result]').waitFor({ timeout: 60000 }); await pg.locator('[data-saved-result]').waitFor();
    const bk = (await db.query('SELECT id, booking_no, status, total_toman::bigint t, fare_toman::bigint f, price_snapshot FROM flight_bookings WHERE customer_id = $1', [cust.id])).rows[0];
    assert.equal(bk.status, 'ticketed'); const bps = (await db.query('SELECT fare_toman::bigint f, document_enc FROM booking_passengers WHERE booking_id = $1 ORDER BY position', [bk.id])).rows;
    assert.equal(bps.length, 3); assert.equal(bps.reduce((a, x) => a + Number(x.f), 0), Number(bk.f), 'passenger shares add up to the fare'); assert.ok(Number(bps[1].f) < Number(bps[0].f), 'child fare below adult fare');
    assert.ok(!JSON.stringify(bk.price_snapshot).includes('sara.r72@example.com'), 'the person to notify is stored encrypted'); assert.equal(bk.price_snapshot.notify.to, 'other');
    assert.deepEqual(bk.price_snapshot.breakdown.byType.map(x => x.type), ['ADULT', 'CHILD']);
    assert.ok(quoted.replace(/\D/g, '').length > 0);
    const sp = (await db.query('SELECT data_enc FROM saved_passengers WHERE customer_id = $1', [cust.id])).rows; assert.equal(sp.length, 1);
    assert.ok(!/HASHIMI|A12345678/.test(sp[0].data_enc), 'saved traveller is encrypted');
    // ---- tickets: 6 options, one passenger, preview, QR check, e-mail refusal in this test setup ----
    const tok = await pg.evaluate(() => Api.token.get()), T = { Authorization: 'Bearer ' + tok };
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const text = async buf => { const d = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise; let s = ''; for (let i = 1; i <= d.numPages; i++) s += (await (await d.getPage(i)).getTextContent()).items.map(x => x.str).join(' '); const m = JSON.stringify((await d.getMetadata()).info), n = d.numPages; await d.destroy(); return { s, m, n }; };
    const total = Number(bk.t).toLocaleString('en-US');
    for (const l of ['ar', 'fa', 'en']) for (const wp of [1, 0]) {
      const r = await fetch(base + '/api/bookings/' + bk.booking_no + '/ticket?lang=' + l + '&price=' + wp, { headers: T }); assert.equal(r.status, 200); const buf = Buffer.from(await r.arrayBuffer()), x = await text(buf);
      assert.equal(x.n, 3, 'one page per passenger'); assert.ok(x.s.includes('DEMO — NOT VALID FOR TRAVEL')); assert.equal(x.s.includes(total), !!wp, l + ' price ' + wp); assert.ok(!x.m.includes(total));
      if (shots) fs.writeFileSync(path.join(shots, 'r72-ticket-' + l + (wp ? '-price' : '-noprice') + '.pdf'), buf);
    }
    const one = await fetch(base + '/api/bookings/' + bk.booking_no + '/ticket?lang=en&price=0&pax=1', { headers: T }), oneT = await text(Buffer.from(await one.arrayBuffer()));
    assert.equal(oneT.n, 1); assert.ok(oneT.s.includes('HOSSEINI ALI') && !oneT.s.includes('AL HASHIMI'));
    assert.equal((await fetch(base + '/api/bookings/' + bk.booking_no + '/ticket?lang=en&pax=7', { headers: T })).status, 422);
    const v = await (await fetch(base + '/api/tickets/verify?b=' + bk.booking_no + '&p=1&t=' + verifyToken(piiKey, bk.booking_no, 1), { headers: { Accept: 'application/json' } })).json();
    assert.equal(v.valid, true, JSON.stringify(v)); assert.equal(v.status, 'ticketed'); assert.equal(v.demo, true); assert.ok(!/HOSSEINI|K11223344/.test(JSON.stringify(v)), 'QR check shows no passenger data');
    assert.equal((await (await fetch(base + '/api/tickets/verify?b=' + bk.booking_no + '&p=1&t=' + 'A'.repeat(22), { headers: { Accept: 'application/json' } })).json()).valid, false);
    assert.equal((await fetch(base + '/api/bookings/' + bk.booking_no + '/ticket/email', { method: 'POST', headers: { ...T, 'Content-Type': 'application/json' }, body: '{"lang":"ar"}' })).status, 503, 'e-mail is off in this test');
    const box = pg.locator('[data-ticket-pdf="' + bk.booking_no + '"]'); await box.waitFor({ timeout: 15000 });
    await box.locator('[data-tk-pax]').selectOption('0'); await box.locator('[data-tk-price]').selectOption('0'); await box.locator('[data-tk-preview]').click(); await box.locator('[data-tk-frame]').waitFor({ state: 'visible' });
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 20000 }), box.locator('[data-tk-download]').click()]); assert.match(dl.suggestedFilename(), /^miri-ticket-BK-[A-Z2-9]{8}-ar-noprice-p1\.pdf$/);
    const audits = (await db.query("SELECT action, meta FROM audit_logs WHERE entity_id = $1 AND action = 'ticket_downloaded'", [bk.booking_no])).rows; assert.ok(audits.length >= 8, 'downloads are audited');
    assert.ok(!JSON.stringify(audits).includes('HOSSEINI'), 'audit has no personal data');
    await snap(pg, 'r72-phone-ar-booked-ticket');
    // ---- isolation: another customer sees nothing of this customer's travellers or tickets ----
    { const e2 = 'r72b-other-' + crypto.randomBytes(3).toString('hex') + '@example.com', p2 = crypto.randomBytes(14).toString('hex');
      await api('/api/auth/register', { fullName: 'زبون آخر', email: e2, password: p2, lang: 'en' }); await db.query("UPDATE customers SET email_verified_at = now(), status = 'active' WHERE lower(email) = $1", [e2]);
      const B = { Authorization: 'Bearer ' + (await api('/api/auth/unified-login', { identifier: e2, password: p2 })).body.token };
      const aId = (await db.query('SELECT id::text FROM saved_passengers WHERE customer_id = $1', [cust.id])).rows[0].id;
      assert.deepEqual((await api('/api/bookings/saved-passengers', undefined, B)).body.passengers, []);
      assert.equal((await api('/api/bookings/saved-passengers/' + aId, { passenger: { firstName: 'X', lastName: 'Y', birthDate: '1990-01-01', gender: 'MALE', nationality: 'IQ' } }, B)).status, 404);
      assert.equal((await api('/api/bookings/saved-passengers/' + aId + '/delete', {}, B)).status, 404);
      assert.equal((await fetch(base + '/api/bookings/' + bk.booking_no + '/ticket?lang=en', { headers: B })).status, 404, 'no ticket of another customer');
      assert.equal((await api('/api/bookings/saved-passengers', { passenger: { firstName: 'X', lastName: 'Y', birthDate: '1990-01-01', gender: 'MALE', nationality: 'IQ' } }, B)).status, 422, 'no save without consent');
      assert.equal((await db.query('SELECT count(*)::int n FROM saved_passengers')).rows[0].n, 1, 'still only the first customer\'s traveller'); }
    // ---- second booking: choose the saved traveller (checked again against the trip), then delete it ----
    await pg.goto(base + '/#/home'); await pg.goto(base + '/#/s/flight'); await pg.locator('[data-flight-search]').waitFor({ timeout: 15000 });
    await pg.locator('[data-flight-booking]').getByLabel('إلى', { exact: true }).selectOption('NJF'); await pg.locator('[data-flight-search]').click(); await pg.locator('[data-flight-results] [data-pick]').first().waitFor({ timeout: 20000 });
    await pg.locator('[data-flight-results] [data-pick]').first().click(); await pg.locator('[data-quote]').waitFor({ timeout: 20000 });
    const S0 = pg.locator('[data-passenger="0"]'); const sid = await S0.locator('[data-saved-select] option').nth(1).getAttribute('value');
    await S0.locator('[data-saved-select]').selectOption(sid); assert.equal(await S0.getByLabel('رقم الجواز', { exact: true }).inputValue(), 'A12345678'); assert.equal(await pickerValue(S0, 'nationality'), 'IQ');
    await pg.locator('[data-saved-delete="' + sid + '"]').click(); await pg.locator('[data-saved-passenger]').waitFor({ state: 'detached', timeout: 15000 });
    assert.equal((await db.query('SELECT count(*)::int n FROM saved_passengers')).rows[0].n, 0); assert.equal((await db.query('SELECT count(*)::int n FROM booking_passengers')).rows[0].n, 3, 'booking history kept');

    // ================= desktop, English: country picker, scanner failures, PDF, tablet layout =================
    const desk = await browser.newContext({ viewport: { width: 1366, height: 1000 }, acceptDownloads: true }); watch(desk);
    const dp = await desk.newPage(); dp.on('pageerror', e => errors.push('desk: ' + e.message)); dp.on('dialog', d => d.accept());
    await login(dp, 'en'); await dp.goto(base + '/#/s/flight'); await dp.locator('[data-flight-search]').waitFor({ timeout: 15000 });
    await dp.locator('[data-flight-booking]').getByLabel('To', { exact: true }).selectOption('BGW'); await dp.locator('[data-flight-search]').click(); await dp.locator('[data-flight-results] [data-pick]').first().waitFor({ timeout: 20000 });
    await dp.locator('[data-flight-results] [data-pick]').first().click(); await dp.locator('[data-quote]').waitFor({ timeout: 20000 });
    const D0 = dp.locator('[data-passenger="0"]'), nat = D0.getByLabel('Nationality', { exact: true });
    for (const [q, a2] of [['iraq', 'IQ'], ['IRQ', 'IQ'], ['tr', 'TR'], ['العراق', 'IQ'], ['ایران', 'IR'], ['germ', 'DE']]) { await nat.click(); await nat.fill(q); await D0.locator('[role=option]').first().waitFor(); assert.equal(await D0.locator('[role=option]').first().getAttribute('data-a2'), a2, q); }
    await nat.fill(''); await nat.press('ArrowDown'); assert.equal(await D0.locator('[role=option]').first().getAttribute('data-a2'), 'IQ', 'most-used first');
    assert.ok(await D0.locator('[role=option]').count() >= 250, 'every country listed (popular + all)');
    const flagOk = await D0.locator('[role=option] img').first().evaluate(i => new Promise(r => i.complete ? r(i.naturalWidth > 0) : (i.onload = () => r(i.naturalWidth > 0), i.onerror = () => r(false))));
    assert.ok(flagOk, 'local flag image renders'); await nat.press('ArrowDown'); await nat.press('Enter'); assert.equal(await pickerValue(D0, 'nationality'), 'IR', 'keyboard choice');
    await snap(dp, 'r72-desktop-en-country-picker');
    const openScan = async () => { await D0.locator('[data-scan-open]').click(); return dp.locator('[data-passport-scanner="0"]'); };
    for (const [file, msg] of [['corrupted.jpg', 'damaged'], ['renamed-text.png', 'Unsupported file'], ['too-small.png', 'too small'], ['not-a-passport.jpg', 'were not found']]) {
      const s = await openScan(); await s.locator('[data-scan-file]').setInputFiles(path.join(FX, file));
      const pv = s.locator('[data-scan-preview]'); if (await pv.waitFor({ timeout: 8000 }).then(() => true, () => false)) await s.locator('[data-scan-read]').click();
      await s.locator('[data-scan-status]').filter({ hasText: msg }).waitFor({ timeout: 90000 }); await s.locator('[data-scan-manual]').waitFor();
      await s.locator('[data-scan-close]').click(); await s.waitFor({ state: 'detached' });
    }
    // a wrong check digit (tampered birth date): the reading opens for review, that date stays EMPTY and must be entered by hand
    { const s = await openScan(); await s.locator('[data-scan-file]').setInputFiles(path.join(FX, 'tampered-check-digit.jpg')); await s.locator('[data-scan-preview]').waitFor({ timeout: 20000 }); await s.locator('[data-scan-read]').click();
      await s.locator('[data-scan-review], [data-scan-partial]').first().waitFor({ timeout: 90000 });   // 4 checks: review; fewer: "partial", then review on request
      if (await s.locator('[data-scan-partial]').count()) { await s.locator('[data-scan-status]').filter({ hasText: 'check digits do not agree' }).waitFor(); await s.locator('[data-scan-partial]').click(); await s.locator('[data-scan-review]').waitFor(); }
      assert.notEqual(await s.locator('[data-scan-checks]').getAttribute('data-scan-checks'), '5', 'a crisp wrong digit is never "repaired"');
      assert.equal(await s.locator('[data-scan-field="birthDate"] input:not([type=checkbox])').inputValue(), '', 'a date whose check digit fails is never filled'); assert.ok(await s.locator('[data-scan-field="birthDate"].review').count() === 1);
      await s.locator('[data-scan-close]').click(); await s.waitFor({ state: 'detached' }); }
    { const s = await openScan(); await s.locator('[data-scan-file]').setInputFiles(path.join(FX, 'tr-scan.pdf')); await s.locator('[data-scan-preview]').waitFor({ timeout: 20000 }); await s.locator('[data-scan-read]').click();
      await s.locator('[data-scan-review]').waitFor({ timeout: 90000 }); assert.equal(await s.locator('[data-scan-field="lastName"] input:not([type=checkbox])').inputValue(), 'YILMAZ');
      await snap(dp, 'r72-desktop-en-scan-review-pdf', true); await s.locator('[data-scan-close]').click(); await s.waitFor({ state: 'detached' }); }
    assert.equal(await D0.getByLabel('Passport number', { exact: true }).inputValue(), '', 'closing without confirming applies nothing');
    // R7.2.1 a lost separator (the iPhone case): no field gets every name; the person taps where the surname ends
    { const s = await openScan(); const [m1, m2] = MRZ.buildTD3({ issuer: 'IRQ', surname: 'AL HASHIMI', given: 'ADI', number: 'B12345678', nationality: 'IRQ', birth: '1999-03-08', sex: 'M', expiry: '2033-03-11' });
      await s.locator('[data-scan-text]').click(); await s.locator('[data-scan-mrz]').fill(m1.replace('<<', '<') + '\n' + m2); await s.locator('[data-scan-mrz-read]').click(); await s.locator('[data-name-split]').waitFor({ timeout: 30000 });
      assert.equal(await s.locator('[data-scan-field="lastName"] input:not([type=checkbox])').inputValue(), ''); assert.equal(await s.locator('[data-scan-field="firstName"] input:not([type=checkbox])').inputValue(), '');
      await s.locator('[data-name-token="1"]').click(); assert.equal(await s.locator('[data-scan-field="lastName"] input:not([type=checkbox])').inputValue(), 'AL HASHIMI'); assert.equal(await s.locator('[data-scan-field="firstName"] input:not([type=checkbox])').inputValue(), 'ADI');
      await snap(dp, 'r721-desktop-en-name-split', true); await s.locator('[data-scan-close]').click(); await s.waitFor({ state: 'detached' }); }
    // R7.2.1 a realistic synthetic phone photo (OCR-B MRZ, table, perspective): the whole window, progress bar, page outline
    const PH = process.env.PASSPORT_PHOTOS; if (PH && fs.existsSync(path.join(PH, 'photos.json'))) {
      const pm = JSON.parse(fs.readFileSync(path.join(PH, 'photos.json'), 'utf8')).find(x => /irq-tilt|irq-clean/.test(x.file) && x.fields.firstName);
      const s = await openScan(); await s.locator('[data-scan-file]').setInputFiles(path.join(PH, pm.file)); await s.locator('[data-scan-preview]').waitFor({ timeout: 30000 });
      await s.locator('[data-scan-located]').filter({ hasText: /found/i }).waitFor({ timeout: 20000 }); await snap(dp, 'r721-desktop-en-photo-located', true);
      await s.locator('[data-scan-read]').click(); await s.locator('[data-scan-progress]').waitFor(); await s.locator('[data-scan-review]').waitFor({ timeout: 90000 });
      assert.equal(await s.locator('[data-scan-field="lastName"] input:not([type=checkbox])').inputValue(), pm.fields.lastName); assert.equal(await s.locator('[data-scan-field="firstName"] input:not([type=checkbox])').inputValue(), pm.fields.firstName);
      assert.equal(await s.locator('[data-scan-field="documentNumber"] input:not([type=checkbox])').inputValue(), pm.fields.documentNumber); await snap(dp, 'r721-desktop-en-photo-review', true);
      await s.locator('[data-scan-close]').click(); await s.waitFor({ state: 'detached' }); }
    { const s = await openScan(); await s.locator('[data-scan-camera]').click(); await s.locator('[data-scan-status]').filter({ hasText: /camera/i }).waitFor({ timeout: 15000 }); await s.locator('[data-scan-upload]').waitFor(); await s.locator('[data-scan-close]').click(); }
    await dp.setViewportSize({ width: 768, height: 1024 }); await snap(dp, 'r72-tablet-en-quote'); assert.ok(await overflow(dp) <= 1, 'tablet');
    // storage holds no passport data
    for (const p of [pg, dp]) { const st = await p.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })); assert.ok(!/A12345678|K11223344|U12345678|P<IRQ|P<IRN|HASHIMI/.test(st), 'no passport data in browser storage'); }

    // ================= fake camera (Chrome test video of a synthetic passport): capture -> read =================
    if (fs.existsSync(path.join(FX, 'camera.y4m'))) {
      camBrowser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + path.join(FX, 'camera.y4m')] });
      const cc = await camBrowser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); watch(cc); await cc.grantPermissions(['camera'], { origin: base });
      const cp = await cc.newPage(); cp.on('pageerror', e => errors.push('cam: ' + e.message)); await login(cp, 'fa');
      await cp.goto(base + '/#/s/flight'); await cp.locator('[data-flight-search]').waitFor({ timeout: 15000 }); await cp.locator('[data-flight-booking]').getByLabel('مقصد', { exact: true }).selectOption('NJF');
      await cp.locator('[data-flight-search]').click(); await cp.locator('[data-flight-results] [data-pick]').first().waitFor({ timeout: 20000 }); await cp.locator('[data-flight-results] [data-pick]').first().click(); await cp.locator('[data-quote]').waitFor({ timeout: 20000 });
      await cp.locator('[data-passenger="0"] [data-scan-open]').click(); const s = cp.locator('[data-passport-scanner="0"]'); await s.locator('[data-scan-camera]').click(); await s.locator('[data-scan-video]').waitFor({ timeout: 15000 });
      await cp.waitForFunction(() => { const v = document.querySelector('[data-scan-video]'); return v && v.videoWidth > 0; }, null, { timeout: 15000 }); await snap(cp, 'r72-phone-fa-camera', true);
      // R7.3: auto capture may take the shot first (then it reads by itself); otherwise the manual button still works
      const manual = await s.locator('[data-scan-shoot]').click({ timeout: 3000 }).then(() => true, () => false); assert.equal(await cp.locator('[data-scan-video]').count(), 0, 'camera stopped after capture');
      if (manual) { const rd = s.locator('[data-scan-read]'); await rd.click({ timeout: 20000 }).catch(() => {}); }
      await s.locator('[data-scan-review]').waitFor({ timeout: 90000 }); assert.equal(await s.locator('[data-scan-field="documentNumber"] input:not([type=checkbox])').inputValue(), 'U12345678');
      await snap(cp, 'r72-phone-fa-camera-review', true); await s.locator('[data-scan-close]').click();
    }

    // ================= hotels: family rooms with children, capacity, recompute =================
    await pg.goto(base + '/#/s/hotel'); await pg.locator('[data-hotel-occupancy]').waitFor({ timeout: 15000 });
    await pg.locator('[data-step-plus="adults-0"]').click(); await pg.locator('[data-step-plus="children-0"]').click(); await pg.locator('[data-step-plus="children-0"]').click();
    await pg.locator('[data-child-age="0-0"]').selectOption('8'); await pg.locator('[data-child-age="0-1"]').selectOption('1');
    assert.equal(await pg.locator('[data-hotel-send="karbala-family:double"]').isDisabled(), true, '2 adults + a child of 8 do not fit a double');
    assert.equal(await pg.locator('[data-hotel-send="karbala-family:family"]').isDisabled(), false);
    await pg.locator('[data-occ-add]').click(); const nights = await pg.locator('[data-hotel-nights]').textContent();
    assert.match(await pg.locator('[data-hotel-fit="karbala-family:family"]').textContent(), /٣٬٦٠٠٬٠٠٠|3,600,000|36,000,000|٣٦٬٠٠٠٬٠٠٠/, 'price follows rooms x nights: ' + nights);
    await snap(pg, 'r72-phone-ar-hotel-family'); assert.ok(await overflow(pg) <= 1, 'hotel panel on the phone');
    await pg.locator('[data-hotel-send="karbala-family:family"]').click(); await pg.locator('[data-hotel-request]').first().waitFor({ timeout: 15000 });
    const hr = (await db.query('SELECT guests, rooms, occupancy FROM hotel_requests')).rows[0]; assert.equal(hr.rooms, 2); assert.equal(hr.guests, 5); assert.deepEqual(hr.occupancy, [{ adults: 2, childAges: [8, 1] }, { adults: 1, childAges: [] }]);
    const htok = { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', 'Idempotency-Key': 'r72-hotel-over-1' };
    const over = await fetch(base + '/api/hotels/requests', { method: 'POST', headers: htok, body: JSON.stringify({ hotelSlug: 'karbala-family', roomCode: 'family', checkIn: day(7), checkOut: day(9), occupancy: [{ adults: 4, childAges: [5] }] }) });
    assert.equal(over.status, 400, 'more guests than the room holds is refused by the server');

    // ================= privacy: no passport image or MRZ ever left the page =================
    assert.deepEqual(foreign.filter(u => !/^data:|^blob:/.test(u)), [], 'no request to another host');
    for (const r of sent) { assert.ok(!/image\/|multipart\//.test(r.type), 'no image upload: ' + r.url); assert.ok(r.size < 20000, 'no large upload: ' + r.url + ' ' + r.size); assert.ok(!/P<(IRQ|IRN|TUR)|<<<<<<<<</.test(r.body), 'no MRZ text sent: ' + r.url); }
    assert.deepEqual(errors, []);
    console.log('# R72 first passport read (engine load + OCR) on this machine: ' + readMs + ' ms');
  } finally {
    if (browser) await browser.close(); if (camBrowser) await camBrowser.close(); if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
