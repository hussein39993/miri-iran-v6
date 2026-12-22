'use strict';
// R7.0 final UI review in a real browser: every customer page (home, all service tiles, bookings, notifications, profile, wallet) in
// Arabic, Persian and English, signed out and signed in, plus the e-mail links (#/verify, #/reset). Fails on: JavaScript errors, API 5xx,
// raw translation keys, "undefined"/"NaN"/"[object Object]" on screen, wrong page direction, Arabic-script text left on English pages.
//   SWEEP_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_sweep_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=... node --test tests/live/test_i18n_sweep_browser_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');

const SERVICES = ['flight', 'snapp', 'hotel', 'train', 'bus', 'stay', 'tour', 'transfer', 'car', 'visa', 'insurance', 'esim', 'topup', 'cardfund', 'cardtransfer', 'c2c', 'wallet', 'rates', 'bills', 'refund', 'taxi'];
const ROUTES = ['#/', '#/offers', '#/bookings', '#/notifications', '#/profile', ...SERVICES.map(s => '#/s/' + s)];

test('UI sweep AR/FA/EN: all customer pages clean', { skip: !process.env.CHROME_PATH }, async () => {
  const url = process.env.SWEEP_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_sweep_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_sw_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-sw-' + crypto.randomBytes(3).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false',
    CANDIDATE_CONFIRM_ISOLATED_DATABASE: 'yes', CANDIDATE_STAGING_TESTS: 'yes', ALLOW_LIVE_TRANSACTIONS: 'false', WALLET_SANDBOX_SELF_DEPOSIT: 'false', WALLET_ADMIN_MONEY_OPS: 'true',
    BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox', SNAPPTRIP_TRANSPORT: 'simulator', BOOKING_PII_KEY: crypto.randomBytes(32).toString('hex'), VPN_ORDERS_MODE: 'sandbox', TELECOM_ORDERS_MODE: 'sandbox',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword('pw-' + crypto.randomBytes(12).toString('hex')), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: TOTP.newSecret(),
    FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_|OWNER_|ACCOUNTS_)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, browser, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env, bookingOptions: { env } });
    await app.accounts.init(); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    // a verified customer (sign-up -> sandbox mail -> verify), signed in through the real form
    const email = 'sweep-' + crypto.randomBytes(3).toString('hex') + '@example.com', pw = 'Sweep-pass-' + crypto.randomBytes(6).toString('hex');
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    assert.equal((await post('/api/auth/register', { fullName: 'Sweep Customer', email, password: pw, lang: 'ar' })).status, 200);
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email = $1 AND template = 'verify' ORDER BY id DESC LIMIT 1", [email])).rows[0].body;
    assert.equal((await post('/api/auth/verify-email', { token: /#\/verify\/([A-Za-z0-9_-]+)/.exec(mail)[1] })).status, 200);

    const { chromium } = require('playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const problems = [];
    async function sweep(page, lang, signedIn) {
      for (const r of ROUTES) {
        const bad = [];
        const onErr = e => bad.push('pageerror: ' + String(e.message).slice(0, 160));
        const onCon = m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|fonts\.g|cdnjs|accounts\.google|tile|openstreetmap/i.test(m.text())) bad.push('console: ' + m.text().slice(0, 160)); };
        const onRes = x => { if (x.url().startsWith(base + '/api/') && x.status() >= 500) bad.push(x.status() + ' ' + new URL(x.url()).pathname); };
        page.on('pageerror', onErr); page.on('console', onCon); page.on('response', onRes);
        await page.goto(base + '/' + r); await page.waitForTimeout(r.startsWith('#/s/') ? 1400 : 900);
        const st = await page.evaluate(() => ({ dir: document.documentElement.dir, lang: document.documentElement.lang, text: document.body.innerText }));
        page.off('pageerror', onErr); page.off('console', onCon); page.off('response', onRes);
        if (st.lang !== lang) bad.push('html lang ' + st.lang);
        if (st.dir !== (lang === 'en' ? 'ltr' : 'rtl')) bad.push('dir ' + st.dir);
        const keys = st.text.match(/\b[a-z][a-z0-9]{0,12}_[a-zA-Z0-9_]{2,}\b/g); if (keys) bad.push('raw keys: ' + [...new Set(keys)].slice(0, 6).join(' '));
        if (/\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/.test(st.text)) bad.push('bad value on screen: ' + (st.text.match(/.{0,30}(undefined|NaN|\[object Object\]|\bnull\b).{0,30}/) || [''])[0]);
        if (lang === 'en') {   // Arabic-script text left on an English page (language names in the picker excluded)
          const ar = st.text.split('\n').filter(l => /[\u0600-\u06FF]{3,}/.test(l) && !/^(العربية|فارسی|عربي)$/.test(l.trim()) && !/A part of the interface could not load/.test(l));   // boot-check line is trilingual (shown here because this sandbox blocks the cdnjs map library)
          if (ar.length) bad.push('untranslated: ' + ar.slice(0, 3).map(x => x.trim().slice(0, 50)).join(' | '));
        }
        if (bad.length) problems.push(lang + (signedIn ? '+in' : '') + ' ' + r + ' -> ' + bad.join('; '));
      }
    }
    for (const lang of ['ar', 'fa', 'en']) {
      const ctx = await browser.newContext(); const page = await ctx.newPage();
      await page.addInitScript(l => { try { for (const k of Object.keys(localStorage)) if (/lang/.test(k)) localStorage.removeItem(k); } catch (_) { /* */ } }, lang);
      await page.goto(base + '/#/'); await page.locator('#lang').waitFor({ timeout: 15000 }); await page.selectOption('#lang', lang); await page.waitForTimeout(500);
      await sweep(page, lang, false);
      // e-mail links open the right forms (invalid token: a clean message, not a crash)
      for (const k of ['verify', 'reset']) { await page.goto(base + '/#/' + k + '/' + 'x'.repeat(43)); await page.waitForTimeout(1200); const tx = await page.locator('body').innerText(); if (/undefined|NaN|\[object Object\]/.test(tx)) problems.push(lang + ' #/' + k + ' link -> bad value'); }
      await page.goto(base + '/#/profile'); await page.locator('#ac-email').waitFor({ timeout: 12000 });
      await page.locator('#ac-email').fill(email); await page.locator('#ac-pw').fill(pw); await page.locator('form:has(#ac-pw) button[type=submit]').click(); await page.waitForTimeout(1500);
      assert.ok(await page.evaluate(() => !!(window.Api && Api.token && Api.token.get())), lang + ': customer signed in through the form');
      await sweep(page, lang, true);
      await ctx.close();
    }
    // R7.1 phone and tablet: every page, signed in, no horizontal scrolling, no bad values; dark mode switches and stays readable
    const shots = process.env.SCREENSHOT_DIR;
    for (const [lang, vw, vh, tag] of [['ar', 390, 844, 'phone'], ['en', 390, 844, 'phone'], ['fa', 820, 1180, 'tablet']]) {
      const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, isMobile: vw < 500, hasTouch: true }); const page = await ctx.newPage(), errs = [];
      page.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));
      await page.goto(base + '/#/'); await page.locator('#lang').waitFor({ timeout: 15000 }); await page.selectOption('#lang', lang);
      await page.goto(base + '/#/profile'); await page.locator('#ac-email').waitFor({ timeout: 12000 });
      await page.locator('#ac-email').fill(email); await page.locator('#ac-pw').fill(pw); await page.locator('form:has(#ac-pw) button[type=submit]').click(); await page.waitForTimeout(1200);
      for (const r of ROUTES) {
        await page.goto(base + '/' + r); await page.waitForTimeout(r.startsWith('#/s/') ? 1100 : 700);
        const st = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, text: document.body.innerText,
          wide: Array.from(document.querySelectorAll('#view *')).filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > innerWidth + 2 && getComputedStyle(e).position !== 'fixed' && !e.closest('table,.hotel-photos,[style*=overflow]'); }).slice(0, 3).map(e => e.tagName + '.' + e.className) }));
        if (st.over > 1) problems.push(tag + ' ' + lang + ' ' + r + ' -> horizontal scroll ' + st.over + 'px ' + st.wide.join(' '));
        if (/\bundefined\b|\bNaN\b|\[object Object\]/.test(st.text)) problems.push(tag + ' ' + lang + ' ' + r + ' -> bad value');
        if (shots && ['#/', '#/s/flight', '#/s/hotel', '#/s/vpn', '#/profile'].includes(r)) await page.screenshot({ path: path.join(shots, `ui-${tag}-${lang}-${r.replace(/[#/]/g, '') || 'home'}.png`), fullPage: false });
      }
      await page.goto(base + '/#/'); await page.waitForTimeout(500);
      const t0 = await page.evaluate(() => document.documentElement.dataset.theme || 'light'); await page.locator('#themeBtn').click(); await page.waitForTimeout(300);
      const dark = await page.evaluate(() => { const c = getComputedStyle(document.body); return { theme: document.documentElement.dataset.theme, bg: c.backgroundColor, fg: c.color }; });
      if (dark.theme === t0) problems.push(tag + ' ' + lang + ' theme toggle did nothing');
      const lum = rgb => { const v = (rgb.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map(Number).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
      const ratio = (Math.max(lum(dark.bg), lum(dark.fg)) + 0.05) / (Math.min(lum(dark.bg), lum(dark.fg)) + 0.05);
      if (ratio < 4.5) problems.push(tag + ' ' + lang + ' ' + dark.theme + ' text contrast ' + ratio.toFixed(2));
      if (shots) { await page.screenshot({ path: path.join(shots, `ui-${tag}-${lang}-home-${dark.theme}.png`) }); await page.goto(base + '/#/s/flight'); await page.waitForTimeout(1200); await page.screenshot({ path: path.join(shots, `ui-${tag}-${lang}-flight-${dark.theme}.png`) }); }
      if (errs.length) problems.push(tag + ' ' + lang + ' errors: ' + errs.join(' | '));
      await ctx.close();
    }
    assert.deepEqual(problems, [], 'UI problems:\n' + problems.join('\n'));
  } finally {
    if (browser) await browser.close(); if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
