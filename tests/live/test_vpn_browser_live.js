'use strict';
// R7.1 (owner request 2026-12-22, replaces the R6.4 wallet-paid sandbox flow in the customer UI): VPN plans are managed by the owner and ordered
// MANUALLY over WhatsApp. Real PostgreSQL + Chrome, AR/FA/EN, phone and desktop:
//   owner API: create/edit/disable/enable/delete/archive/restore, validation, WhatsApp number (international, Arabic/Persian digits);
//   customer page: only active plans in display order; the button opens WhatsApp with name, number, GB, months, IQD and Toman prices;
//   NO wallet debit, no subscription, old vpn_packages/vpn_orders rows untouched; admin panel card adds a plan through its form.
//   VPN_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_vpn_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=... node --test tests/live/test_vpn_browser_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');

test('VPN plans over WhatsApp: owner management, customer page AR/FA/EN on phone and desktop, no money moves', { skip: !process.env.CHROME_PATH }, async () => {
  const url = process.env.VPN_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_vpn_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_vp_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-vp-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex'), totp = TOTP.newSecret();
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false',
    CANDIDATE_CONFIRM_ISOLATED_DATABASE: 'yes', CANDIDATE_STAGING_TESTS: 'yes', ALLOW_LIVE_TRANSACTIONS: 'false', WALLET_SANDBOX_SELF_DEPOSIT: 'false', BOOKINGS_ENABLED: 'false', VPN_ORDERS_MODE: 'off',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: totp, FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_|OWNER_|ACCOUNTS_)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, browser, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    await db.query('UPDATE vpn_packages SET iqd_price = 15000, toman_price = 900000 WHERE months = 1');   // pre-R7.1 data that must survive
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env });
    await app.accounts.init(); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const api = async (p, b, hd = {}) => { const r = await fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...hd }, body: b === undefined ? undefined : JSON.stringify(b) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_admin=[^;]/.test(c)); let j = null; try { j = await r.json(); } catch (_) { /* */ } return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' }; };
    const L = await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: TOTP.hotp(TOTP.base32Decode(totp), Math.floor(Date.now() / 30000)) }); assert.equal(L.status, 200, JSON.stringify(L.body)); const O = { Cookie: L.cookie };
    const money0 = (await db.query('SELECT (SELECT count(*) FROM wallet_transactions)::int t, (SELECT count(*) FROM vpn_orders)::int o, (SELECT count(*) FROM wallet_reservations)::int r')).rows[0];

    // ---- owner management ----
    assert.equal((await api('/api/vpn/plans')).body.ordering, 'unavailable', 'no WhatsApp number yet');
    assert.equal((await api('/api/admin/vpn/plans')).status, 401, 'admin list needs the owner session');
    for (const bad of ['07701234567', '+0123', 'abc', '+96477012345678901']) assert.equal((await api('/api/admin/vpn/settings', { whatsapp: bad }, O)).status, 400, bad);
    const ws = await api('/api/admin/vpn/settings', { whatsapp: '+٩٦٤ ٧٧٠ ١٢٣ ٤٥٦٧' }, O); assert.equal(ws.status, 200); assert.equal(ws.body.whatsapp, '+9647701234567', 'Arabic digits normalised');
    const mk = (o) => api('/api/admin/vpn/plans/save', { nameAr: 'باقة ' + o.n, nameFa: 'بسته ' + o.n, nameEn: 'Plan ' + o.n, dataGb: o.gb, months: o.m, priceIqd: o.iqd, priceToman: o.irt, descriptionAr: 'سرعة عالية', descriptionFa: 'سرعت بالا', descriptionEn: 'High speed', active: o.active, sortOrder: o.sort }, O);
    assert.equal((await api('/api/admin/vpn/plans/save', { nameAr: 'x', nameFa: 'yy', nameEn: 'zz', dataGb: 0, months: 1, priceIqd: 1, priceToman: 1 }, O)).status, 400, 'validation');
    assert.equal((await api('/api/admin/vpn/plans/save', { nameAr: 'باقة', nameFa: 'بسته', nameEn: 'Plan', dataGb: 5, months: 1, priceIqd: 1, priceToman: 1, isPaid: true }, O)).status, 400, 'unknown field refused');
    const A = (await mk({ n: 'ذهبية', gb: 100, m: 3, iqd: 25000, irt: 1500000, active: true, sort: 20 })).body.plan, B = (await mk({ n: 'فضية', gb: 30, m: 1, iqd: 10000, irt: 600000, active: true, sort: 10 })).body.plan;
    const C = (await mk({ n: 'تجريبية', gb: 5, m: 1, iqd: 3000, irt: 180000, active: false, sort: 1 })).body.plan;
    assert.match(A.planNo, /^VP-\d{4}$/); assert.notEqual(A.planNo, B.planNo);
    let pub = (await api('/api/vpn/plans')).body; assert.deepEqual(pub.plans.map(p => p.planNo), [B.planNo, A.planNo], 'active only, display order'); assert.equal(pub.whatsapp, '+9647701234567');
    const ed = await api('/api/admin/vpn/plans/save', { id: A.id, nameAr: 'باقة ذهبية', nameFa: 'بسته طلایی', nameEn: 'Gold plan', dataGb: 120, months: 3, priceIqd: 27000, priceToman: 1600000, active: true, sortOrder: 20 }, O);
    assert.equal(ed.status, 200); assert.equal(ed.body.plan.priceIqd, 27000); assert.equal(ed.body.plan.planNo, A.planNo, 'plan number never changes');

    // ---- customer page: phone + desktop, three languages ----
    const { chromium } = require('playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const shots = process.env.SCREENSHOT_DIR;
    for (const [vw, vh, tag] of [[390, 844, 'phone'], [1280, 860, 'desktop']]) for (const lang of ['ar', 'fa', 'en']) {
      const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, isMobile: vw < 500, hasTouch: vw < 500 });
      await ctx.route('https://wa.me/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>whatsapp</p>' }));
      const page = await ctx.newPage(), errs = [];
      page.on('pageerror', e => errs.push(String(e.message))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|fonts\.g|cdnjs|accounts\.google/.test(m.text())) errs.push(m.text()); });
      await page.goto(base + '/#/'); await page.locator('#lang').waitFor(); await page.selectOption('#lang', lang);
      await page.goto(base + '/#/s/vpn'); await page.locator('[data-vpn-plan]').first().waitFor({ timeout: 10000 });
      const cards = await page.locator('[data-vpn-plan]').evaluateAll(n => n.map(x => x.getAttribute('data-vpn-plan')));
      assert.deepEqual(cards, [B.planNo, A.planNo], lang + ' ' + tag + ': plans in order, inactive hidden');
      const txt = await page.locator('[data-vpn-catalogue]').innerText();
      assert.ok(!/undefined|NaN|null|\[object/.test(txt), 'clean text'); assert.ok(txt.includes({ ar: 'واتساب', fa: 'واتس‌اپ', en: 'WhatsApp' }[lang]));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); assert.ok(overflow <= 1, tag + ' ' + lang + ': no horizontal scroll (' + overflow + ')');
      if (shots) await page.screenshot({ path: path.join(shots, `vpn-${tag}-${lang}.png`), fullPage: true });
      const [popup] = await Promise.all([ctx.waitForEvent('page'), page.locator(`[data-vpn-whatsapp="${A.planNo}"]`).click()]);
      await popup.waitForURL(/wa\.me/, { timeout: 10000 });
      const u = new URL(popup.url()), msg = u.searchParams.get('text');
      assert.equal(u.hostname + u.pathname, 'wa.me/9647701234567');
      for (const part of [A.planNo, '120', '3', { ar: 'باقة ذهبية', fa: 'بسته طلایی', en: 'Gold plan' }[lang], '27,000', '1,600,000']) assert.ok(msg.includes(part), lang + ': message has ' + part + ' -> ' + msg);
      assert.deepEqual(errs, [], 'no page errors');
      await ctx.close();
    }
    // ---- delete vs archive, restore, enable/disable ----
    assert.equal((await db.query('SELECT count(*)::int n FROM vpn_inquiries WHERE plan_id = $1', [A.id])).rows[0].n, 6, 'one inquiry per press');
    const dA = await api('/api/admin/vpn/plans/delete', { id: A.id }, O); assert.equal(dA.body.archived, true, 'requested plan is archived, not deleted');
    const dC = await api('/api/admin/vpn/plans/delete', { id: C.id }, O); assert.equal(dC.body.deleted, true, 'never-requested plan is deleted');
    assert.equal((await api('/api/admin/vpn/plans/status', { id: A.id, active: true }, O)).status, 409, 'archived cannot be enabled directly');
    pub = (await api('/api/vpn/plans')).body; assert.deepEqual(pub.plans.map(p => p.planNo), [B.planNo]);
    assert.equal((await api('/api/vpn/inquiries', { planId: A.id, lang: 'ar' })).status, 404, 'archived plan cannot be ordered');
    assert.equal((await api('/api/admin/vpn/plans/restore', { id: A.id }, O)).body.active, false);
    assert.equal((await api('/api/admin/vpn/plans/status', { id: A.id, active: true }, O)).status, 200);
    assert.equal((await api('/api/vpn/plans')).body.plans.length, 2);
    assert.equal((await api('/api/admin/vpn/plans/status', { id: B.id, active: false }, O)).status, 200);
    assert.deepEqual((await api('/api/vpn/plans')).body.plans.map(p => p.planNo), [A.planNo]);
    // ---- the admin panel card adds a plan through its form ----
    const actx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); await actx.addCookies([{ name: 'mi_admin', value: L.cookie.split('=')[1], url: base }]);
    const ap = await actx.newPage(), aerr = []; ap.on('pageerror', e => aerr.push(String(e.message)));
    await ap.goto(base + '/admin'); await ap.locator('[data-vpn-plans-card]').waitFor({ timeout: 15000 });
    await ap.locator('[data-vpn-plans-card] button', { hasText: 'إضافة باقة' }).click();
    const f = ap.locator('[data-vpn-plan-form="new"]');
    for (const [k, v] of [['nameAr', 'باقة الطلاب'], ['nameFa', 'بسته دانشجویی'], ['nameEn', 'Student plan'], ['dataGb', '50'], ['months', '2'], ['priceIqd', '12000'], ['priceToman', '700000'], ['sortOrder', '5']]) await f.locator(`[data-f="${k}"]`).fill(v);
    await f.locator('button', { hasText: 'اقتراح سعر التومان' }).click(); await ap.waitForTimeout(300);
    assert.ok(/سعر صرف|السعر المقترح/.test(await f.innerText()), 'suggestion answers (no valid rate sheet in this test, so it says so) and never overwrites');
    assert.equal(await f.locator('[data-f="priceToman"]').inputValue(), '700000');
    await f.locator('button', { hasText: 'إضافة الباقة' }).click(); await ap.waitForTimeout(800);
    assert.ok((await ap.locator('[data-vpn-plans-card]').innerText()).includes('باقة الطلاب'), 'new plan listed');
    if (shots) await ap.locator('[data-vpn-plans-card]').screenshot({ path: path.join(shots, 'vpn-admin-card.png') });
    assert.deepEqual(aerr, []); await actx.close();
    // ---- nothing financial happened; old data intact; everything audited ----
    const money1 = (await db.query('SELECT (SELECT count(*) FROM wallet_transactions)::int t, (SELECT count(*) FROM vpn_orders)::int o, (SELECT count(*) FROM wallet_reservations)::int r')).rows[0];
    assert.deepEqual(money1, money0, 'no wallet debit, no hold, no subscription');
    assert.deepEqual((await db.query('SELECT iqd_price, toman_price FROM vpn_packages WHERE months = 1')).rows[0], { iqd_price: '15000', toman_price: '900000' }, 'old catalogue rows untouched');
    const acts = (await db.query("SELECT action FROM audit_logs WHERE entity_type IN ('vpn_plan','setting')")).rows.map(r => r.action);
    for (const a of ['contact_whatsapp_changed', 'vpn_plan_created', 'vpn_plan_updated', 'vpn_plan_archived', 'vpn_plan_deleted', 'vpn_plan_restored', 'vpn_plan_enabled', 'vpn_plan_disabled']) assert.ok(acts.includes(a), 'audited: ' + a);
  } finally {
    if (browser) await browser.close(); if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
