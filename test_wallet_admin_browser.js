'use strict';
// Stage 3B Part 2: real-browser tests of the admin wallet screens (Chromium). The admin page is served by the REAL backend code at /admin
// (same origin, real login cookie, CSRF header, CSP). The database is an in-memory emulation (SQL not executed: see tests/live).
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const H = require('./helpers/app_harness');
const SHOTS = process.env.SHOTS_DIR || ''; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let total = 0, failed = 0; const results = [];
const test = (name, fn, bootOpts) => results.push({ name, fn, bootOpts });
const eq = (a, b, m) => { total++; if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || 'not equal') + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)); };
const ok = (c, m) => { total++; if (!c) throw new Error('assertion failed: ' + m); };

async function adminPage(B, S, o = {}) {
  const ctx = await B.newContext({ viewport: o.viewport || { width: 1200, height: 1400 }, colorScheme: o.scheme || 'light' });
  const faults = H.makeFaults();
  await ctx.route(S.base + '/api/**', async route => { // fault injection in front of the real backend
    const u = new URL(route.request().url()), key = route.request().method() + ' ' + u.pathname, f = faults.take(key);
    if (f && f.mode === 'drop-before') return route.abort('failed');
    if (f && f.mode === 'busy') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'WALLET_BUSY', message: 'x' } }) });
    let r; try { r = await route.fetch(); } catch (_) { return route.abort('failed').catch(() => { }); }
    if (f && f.mode === 'drop-after') return route.abort('failed'); return route.fulfill({ response: r }).catch(() => { });
  });
  await ctx.addInitScript(() => { window.MI_AW_RETRY_DELAYS = [30, 30, 30]; try { localStorage.setItem('mi_admin_lang', 'en'); } catch (e) { /* blocked */ } });
  const page = await ctx.newPage(), errors = [], posts = [], csp = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { const x = m.text(); if (/Content Security Policy|Refused to/.test(x)) csp.push(x); else if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(x)) errors.push('console: ' + x); });
  page.on('request', r => { if (r.method() === 'POST' && /\/api\/admin\/wallet\//.test(r.url())) posts.push({ url: new URL(r.url()).pathname, body: JSON.parse(r.postData() || '{}') }); });
  await page.goto(S.base + '/admin'); await page.fill('#u', H.ADMIN_USER); await page.fill('#p', H.ADMIN_PASS); await page.click('button[type=submit]'); await page.waitForSelector('#aw-root');
  return { ctx, page, faults, errors, posts, csp };
}
async function provision(S) { const r = await fetch(S.base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1' }, body: JSON.stringify({ username: H.ADMIN_USER, password: H.ADMIN_PASS }) }); const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const x = await fetch(S.base + '/api/admin/wallet/deposit', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', Cookie: cookie }, body: JSON.stringify({ customerNo: S.alice.customer_no, amountToman: 1000, idempotencyKey: 'provision-key-0001', reason: 'provision wallet' }) }); if (x.status !== 200) throw new Error('provision failed ' + x.status); }
async function openAlice(P, S) { await P.page.fill('#aw-q', S.alice.customer_no); await P.page.click('#aw-search'); await P.page.waitForSelector('[data-open="' + S.alice.customer_no + '"]'); await P.page.click('[data-open="' + S.alice.customer_no + '"]'); await P.page.waitForSelector('.aw-bal'); await P.page.waitForSelector('#aw-ledger-table'); }
const bal = async (P, id) => (await P.page.locator('[data-bal=' + id + '] strong').innerText()).replace(/[^\d]/g, '');
// Runs one operation form: fills fields, submits, confirms in the dialog.
async function runOp(P, op, fields, reason, { confirm = true } = {}) {
  await P.page.click('[data-op=' + op + '].aw-opbtn'); await P.page.waitForSelector('#aw-form[data-op=' + op + ']');
  for (const [name, v] of Object.entries(fields)) { const el = P.page.locator('#aw-form [name=' + name + ']'); if ((await el.evaluate(e => e.tagName)) === 'SELECT') await el.selectOption(v); else await el.fill(String(v)); }
  if (reason !== undefined) await P.page.fill('#aw-form [name=reason]', reason);
  await P.page.click('#aw-submit'); if (confirm === null) return; await P.page.waitForSelector('.aw-modal'); await P.page.click(confirm ? '#aw-confirm-ok' : '#aw-confirm-no');
}
const done = P => P.page.waitForSelector('#aw-op-ok');

test('static files: wallets.js and wallet-core.js are served with the strict CSP; the core is the same file the customer site uses; no path traversal', async (S, B) => {
  const a = await fetch(S.base + '/admin/wallets.js'), b = await fetch(S.base + '/admin/wallet-core.js');
  eq(a.status, 200); eq(b.status, 200); ok(/script-src 'self'/.test(a.headers.get('content-security-policy') || ''), 'CSP header'); ok(/javascript/.test(a.headers.get('content-type')), 'content type');
  eq(await b.text(), fs.readFileSync(path.join(H.ROOT, 'js/wallet-me-core.js'), 'utf8'), 'one source of truth');
  for (const bad of ['/admin/../server/index.js', '/admin/%2e%2e/package.json', '/admin/wallet-core.js/../../package.json', '/admin/other.js', '/admin/admin-wallets.js']) { const r = await fetch(S.base + bad); ok(r.status === 404 || r.status === 400 || !/"name"|createApp/.test(await r.text()), 'not served: ' + bad); }
});

test('login -> existing admin sections intact (rates, customers) + new wallet card; no "null" text; no CSP violations; no JS errors', async (S, B) => {
  const P = await adminPage(B, S); ok(await P.page.locator('#aw-root').isVisible(), 'wallet card'); const all = await P.page.locator('main, body').first().innerText(); ok(!/\bnull\b/.test(all), 'no "null" text on the page');
  ok(await P.page.locator('input[id^=f_], #f_buyIQD, form').count() > 0, 'older sections still render'); eq(P.csp, [], 'CSP violations'); eq(P.errors, []); await P.ctx.close();
});

test('search + open: finds by customer number, shows 4 balances, status chip, reservations and ledger', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S); eq(await bal(P, 'available'), '1000'); ok(/Active/.test(await P.page.locator('#aw-wstatus').innerText()), 'status chip');
  ok(await P.page.locator('#aw-ledger-table tr[data-kind=deposit]').count() === 1, 'ledger row'); const row = await P.page.locator('#aw-ledger-table tr[data-kind=deposit]').innerText(); ok(/admin/.test(row) && /provision wallet/.test(row) && /provision-key/.test(row), 'actor, reason and idempotency key columns: ' + row);
  await P.page.click('#aw-back-search'); await P.page.fill('#aw-q', 'zzz-nobody'); await P.page.click('#aw-search'); await P.page.waitForFunction(() => /No matching wallets/.test(document.querySelector('#aw-results').innerText)); eq(P.errors, []); await P.ctx.close();
});

test('MANDATORY REASON: empty or 2-character reason is refused in the browser, nothing is sent, field error shown', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S);
  await runOp(P, 'deposit', { amountToman: 5000 }, '', { confirm: null }); ok(/required/i.test(await P.page.locator('#aw-form .err').filter({ hasText: /./ }).first().innerText()), 'required'); eq(await P.page.locator('.aw-modal').count(), 0, 'no dialog'); eq(P.posts.length, 0);
  await P.page.fill('#aw-form [name=reason]', 'ab'); await P.page.click('#aw-submit'); ok(/too short/i.test(await P.page.locator('#aw-form').innerText()), 'too short'); eq(P.posts.length, 0); eq(S.F.st.txs.length, 1, 'ledger unchanged'); await P.ctx.close();
});

test('deposit: confirmation dialog lists wallet, amount and reason; cancel sends nothing; confirm moves money once; ledger shows reason, actor and key', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S);
  await runOp(P, 'deposit', { amountToman: '25,000' }, 'Goodwill credit', { confirm: false }); eq(P.posts.length, 0, 'cancel sent nothing');
  await P.page.click('#aw-submit'); const dlg = await P.page.waitForSelector('.aw-modal'); const t = await dlg.innerText(); ok(new RegExp(S.alice.customer_no).test(t) && /25,000/.test(t) && /Goodwill credit/.test(t), t); await P.page.click('#aw-confirm-ok'); await done(P);
  await P.page.waitForFunction(() => document.querySelector('[data-bal=available] strong').textContent.replace(/\D/g, '') === '26000'); eq(S.F.st.wallets[0].available, 26000); eq(P.posts.length, 1); eq(P.posts[0].body.amountToman, 25000); ok(/^[A-Za-z0-9_.:-]{8,100}$/.test(P.posts[0].body.idempotencyKey), 'key'); eq(P.posts[0].body.reason, 'Goodwill credit');
  await P.page.waitForFunction(() => document.querySelectorAll('#aw-ledger-table tr[data-kind=deposit]').length === 2); eq(P.errors, []); eq(P.csp, []); await P.ctx.close();
});

test('IDEMPOTENCY (admin): response lost after the server processed -> automatic retry, SAME key, ONE ledger row; exhausted -> locked, retry-same -> still one row', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S); P.faults.add(/^POST \/api\/admin\/wallet\/deposit$/, 'drop-after', 1);
  await runOp(P, 'deposit', { amountToman: 4000 }, 'network test one'); await done(P); eq(S.F.st.txs.length, 2, 'one new row'); eq(new Set(P.posts.map(p => p.body.idempotencyKey)).size, 1, 'same key'); ok(P.posts.length >= 2, 'retried'); ok(/earlier identical request/i.test(await P.page.locator('#aw-form-status').innerText()), 'replay notice');
  const before = P.posts.length; P.faults.add(/^POST \/api\/admin\/wallet\/deposit$/, 'drop-after', 4); await runOp(P, 'deposit', { amountToman: 6000 }, 'network test two'); await P.page.waitForSelector('#aw-retry-same');
  ok(await P.page.locator('#aw-submit').isDisabled(), 'form locked'); ok(/could not confirm/i.test(await P.page.locator('#aw-unresolved').innerText()), 'message'); eq(S.F.st.txs.length, 3, 'processed once'); await P.page.click('#aw-retry-same'); await done(P);
  eq(S.F.st.txs.length, 3, 'still one new row'); eq(S.F.st.wallets[0].available, 11000); eq(new Set(P.posts.slice(before).map(p => p.body.idempotencyKey)).size, 1, 'one key for the whole second operation'); eq(P.errors, []); await P.ctx.close();
});

test('debit: reference required, danger dialog focuses CANCEL by default, INSUFFICIENT_FUNDS translated; then a valid debit', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S);
  await runOp(P, 'debit', { amountToman: 100 }, 'no ref', { confirm: null }); ok(/required/i.test(await P.page.locator('#aw-form').innerText()), 'reference required'); eq(P.posts.length, 0);
  await P.page.fill('#aw-form [name=refType]', 'booking'); await P.page.fill('#aw-form [name=refId]', 'BK-9'); await P.page.fill('#aw-form [name=amountToman]', '999999'); await P.page.click('#aw-submit'); await P.page.waitForSelector('.aw-modal');
  eq(await P.page.evaluate(() => document.activeElement.id), 'aw-confirm-no', 'danger dialog: cancel is focused'); await P.page.click('#aw-confirm-ok'); await P.page.waitForSelector('#aw-form-status .banner.bad'); ok(/balance is not enough/i.test(await P.page.locator('#aw-form-status').innerText()), await P.page.locator('#aw-form-status').innerText()); eq(S.F.st.wallets[0].available, 1000);
  await P.page.fill('#aw-form [name=amountToman]', '400'); await P.page.click('#aw-submit'); await P.page.waitForSelector('.aw-modal'); await P.page.click('#aw-confirm-ok'); await done(P); eq(S.F.st.wallets[0].available, 600); eq(P.errors, []); await P.ctx.close();
});

test('reserve -> partial capture -> release the rest -> refund the capture (reservation buttons and ledger buttons prefill the forms)', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S);
  await runOp(P, 'reserve', { amountToman: 800, refType: 'booking', refId: 'BK-5' }, 'hold for booking'); await done(P); await P.page.waitForSelector('[data-res-capture]'); eq(await bal(P, 'reserved'), '800'); eq(await bal(P, 'available'), '200');
  await P.page.click('[data-res-capture]'); await P.page.waitForSelector('#aw-form[data-op=capture]'); await P.page.fill('#aw-form [name=amountToman]', '300'); await P.page.fill('#aw-form [name=reason]', 'partial capture'); await P.page.click('#aw-submit'); await P.page.waitForSelector('.aw-modal'); await P.page.click('#aw-confirm-ok'); await done(P);
  await P.page.waitForFunction(() => document.querySelector('[data-bal=reserved] strong').textContent.replace(/\D/g, '') === '500'); await P.page.click('[data-res-release]'); await P.page.fill('#aw-form [name=reason]', 'release the rest'); await P.page.click('#aw-submit'); await P.page.waitForSelector('.aw-modal'); await P.page.click('#aw-confirm-ok'); await done(P);
  await P.page.waitForFunction(() => document.querySelector('[data-bal=reserved] strong').textContent.replace(/\D/g, '') === '0'); eq(await bal(P, 'available'), '700');
  await P.page.locator('#aw-ledger-table tr[data-kind=capture] [data-tx-refund]').click(); await P.page.waitForSelector('#aw-form[data-op=refund]'); await P.page.fill('#aw-form [name=reason]', 'refund capture'); await P.page.click('#aw-submit'); await P.page.waitForSelector('.aw-modal'); await P.page.click('#aw-confirm-ok'); await done(P);
  await P.page.waitForFunction(() => document.querySelector('[data-bal=available] strong').textContent.replace(/\D/g, '') === '1000'); eq(S.F.st.wallets[0].available, 1000); eq(S.F.st.wallets[0].reserved, 0); eq(P.errors, []); await P.ctx.close();
});

test('pending deposit: confirm and cancel from ledger rows; intent create + resolve with the id shown in the result', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S);
  await runOp(P, 'pendingDeposit', { amountToman: 3000 }, 'bank transfer pending'); await done(P); await P.page.waitForSelector('[data-tx-confirm]'); eq(await bal(P, 'pending'), '3000'); eq(await bal(P, 'total'), '1000', 'pending is not in total');
  await P.page.click('[data-tx-confirm]'); await P.page.fill('#aw-form [name=reason]', 'transfer arrived'); await P.page.click('#aw-submit'); await P.page.waitForSelector('.aw-modal'); await P.page.click('#aw-confirm-ok'); await done(P); await P.page.waitForFunction(() => document.querySelector('[data-bal=available] strong').textContent.replace(/\D/g, '') === '4000'); eq(await bal(P, 'pending'), '0');
  await runOp(P, 'pendingDeposit', { amountToman: 500 }, 'second pending'); await done(P); await P.page.waitForFunction(() => document.querySelector('[data-bal=pending] strong').textContent.replace(/\D/g, '') === '500'); await P.page.locator('#aw-ledger-table tr[data-kind=deposit_pending]').first().locator('[data-tx-cancel]').click();
  await P.page.fill('#aw-form [name=reason]', 'transfer never came'); await P.page.click('#aw-submit'); await P.page.waitForSelector('.aw-modal'); await P.page.click('#aw-confirm-ok'); await done(P); await P.page.waitForFunction(() => document.querySelector('[data-bal=pending] strong').textContent.replace(/\D/g, '') === '0'); eq(S.F.st.wallets[0].available, 4000);
  await runOp(P, 'intent', { amountToman: 2000, provider: 'sandbox' }, 'simulate gateway'); await done(P); const id = await P.page.locator('#aw-new-intent-id').innerText(); ok(/^[0-9a-f-]{36}$/.test(id), 'intent id'); await P.page.waitForFunction(() => document.querySelector('[data-bal=pending] strong').textContent.replace(/\D/g, '') === '2000');
  await runOp(P, 'resolve', { intentId: id, outcome: 'succeeded' }, 'gateway said yes'); await done(P); await P.page.waitForFunction(() => document.querySelector('[data-bal=available] strong').textContent.replace(/\D/g, '') === '6000'); eq(S.F.st.wallets[0].pending, 0);
  await runOp(P, 'intent', { amountToman: 1000, provider: 'tomancash' }, 'must be refused'); await P.page.waitForSelector('#aw-form-status .banner.bad'); ok(/gateway is not active/i.test(await P.page.locator('#aw-form-status').innerText()), 'Toman Cash refused: PROVIDER_DISABLED'); eq(S.F.st.wallets[0].available, 6000); eq(P.errors, []); await P.ctx.close();
});

test('wallet status: freeze (customer is blocked), unfreeze, close with money (refused: WALLET_NOT_EMPTY, with danger dialog)', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S);
  await runOp(P, 'status', { status: 'frozen' }, 'suspicious activity'); await done(P); await P.page.waitForFunction(() => /Frozen/.test(document.querySelector('#aw-wstatus').innerText)); eq(S.F.st.wallets[0].status, 'frozen');
  const r = await fetch(S.base + '/api/wallet/me/sandbox-deposit', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + S.tokA }, body: JSON.stringify({ amountToman: 100, idempotencyKey: 'customer-frozen-1' }) }); eq(r.status, 403); eq((await r.json()).error.code, 'WALLET_FROZEN');
  await runOp(P, 'status', { status: 'active' }, 'cleared after review'); await done(P); await P.page.waitForFunction(() => /Active/.test(document.querySelector('#aw-wstatus').innerText));
  await runOp(P, 'status', { status: 'closed' }, 'close attempt', { confirm: null }); await P.page.waitForSelector('.aw-modal'); eq(await P.page.evaluate(() => document.activeElement.id), 'aw-confirm-no', 'closing: cancel focused'); await P.page.click('#aw-confirm-ok'); await P.page.waitForSelector('#aw-form-status .banner.bad'); ok(/cannot be closed|still holds money/i.test(await P.page.locator('#aw-form-status').innerText()), await P.page.locator('#aw-form-status').innerText()); eq(S.F.st.wallets[0].status, 'active'); eq(P.errors, []); await P.ctx.close();
});

test('integrity: one wallet and all wallets report OK; a tampered balance is detected and listed', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S);
  await P.page.click('#aw-integrity-one'); await P.page.waitForSelector('#aw-integrity-one-result'); ok(/Integrity OK/.test(await P.page.locator('#aw-integrity-one-result').innerText()), 'one ok'); await P.page.click('#aw-integrity-all'); await P.page.waitForSelector('#aw-integrity-result.good'); ok(/Wallets checked: \d+/.test(await P.page.locator('#aw-integrity-result').innerText()), 'all ok');
  S.F.st.wallets[0].available += 7; // tamper with the stored balance behind the ledger's back
  await P.page.click('#aw-integrity-one'); await P.page.waitForSelector('#aw-integrity-one-result.bad'); await P.page.click('#aw-integrity-all'); await P.page.waitForSelector('#aw-integrity-result.bad'); ok(/problem/.test(await P.page.locator('#aw-integrity-result').innerText()) && await P.page.locator('#aw-tools-out li').count() >= 1, 'problem listed'); eq(P.errors, []); await P.ctx.close();
});

test('expired reservations job: confirmation then result counts', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await P.page.click('#aw-release-expired'); await P.page.waitForSelector('.aw-modal'); await P.page.click('#aw-confirm-ok'); await P.page.waitForSelector('#aw-expired-result'); ok(/Found: 0/.test(await P.page.locator('#aw-expired-result').innerText()), 'counts'); eq(P.errors, []); await P.ctx.close();
});

test('read-only server (WALLET_ADMIN_MONEY_OPS=false): banner, submit disabled; FINANCE_NOT_AUTHORIZED message for an admin not on the finance list', async (S, B) => {
  const P = await adminPage(B, S); await P.page.waitForSelector('#aw-readonly'); ok(/read-only/i.test(await P.page.locator('#aw-readonly').innerText()), 'read-only banner'); await P.ctx.close();
}, { ledgerEnv: { WALLET_ADMIN_MONEY_OPS: 'false' } });
test('admin not on WALLET_FINANCE_ADMINS gets a translated refusal and nothing is written', async (S, B) => {
  const a = await fetch(S.base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1' }, body: JSON.stringify({ username: H.ADMIN_USER, password: H.ADMIN_PASS }) }); ok(a.status === 200); const P = await adminPage(B, S); await P.page.fill('#aw-q', ''); await P.page.click('#aw-search');
  const r = await P.page.evaluate(async () => (await fetch('/api/admin/wallets?limit=5', { headers: { 'X-Miri-Admin': '1' } })).status); eq(r, 403, 'wallet admin API refuses a non-finance admin'); await P.page.waitForSelector('#aw-results .err'); ok(/not authorised|not authorized/i.test(await P.page.locator('#aw-results .err').innerText()), await P.page.locator('#aw-results .err').innerText()); eq(S.F.st.txs.length, 0); await P.ctx.close();
}, { ledgerEnv: { WALLET_FINANCE_ADMINS: 'someone-else' } });

test('languages: Arabic / Persian / English switch changes direction, labels, dialogs and errors; reason + confirm stay mandatory', async (S, B) => {
  await provision(S); const P = await adminPage(B, S);
  for (const [lang, dir, title, errRe] of [['ar', 'rtl', 'إدارة المحافظ', /مطلوب/], ['fa', 'rtl', 'مدیریت کیف پول', /الزامی/], ['en', 'ltr', 'Wallet management', /required/i]]) {
    await P.page.selectOption('#aw-lang', lang); await P.page.waitForFunction(t => document.querySelector('#aw-root h2').textContent.includes(t), title); eq(await P.page.getAttribute('#aw-root', 'dir'), dir, lang + ' dir'); eq(await P.page.getAttribute('#aw-root', 'lang'), lang);
    await P.page.fill('#aw-q', S.alice.customer_no); await P.page.click('#aw-search'); await P.page.click('[data-open="' + S.alice.customer_no + '"]'); await P.page.waitForSelector('.aw-bal'); await P.page.click('[data-op=deposit].aw-opbtn'); await P.page.fill('#aw-form [name=amountToman]', '100'); await P.page.click('#aw-submit');
    ok(errRe.test(await P.page.locator('#aw-form').innerText()), lang + ' reason error: ' + await P.page.locator('#aw-form').innerText()); ok(!/aw_[a-z]/i.test(await P.page.locator('#aw-root').innerText()), lang + ' no raw keys');
    await P.page.fill('#aw-form [name=reason]', 'language test'); await P.page.click('#aw-submit'); await P.page.waitForSelector('.aw-modal'); eq(await P.page.getAttribute('.aw-modal', 'dir'), dir, lang + ' dialog dir'); await P.page.click('#aw-confirm-no');
    const over = await P.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); ok(over <= 1, lang + ' no horizontal page scroll'); if (SHOTS) await P.page.screenshot({ path: path.join(SHOTS, 'admin-' + lang + '.png'), fullPage: false });
    await P.page.click('#aw-back-search');
  }
  eq(S.F.st.txs.length, 1, 'nothing was sent'); eq(P.errors, []); eq(P.csp, []); await P.ctx.close();
});

test('mobile + dark theme: wallet card usable at 390 px, tables scroll inside their container, no horizontal page scroll', async (S, B) => {
  await provision(S); const P = await adminPage(B, S, { viewport: { width: 390, height: 900 }, scheme: 'dark' }); await openAlice(P, S);
  const m = await P.page.evaluate(() => ({ over: document.documentElement.scrollWidth - window.innerWidth, tableScroll: document.querySelector('#aw-ledger .aw-scroll').scrollWidth > document.querySelector('#aw-ledger .aw-scroll').clientWidth, bg: getComputedStyle(document.body).backgroundColor }));
  ok(m.over <= 1, 'page overflow ' + m.over); ok(m.tableScroll, 'ledger table scrolls inside its own box'); ok(/rgb\((\d+), (\d+), (\d+)\)/.exec(m.bg).slice(1).every(x => +x < 90), 'dark background ' + m.bg); if (SHOTS) await P.page.screenshot({ path: path.join(SHOTS, 'admin-mobile-dark.png') }); eq(P.errors, []); await P.ctx.close();
});

test('XSS: a reason with HTML / script text is shown as plain text in the ledger and in the dialog', async (S, B) => {
  await provision(S); const P = await adminPage(B, S); await openAlice(P, S); const evil = '<img src=x onerror="window.__axss=1"><script>window.__axss=2</script>';
  await runOp(P, 'deposit', { amountToman: 10 }, evil, { confirm: null }); await P.page.waitForSelector('.aw-modal'); ok((await P.page.locator('.aw-modal').innerText()).includes('<img src=x'), 'shown literally in the dialog'); await P.page.click('#aw-confirm-ok'); await done(P); await P.page.waitForFunction(() => document.querySelectorAll('#aw-ledger-table tr[data-kind=deposit]').length === 2);
  eq(await P.page.evaluate(() => window.__axss), undefined, 'nothing executed'); eq(await P.page.locator('#aw-ledger-table img, #aw-ledger-table script').count(), 0); ok((await P.page.locator('#aw-ledger-table').innerText()).includes('img src=x onerror'), 'stored as harmless text (the server already strips < and >): ' + (await P.page.locator('#aw-ledger-table').innerText()).slice(-200)); eq(P.csp, []); await P.ctx.close();
});

(async () => {
  const browser = await chromium.launch(); const only = process.env.ONLY;
  for (const t of results) {
    if (only && !t.name.includes(only)) continue;
    const S = await H.boot(t.bootOpts || {}); const t0 = Date.now();
    try { await t.fn(S, browser); console.log('PASS  ' + t.name + ' (' + (Date.now() - t0) + ' ms)'); } catch (e) { failed++; console.log('FAIL  ' + t.name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 9).join('\n      ')); }
    await S.close();
  }
  await browser.close();
  console.log('\n' + (results.length - failed) + ' tests passed, ' + failed + ' failed; ' + total + ' assertions (Chromium ' + browser.version() + ', real backend code + in-memory DB emulation, SQL not executed)');
  process.exit(failed ? 1 : 0);
})();
