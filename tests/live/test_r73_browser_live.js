'use strict';
// R7.3 browser test (Chrome) on REAL PostgreSQL with the Snapp Trip SIMULATOR and SYNTHETIC passports only.
// Covers: account forms (field errors under the field, red + focus, live checks, password rules + show/hide, test-stage refusal,
// network / rate-limit / server errors, three languages), passport AUTO CAPTURE from a fake camera stream (live hints, automatic
// shot, camera stopped, review before applying), camera refused, no camera API, the external passport-reader port, duplicate
// passengers (typed and scanned) blocking the booking, and translate protection on names and passport numbers.
//   R72_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_r72_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=...
//   [AUTO_CAMERA_Y4M=/tmp/cam/auto.y4m AUTO_CAMERA_NUMBER=A55125956] node --test tests/live/test_r73_browser_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path'), fs = require('node:fs');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');
const MRZ = require('../../r532-preview/public/js/mrz.js');

test('R7.3 browser: account errors, passport auto capture, reader port, duplicate passengers, translate protection', { skip: !process.env.CHROME_PATH || !process.env.R72_QA_DATABASE_URL }, async () => {
  const url = process.env.R72_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_r72_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_r73b_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-r73b-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex'), ownerTotp = TOTP.newSecret();
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', WALLET_ADMIN_MONEY_OPS: 'true',
    BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox', SNAPPTRIP_TRANSPORT: 'simulator', BOOKING_PII_KEY: crypto.randomBytes(32).toString('hex'), BOOKING_WRITES_PER_MIN: '120', BOOKING_READS_PER_MIN: '600',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: ownerTotp, FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_|ACCOUNTS_)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, browser, camBrowser, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    app = createApp({ ...loadConfig(env, null), serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: createWalletHandler({ env, store: memoryStore(), logger: {} }), env, bookingOptions: { env } });
    assert.equal((await app.accounts.init()).status, 'ready'); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const api = async (p, b, h = {}) => { const r = await fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...h }, body: b === undefined ? undefined : JSON.stringify(b) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); let j = null; try { j = await r.json(); } catch (_) { /* */ } return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' }; };
    const tick = () => new Promise(r => setTimeout(r, 500));
    let lastStep = 0; const code = async s => { let st = Math.floor(Date.now() / 30000); while (st <= lastStep) { await tick(); st = Math.floor(Date.now() / 30000); } lastStep = st; return TOTP.hotp(TOTP.base32Decode(s), st); };
    const OWN = { Cookie: (await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: await code(ownerTotp) })).cookie };
    const email = 'r73b-' + crypto.randomBytes(3).toString('hex') + '@example.com', cpw = crypto.randomBytes(14).toString('hex');
    // R7.3 server: a mistyped form is answered field by field
    { const bad = await api('/api/auth/register', { fullName: 'x', email: 'bad', password: '1', lang: 'ar' }); assert.equal(bad.status, 400); assert.deepEqual(Object.keys(bad.body.error.fields).sort(), ['email', 'fullName', 'password']); }
    await api('/api/auth/register', { fullName: 'زبون تجريبي', email, password: cpw, lang: 'ar' });
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
    await api('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] });
    const cust = (await db.query('SELECT customer_no FROM customers WHERE email_norm = $1', [email])).rows[0];
    assert.equal((await api('/api/admin/wallet/deposit', { customerNo: cust.customer_no, amountToman: 50000000, currency: 'IRT', reason: 'test funds' }, { ...OWN, 'Idempotency-Key': 'r73b-dep-1' })).status, 200);

    const { chromium } = require('playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const errors = [], shots = process.env.SCREENSHOT_DIR, snap = async (p, n, view) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: path.join(shots, n + '.png'), fullPage: !view }); } };
    const login = async (p, lang) => { await p.goto(base + '/#/profile'); await p.locator('#lang').waitFor({ timeout: 15000 }); await p.locator('#lang').selectOption(lang);
      await p.locator('#ac-email').fill(email); await p.locator('#ac-pw').fill(cpw); await p.locator('form:has(#ac-pw) button[type=submit]').click(); await p.locator('[data-notifications]').waitFor({ timeout: 15000 }); };
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const pg = await phone.newPage(); pg.on('pageerror', e => errors.push('phone: ' + e.message)); pg.on('dialog', d => d.accept());

    // ================= 1) account forms (Arabic, phone) =================
    await pg.goto(base + '/#/profile'); await pg.locator('#lang').waitFor({ timeout: 15000 }); await pg.locator('#lang').selectOption('ar');
    assert.equal(await pg.locator('.brand [data-i18n="brand"]').getAttribute('translate'), 'no', 'the brand is never machine-translated');
    // login: empty fields marked under the field; wrong password under the password field; show / hide
    await pg.locator('form:has(#ac-pw) button[type=submit]').click();
    assert.equal(await pg.locator('#ac-email').getAttribute('aria-invalid'), 'true'); assert.match(await pg.locator('#ac-email-err').textContent(), /مطلوب/);
    assert.equal(await pg.evaluate(() => document.activeElement.id), 'ac-email', 'focus moves to the first wrong field');
    await pg.locator('#ac-email').fill(email); await pg.locator('#ac-pw').fill('wrong-password-123'); await pg.locator('form:has(#ac-pw) button[type=submit]').click();
    await pg.locator('#ac-pw-err').filter({ hasText: /كلمة المرور/ }).waitFor({ timeout: 15000 });
    await pg.locator('#ac-pw + [data-pw-toggle]').click(); assert.equal(await pg.locator('#ac-pw').getAttribute('type'), 'text'); await pg.locator('#ac-pw + [data-pw-toggle]').click(); assert.equal(await pg.locator('#ac-pw').getAttribute('type'), 'password');
    // register: live checks, rules list, mismatch, then server answers mocked one by one (test-stage list, rate limit, network, server error)
    await pg.locator('[role=tab]').nth(1).click(); await pg.locator('#ar-email').waitFor();
    await pg.locator('#ar-email').fill('name@'); await pg.locator('#ar-phone').focus(); assert.match(await pg.locator('#ar-email-err').textContent(), /name@example\.com/);
    assert.ok((await pg.locator('#ar-email').evaluate(e => e.closest('.field').className)).includes('invalid'), 'the wrong field turns red');
    await pg.locator('#ar-email').fill('stranger@example.org'); assert.equal(await pg.locator('#ar-email-err').textContent(), '', 'the message goes as soon as it is right');
    await pg.locator('#ar-phone').fill('١٢'); await pg.locator('#ar-name').focus(); assert.match(await pg.locator('#ar-phone-err').textContent(), /7/);
    await pg.locator('#ar-phone').fill('+٩٦٤٧٧٠١٢٣٤٥٦٧'); await pg.locator('#ar-name').focus(); assert.equal(await pg.locator('#ar-phone-err').textContent(), '', 'Arabic-Indic digits are accepted');
    await pg.locator('#ar-pw').fill('short'); assert.equal(await pg.locator('[data-pw-rules] [data-rule="len"]').getAttribute('class'), 'no');
    await pg.locator('#ar-pw').fill('Long-pass-' + crypto.randomBytes(4).toString('hex')); assert.equal(await pg.locator('[data-pw-rules] [data-rule="len"]').getAttribute('class'), 'ok');
    await pg.locator('#ar-pw2').fill('different-123456'); await pg.locator('#ar-name').focus(); assert.match(await pg.locator('#ar-pw2-err').textContent(), /غير متطابقتين/);
    await pg.locator('#ar-pw2').fill(await pg.locator('#ar-pw').inputValue()); assert.equal(await pg.locator('[data-pw-rules] [data-rule="match"]').getAttribute('class'), 'ok');
    await pg.locator('#ar-name').fill('زائر');
    // the route stays until the page shows its message (the page may retry a failed call on its own)
    const answer = async (status, body, where) => { await pg.route('**/api/auth/register', r => (status === 0 ? r.abort('internetdisconnected') : r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })));
      await pg.locator('form:has(#ar-pw2) button[type=submit]').click(); await where.waitFor({ timeout: 60000 }); await pg.unroute('**/api/auth/register'); };
    const formErr = rx => pg.locator('[data-form-error]').filter({ hasText: rx });
    await answer(403, { error: { code: 'ACCOUNTS_NOT_OPEN', message: 'x' } }, pg.locator('#ar-email-err').filter({ hasText: /المرحلة التجريبية/ })); assert.equal(await pg.evaluate(() => document.activeElement.id), 'ar-email');
    await snap(pg, 'r73-phone-ar-register-not-listed', true);
    await answer(429, { error: { code: 'RATE_LIMITED', message: 'x' } }, formErr(/محاولات كثيرة/));
    await answer(0, null, formErr(/تعذّر الاتصال/));
    await answer(500, { error: { code: 'INTERNAL', message: 'select * from customers at db.js:12' } }, formErr(/خطأ في الخادم/));
    const se = await pg.locator('[data-form-error]').textContent(); assert.match(se, /خطأ في الخادم/); assert.match(se, /INTERNAL/); assert.ok(!/select|db\.js/.test(se), 'no server detail is shown');
    // the real server: a VALIDATION answer lands on its field (sent past the page checks)
    await pg.route('**/api/auth/register', r => r.continue({ postData: JSON.stringify({ fullName: 'x', email: 'stranger@example.org', password: '1', lang: 'ar' }) }));
    await pg.locator('form:has(#ar-pw2) button[type=submit]').click(); await pg.locator('#ar-pw-err').filter({ hasText: /قصيرة/ }).waitFor({ timeout: 15000 }); await pg.unroute('**/api/auth/register');
    // forgot password + the other two languages
    for (const [lang, rx] of [['fa', /ایمیل درست/], ['en', /valid e-mail/]]) {
      await pg.goto(base + '/#/profile'); await pg.locator('#lang').selectOption(lang); await pg.locator('#ac-email').waitFor();
      await pg.locator('form:has(#ac-pw) a').last().click(); await pg.locator('#af-email').fill('nobody@'); await pg.locator('form:has(#af-email) button[type=submit]').click();
      assert.match(await pg.locator('#af-email-err').textContent(), rx); }
    await snap(pg, 'r73-phone-en-forgot-error', true);

    // ================= 2) duplicate passengers + translate protection (phone, Arabic) =================
    await login(pg, 'ar');
    await pg.goto(base + '/#/s/flight'); await pg.locator('[data-flight-search]').waitFor({ timeout: 15000 });
    await pg.locator('[data-flight-booking]').getByLabel('إلى', { exact: true }).selectOption('NJF'); await pg.locator('[data-flight-search]').click();
    await pg.locator('[data-flight-results] [data-pick]').first().waitFor({ timeout: 20000 }); await pg.locator('[data-flight-results] [data-pick]').first().click(); await pg.locator('[data-quote]').waitFor({ timeout: 20000 });
    await pg.locator('[data-add-pax]').click(); await pg.locator('[data-passenger="1"]').waitFor({ timeout: 60000 });
    const P = i => pg.locator('[data-passenger="' + i + '"]'), docOf = i => P(i).getByLabel('رقم الجواز', { exact: true });
    assert.equal(await docOf(0).getAttribute('translate'), 'no'); assert.equal(await P(0).getByLabel('الاسم الأول (كما في الجواز)', { exact: true }).getAttribute('translate'), 'no');
    await docOf(0).fill('A1234567'); await docOf(1).fill('a 1234567'); await pg.locator('[data-dup-block]').waitFor();
    assert.equal(await P(1).getAttribute('data-pax-duplicate'), '', 'the second copy is marked'); assert.equal(await P(0).getAttribute('data-pax-duplicate'), null, 'the first one stays');
    assert.equal(await pg.locator('[data-pay]').isDisabled(), true, 'no booking with a duplicate traveller');
    await snap(pg, 'r73-phone-ar-duplicate-passenger');
    await docOf(1).fill('B7654321'); await pg.locator('[data-dup-block]').waitFor({ state: 'hidden' }); assert.equal(await P(1).getAttribute('data-pax-duplicate'), null);
    // a scanned passport (MRZ text) with the number of passenger 1 is a duplicate too: reading succeeded, but the booking is still blocked
    const [m1, m2] = MRZ.buildTD3({ issuer: 'IRQ', surname: 'HASSAN', given: 'ALI', number: 'A1234567', nationality: 'IRQ', birth: '1990-01-01', sex: 'M', expiry: '2032-01-01' });
    await P(1).locator('[data-scan-open]').click(); const dlg = pg.locator('[data-passport-scanner="1"]'); await dlg.locator('[data-scan-text]').click();
    await dlg.locator('[data-scan-mrz]').fill(m1 + '\n' + m2); await dlg.locator('[data-scan-mrz-read]').click(); await dlg.locator('[data-scan-review]').waitFor({ timeout: 60000 });
    for (const a of await dlg.locator('[data-scan-ack]').all()) await a.check();
    await dlg.locator('[data-scan-confirm]').check(); await dlg.locator('[data-scan-apply]').click(); await dlg.waitFor({ state: 'detached' });
    assert.equal(await docOf(1).inputValue(), 'A1234567'); await pg.locator('[data-dup-block]').waitFor(); assert.equal(await pg.locator('[data-pay]').isDisabled(), true);
    await pg.locator('[data-passenger="1"] [data-remove-pax]').click(); await pg.locator('[data-passenger="1"]').waitFor({ state: 'detached', timeout: 60000 });
    await pg.locator('[data-dup-block]').waitFor({ state: 'hidden' });

    // ================= 3) scanner: external reader port, no camera API, camera refused =================
    await P(0).locator('[data-scan-open]').click(); let s = pg.locator('[data-passport-scanner="0"]'); await s.locator('[data-scan-hardware]').waitFor(); await s.locator('[data-scan-close]').click();
    await pg.evaluate(([a, b]) => { window.__unreg = MiriPassportScanner.registerReader({ id: 'demo-reader', name: 'Demo USB', read: async () => ({ mrz: a + '\n' + b }) }); }, MRZ.buildTD3({ issuer: 'TUR', surname: 'YILMAZ', given: 'AYSE', number: 'U7788990', nationality: 'TUR', birth: '1988-02-02', sex: 'F', expiry: '2033-03-03' }));
    await P(0).locator('[data-scan-open]').click(); s = pg.locator('[data-passport-scanner="0"]'); await s.locator('[data-scan-reader="demo-reader"]').click();
    await s.locator('[data-scan-review]').waitFor({ timeout: 60000 }); assert.equal(await s.locator('#sc-0-documentNumber').inputValue(), 'U7788990');
    await s.locator('[data-scan-close]').click(); await pg.evaluate(() => window.__unreg());
    // browser without a camera API: the camera button is hidden, upload and manual entry stay
    const noCam = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); await noCam.addInitScript(() => { try { Object.defineProperty(navigator, 'mediaDevices', { value: undefined }); } catch (_) { /* */ } });
    const nc = await noCam.newPage(); nc.on('pageerror', e => errors.push('nocam: ' + e.message)); await login(nc, 'en');
    await nc.goto(base + '/#/s/flight'); await nc.locator('[data-flight-booking]').getByLabel('To', { exact: true }).selectOption('NJF'); await nc.locator('[data-flight-search]').click();
    await nc.locator('[data-flight-results] [data-pick]').first().click({ timeout: 20000 }); await nc.locator('[data-quote]').waitFor({ timeout: 20000 });
    await nc.locator('[data-passenger="0"] [data-scan-open]').click(); s = nc.locator('[data-passport-scanner="0"]');
    assert.equal(await s.locator('[data-scan-camera]').isHidden(), true); assert.equal(await s.locator('[data-scan-upload]').isVisible(), true); assert.equal(await s.locator('[data-scan-manual]').isVisible(), true);
    await noCam.close();

    // ================= 4) auto capture from a fake camera stream (dark, shaking, then a sharp passport) =================
    const Y4M = process.env.AUTO_CAMERA_Y4M, NUM = process.env.AUTO_CAMERA_NUMBER;
    if (Y4M && fs.existsSync(Y4M)) {
      const camArgs = ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + Y4M];
      camBrowser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: camArgs });
      // camera refused: the message explains it, upload stays
      const den = await camBrowser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const dp = await den.newPage(); await login(dp, 'ar');
      await dp.goto(base + '/#/s/flight'); await dp.locator('[data-flight-booking]').getByLabel('إلى', { exact: true }).selectOption('NJF'); await dp.locator('[data-flight-search]').click();
      await dp.locator('[data-flight-results] [data-pick]').first().click({ timeout: 20000 }); await dp.locator('[data-quote]').waitFor({ timeout: 20000 });
      await dp.locator('[data-passenger="0"] [data-scan-open]').click(); s = dp.locator('[data-passport-scanner="0"]'); await s.locator('[data-scan-camera]').click();
      await s.locator('[data-scan-status]').filter({ hasText: /الكاميرا/ }).waitFor({ timeout: 15000 }); assert.equal(await s.locator('[data-scan-upload]').isVisible(), true); await den.close();
      // allowed: hints while the frames are not usable, then an automatic shot, the camera stops and the review opens by itself
      const cc = await camBrowser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); await cc.grantPermissions(['camera'], { origin: base });
      const cp = await cc.newPage(); cp.on('pageerror', e => errors.push('cam: ' + e.message)); await login(cp, 'ar');
      await cp.goto(base + '/#/s/flight'); await cp.locator('[data-flight-booking]').getByLabel('إلى', { exact: true }).selectOption('NJF'); await cp.locator('[data-flight-search]').click();
      await cp.locator('[data-flight-results] [data-pick]').first().click({ timeout: 20000 }); await cp.locator('[data-quote]').waitFor({ timeout: 20000 });
      await cp.evaluate(() => { window.__tracks = 0; const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async c => { window.__tracks++; const st = await g(c); window.__stream = st; return st; }; window.__hints = []; new MutationObserver(() => { const h = document.querySelector('[data-scan-hint]'); if (h && window.__hints[window.__hints.length - 1] !== h.getAttribute('data-scan-hint')) window.__hints.push(h.getAttribute('data-scan-hint')); }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-scan-hint'] }); });
      await cp.locator('[data-passenger="0"] [data-scan-open]').click(); s = cp.locator('[data-passport-scanner="0"]'); const t0 = Date.now(); await s.locator('[data-scan-camera]').click();
      await s.locator('[data-scan-video]').waitFor({ timeout: 15000 }); await s.locator('[data-scan-auto]').waitFor(); await snap(cp, 'r73-phone-ar-auto-capture-live', true);
      try { await s.locator('[data-scan-review]').waitFor({ timeout: 120000 }); } catch (e) {   // diagnostics for a machine where the shot is not taken or not read
        const d = await cp.evaluate(() => ({ hints: window.__hints, status: (document.querySelector('[data-scan-status]') || {}).textContent, video: !!document.querySelector('[data-scan-video]'),
          w: (document.querySelector('[data-scan-video]') || {}).videoWidth, hidden: document.hidden, tracks: window.__tracks, choices: !!document.querySelector('.scan-choices') }));
        console.log('# R7.3 auto capture DIAG ' + JSON.stringify(d)); throw e; }
      const autoMs = Date.now() - t0;
      const hints = await cp.evaluate(() => window.__hints), live = await cp.evaluate(() => window.__stream && window.__stream.getTracks().some(t => t.readyState === 'live'));
      console.log('# R7.3 auto capture: review after ' + autoMs + ' ms; hints seen: ' + hints.join(' > '));
      assert.equal(live, false, 'the camera is stopped after the shot'); assert.equal(await cp.evaluate(() => window.__tracks), 1, 'one camera session, no repeated capture');
      assert.equal(await cp.locator('[data-scan-video]').count(), 0); assert.ok(hints.includes('hold'), 'the good-frame state was shown before the shot');
      assert.equal(hints[0], 'aim', 'the first hint is the framing guide'); assert.ok(hints.includes('dark') && hints.includes('steady'), 'dark and shaking frames were reported');
      if (NUM) assert.equal(await s.locator('#sc-0-documentNumber').inputValue(), NUM);
      assert.equal(await cp.locator('[data-passenger="0"]').getByLabel('رقم الجواز', { exact: true }).inputValue(), '', 'nothing is applied before the review');
      await snap(cp, 'r73-phone-ar-auto-capture-review', true);
    } else console.log('# R7.3 auto capture: SKIPPED (set AUTO_CAMERA_Y4M to a fake camera stream)');
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close(); if (camBrowser) await camBrowser.close(); if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
