'use strict';
// Stage 3B Part 2: real-browser tests of the customer wallet (Chromium via Playwright).
// Frontend = real repository files, served as GitHub Pages; backend = REAL router/ledger/handler code with an in-memory database emulation
// (tests/helpers/app_harness.js). SQL is NOT executed here (tests/live needs PostgreSQL). Requests to https://miri-iran-v6.onrender.com are
// forwarded to the local backend, so CORS, CSP and bearer tokens are exercised for real.
// Run:  NODE_PATH=<dir with playwright> node tests/test_wallet_ui_browser.js        Screenshots: SHOTS_DIR=docs/screenshots
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const H = require('./helpers/app_harness');
const SHOTS = process.env.SHOTS_DIR || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let total = 0, failed = 0; const results = [];
const FAST = () => { window.MI_W3_RETRY_DELAYS = [30, 30, 30]; };

async function newPage(browser, S, o = {}) {
  const ctx = await browser.newContext({ viewport: o.viewport || { width: 420, height: 900 }, colorScheme: o.scheme || 'light', locale: o.locale || 'en-US' });
  const faults = H.makeFaults(); await H.emulateDeployment(ctx, S, faults);
  await ctx.addInitScript(FAST);
  if (o.init) await ctx.addInitScript(o.init);
  if (o.token !== null) await ctx.addInitScript(tok => { try { sessionStorage.setItem('mi_session', tok); } catch (e) { /* blocked */ } }, o.token || S.tokA);
  if (true) await ctx.addInitScript(([l, th]) => { try { if (l) localStorage.setItem('lang', l); if (th) localStorage.setItem('theme', th); } catch (e) { /* blocked */ } }, [o.lang || 'en', o.theme || '']);
  const page = await ctx.newPage(), errors = [], posts = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('request', r => { if (r.method() === 'POST') posts.push({ url: r.url(), body: r.postData() }); });
  return { ctx, page, faults, errors, posts };
}
async function openWallet(P, hash = '#/s/wallet') { await P.page.goto(H.PAGES_URL + hash); await P.page.waitForSelector('.w3-bal, .w3-gate, .w3-crash, .panel', { timeout: 10000 }); }
const txt = (page, sel) => page.locator(sel).first().innerText();
const balance = async (page, id) => (await page.locator('[data-bal=' + id + '] .w3-bal-v bdi').innerText()).replace(/[^\d]/g, '');
async function deposit(page, amount, { confirm = true } = {}) {
  await page.fill('#w3-amount', String(amount)); await page.click('#w3-go-deposit');
  await page.waitForSelector('.w3-modal'); if (confirm) await page.click('.w3-modal .cta'); else await page.click('.w3-modal .ghost2');
}
async function adminLogin(S) {
  const r = await fetch(S.base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1' }, body: JSON.stringify({ username: H.ADMIN_USER, password: H.ADMIN_PASS }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const call = async (p, body) => { const x = await fetch(S.base + '/api/admin/' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }); return { status: x.status, j: await x.json() }; };
  let i = 0; const post = (p, body) => call(p, { idempotencyKey: 'adm-test-key-' + (++i) + '-' + Math.random().toString(36).slice(2, 8), reason: 'test setup', ...body });
  return { call, post };
}
const seed = async (S, n, amount = 100) => { const a = await adminLogin(S); for (let i = 0; i < n; i++) await a.post('wallet/deposit', { customerNo: S.alice.customer_no, amountToman: amount + i }); return a; };

function test(name, fn, bootOpts) { results.push({ name, fn, bootOpts }); }
const eq = (a, b, m) => { total++; if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || 'not equal') + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)); };
const ok = (c, m) => { total++; if (!c) throw new Error('assertion failed: ' + m); };

// =============================== tests ===============================
test('loads through GitHub-Pages -> Render emulation (CORS + CSP + bearer token): 4 balances, sandbox banner, toman, no page errors', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P);
  eq(await page_count(P.page, '.w3-bal'), 4, 'four balance cards');
  for (const id of ['available', 'reserved', 'pending', 'total']) eq(await balance(P.page, id), '0', id + ' balance');
  ok(/test money only/i.test(await txt(P.page, '.w3 .note.warn')), 'sandbox banner is visible'); ok((await P.page.locator('.w3').innerText()).includes('toman'), 'toman unit is shown');
  ok(/MI-TEST0001/.test(await txt(P.page, '.w3-info')), 'customer number shown');
  await P.page.click('#w3tab-pay'); await P.page.waitForFunction(() => /sandbox/i.test(document.querySelector('#w3-provider-line').textContent));
  ok(/provider on the server: sandbox · environment: sandbox/.test(await txt(P.page, '#w3-provider-line')), 'health line says provider sandbox, environment sandbox: ' + await txt(P.page, '#w3-provider-line'));
  eq(P.errors, [], 'no JS errors'); await P.ctx.close();
});
const page_count = (page, sel) => page.locator(sel).count();

test('not signed in: friendly gate with a link to sign in, no request to the wallet API', async (S, B) => {
  const P = await newPage(B, S, { token: null }); const reqs = []; P.page.on('request', r => { if (/\/api\/wallet\/me/.test(r.url())) reqs.push(r.url()); });
  await openWallet(P); ok(await P.page.locator('.w3-gate').count() === 1, 'gate shown'); eq(await P.page.locator('.w3-gate a').getAttribute('href'), '#/profile'); eq(reqs, [], 'no wallet request without a token'); eq(P.errors, []); await P.ctx.close();
});

test('invalid / expired session token: 401 SESSION_INVALID shows the sign-in gate (not a blank page)', async (S, B) => {
  const P = await newPage(B, S, { token: 'x'.repeat(40) }); await openWallet(P); await P.page.waitForSelector('.w3-gate');
  ok(/session ended/i.test(await txt(P.page, '.w3-gate')), 'session ended text'); eq(await P.page.evaluate(() => sessionStorage.getItem('mi_session')), null, 'token cleared'); eq(P.errors, []); await P.ctx.close();
});

test('sandbox deposit: Persian digits, confirmation dialog (cancel sends nothing), success receipt, balance from the SERVER', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P);
  await P.page.fill('#w3-amount', '۱۵۰٬۰۰۰'); ok(/150,000/.test(await txt(P.page, '#w3-amt-prev')), 'live preview shows 150,000');
  await P.page.click('#w3-go-deposit'); await P.page.waitForSelector('.w3-modal'); ok(/150,000/.test(await txt(P.page, '.w3-modal')), 'dialog shows the amount');
  await P.page.click('.w3-modal .ghost2'); await P.page.waitForSelector('.w3-modal', { state: 'detached' }); eq(S.F.st.txs.length, 0, 'cancel sent nothing'); eq(P.posts.length, 0, 'no POST after cancel');
  await P.page.click('#w3-go-deposit'); await P.page.keyboard.press('Escape'); await P.page.waitForSelector('.w3-modal', { state: 'detached' }); eq(S.F.st.txs.length, 0, 'Escape sent nothing');
  await P.page.click('#w3-go-deposit'); await P.page.click('.w3-modal .cta'); await P.page.waitForSelector('.w3-receipt');
  eq(S.F.st.txs.length, 1, 'one ledger row'); eq(S.F.st.wallets[0].available, 150000, 'server balance');
  await P.page.waitForFunction(() => document.querySelector('[data-bal=available] .w3-bal-v bdi').textContent.replace(/\D/g, '') === '150000');
  eq(await balance(P.page, 'total'), '150000', 'total comes from the server'); ok(/150,000/.test(await txt(P.page, '.w3-receipt')), 'receipt');
  const body = JSON.parse(P.posts[0].body); eq(body.amountToman, 150000, 'amount is a number'); eq(typeof body.amountToman, 'number'); eq(body.currency, 'IRT'); ok(/^[A-Za-z0-9_.:-]{8,100}$/.test(body.idempotencyKey), 'valid key in body'); eq(P.posts.length, 1, 'exactly one POST');
  eq(await P.page.inputValue('#w3-amount'), '', 'amount box cleared'); eq(P.errors, []); await P.ctx.close();
});

test('amount validation in the browser: nothing is sent for empty, zero, decimal, text, negative, over the limit', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P);
  for (const [v, re] of [['', /Enter the amount/], ['0', /greater than zero/], ['10.5', /whole number/], ['abc', /digits only/], ['-5', /greater than zero/], ['1000001', /per-request limit/], ['1.000.000', /whole number/]]) {
    await P.page.fill('#w3-amount', v); await P.page.click('#w3-go-deposit'); ok(re.test(await txt(P.page, '#w3-amt-err')), 'error for ' + JSON.stringify(v) + ': ' + await txt(P.page, '#w3-amt-err'));
    ok(await P.page.locator('.w3-modal').count() === 0, 'no dialog for ' + v);
  }
  eq(P.posts.length, 0, 'no POST at all'); eq(S.F.st.txs.length, 0); await P.ctx.close();
});

test('IDEMPOTENCY: server processes the deposit but the response is lost -> automatic retry with the SAME key -> money moves ONCE', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); P.faults.add(/^POST \/api\/wallet\/me\/sandbox-deposit$/, 'drop-after', 1);
  await deposit(P.page, 40000); await P.page.waitForSelector('.w3-receipt');
  eq(S.F.st.txs.length, 1, 'exactly one ledger row'); eq(S.F.st.wallets[0].available, 40000, 'balance counted once');
  const keys = new Set(P.posts.map(p => JSON.parse(p.body).idempotencyKey)); eq(keys.size, 1, 'every attempt used one key'); ok(P.posts.length >= 2, 'the browser really retried: ' + P.posts.length);
  ok(/not added again|earlier identical request/i.test(await txt(P.page, '.w3-receipt')), 'replay notice'); eq(P.errors, []); await P.ctx.close();
});

test('IDEMPOTENCY: WALLET_BUSY and 503 then success -> retried, one ledger row, same key', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); P.faults.add(/^POST \/api\/wallet\/me\/sandbox-deposit$/, 'busy', 1); P.faults.add(/^POST \/api\/wallet\/me\/sandbox-deposit$/, '503', 1);
  await deposit(P.page, 7000); await P.page.waitForSelector('.w3-receipt'); eq(S.F.st.txs.length, 1); eq(new Set(P.posts.map(p => JSON.parse(p.body).idempotencyKey)).size, 1, 'one key'); eq(P.posts.length, 3, 'busy, 503, success'); eq(P.errors, []); await P.ctx.close();
});

test('IDEMPOTENCY: answer unknown after all retries -> form LOCKED on the same request; "retry same request" -> original receipt, still ONE ledger row', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); P.faults.add(/^POST \/api\/wallet\/me\/sandbox-deposit$/, 'drop-after', 4);
  await deposit(P.page, 12000); await P.page.waitForSelector('#w3-retry-same');
  ok(/could not confirm/i.test(await txt(P.page, '.w3-recover-box')), 'unresolved message'); ok(await P.page.locator('#w3-amount').isDisabled(), 'amount box locked'); ok(await P.page.locator('#w3-go-deposit').isDisabled(), 'submit locked');
  eq(S.F.st.txs.length, 1, 'the server did process it once'); eq(await P.page.inputValue('#w3-amount'), '12000', 'locked on the original amount');
  const key = JSON.parse(P.posts[0].body).idempotencyKey; ok(P.posts.every(p => JSON.parse(p.body).idempotencyKey === key), 'all attempts same key');
  await P.page.click('#w3-retry-same'); await P.page.waitForSelector('.w3-receipt'); eq(S.F.st.txs.length, 1, 'still one row'); eq(S.F.st.wallets[0].available, 12000);
  ok(await P.page.locator('#w3-retry-same').count() === 0, 'recovery panel gone'); ok(!(await P.page.locator('#w3-amount').isDisabled()), 'form unlocked'); eq(P.errors, []); await P.ctx.close();
});

test('IDEMPOTENCY: page reloaded while the request is open -> the key survives in the tab; retry creates NO second deposit', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); P.faults.add(/^POST \/api\/wallet\/me\/sandbox-deposit$/, 'delay', 1, { ms: 1500 });
  await P.page.fill('#w3-amount', '9000'); await P.page.click('#w3-go-deposit'); await P.page.click('.w3-modal .cta');
  await P.page.waitForFunction(() => Object.keys(sessionStorage).some(k => k.startsWith('mi_w3_pending:')));
  await P.page.reload(); await P.page.waitForSelector('#w3-retry-same', { timeout: 10000 });
  ok(/earlier request|unknown result/i.test(await txt(P.page, '.w3-recover-box')), 'resume message'); eq(await P.page.inputValue('#w3-amount'), '9000');
  await P.page.click('#w3-retry-same'); await P.page.waitForSelector('.w3-receipt'); await P.page.waitForTimeout(1800);
  eq(S.F.st.txs.length, 1, 'exactly ONE deposit in the ledger'); eq(S.F.st.wallets[0].available, 9000);
  eq(await P.page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('mi_w3_pending:')).length), 0, 'pending record cleaned'); await P.ctx.close();
});

test('IDEMPOTENCY: a double click creates one dialog and ONE request', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); await P.page.fill('#w3-amount', '3000'); await P.page.evaluate(() => { const b = document.querySelector('#w3-go-deposit'); b.click(); b.click(); b.click(); });
  eq(await P.page.locator('.w3-modal').count(), 1, 'one dialog'); await P.page.evaluate(() => { const c = document.querySelector('.w3-modal .cta'); c.click(); c.click(); }); await P.page.waitForSelector('.w3-receipt'); await P.page.waitForTimeout(300);
  eq(P.posts.length, 1, 'one POST'); eq(S.F.st.txs.length, 1); await P.ctx.close();
});

test('429 RATE_LIMITED: message, submit disabled for a countdown, nothing written, same key allowed afterwards', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); P.faults.add(/^POST \/api\/wallet\/me\/sandbox-deposit$/, 'rate', 1);
  await deposit(P.page, 1000); await P.page.waitForSelector('.w3-status .err'); ok(/Too many requests/.test(await txt(P.page, '.w3-status')), 'rate message'); ok(await P.page.locator('#w3-go-deposit').isDisabled(), 'disabled during the wait');
  eq(S.F.st.txs.length, 0); await P.page.waitForFunction(() => !document.querySelector('#w3-go-deposit').disabled, null, { timeout: 15000 });
  await deposit(P.page, 1000); await P.page.waitForSelector('.w3-receipt'); eq(S.F.st.txs.length, 1); eq(new Set(P.posts.map(p => JSON.parse(p.body).idempotencyKey)).size, 1, 'same key reused after 429'); await P.ctx.close();
}, {});

test('daily sandbox limit (server rule): clear message with the amount left, nothing written', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); await deposit(P.page, 1500); await P.page.waitForSelector('.w3-receipt');
  await deposit(P.page, 1000); await P.page.waitForSelector('.w3-status .err'); const m = await txt(P.page, '.w3-status'); ok(/daily limit/i.test(m) && /500/.test(m), m);
  ok(!(await P.page.locator('#w3-amount').isDisabled()) && !(await P.page.locator('#w3-go-deposit').isDisabled()), 'form is editable again after a definite refusal'); await P.page.fill('#w3-amount', '500'); await P.page.click('#w3-go-deposit'); await P.page.click('.w3-modal .cta'); await P.page.waitForFunction(() => document.querySelector('[data-bal=available] .w3-bal-v bdi').textContent.replace(/\D/g, '') === '2000');
  eq(S.F.st.wallets[0].available, 2000); eq(S.F.st.txs.length, 2); await P.ctx.close();
}, { ledgerEnv: { WALLET_SELF_DEPOSIT_DAILY_TOMAN: '2000', WALLET_SELF_DEPOSIT_MAX_TOMAN: '1500' } });

test('restricted account: ACCOUNT_RESTRICTED shown in the chosen language, no money moves', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); await deposit(P.page, 1000); await P.page.waitForSelector('.w3-status .err'); ok(/restricted/i.test(await txt(P.page, '.w3-status')), 'restricted message'); eq(S.F.st.txs.length, 0); await P.ctx.close();
}, { aliceStatus: 'restricted' });

test('frozen wallet: status chip + note, deposit form disabled; reading still works', async (S, B) => {
  const a = await adminLogin(S); const r = await a.call('wallet/status', { customerNo: S.alice.customer_no, status: 'frozen', reason: 'test freeze' }); eq(r.status, 200);
  const P = await newPage(B, S); await openWallet(P); ok(/frozen/i.test(await txt(P.page, '.w3-info')), 'frozen chip'); ok(await P.page.locator('#w3-amount').isDisabled(), 'amount disabled'); ok(await P.page.locator('#w3-go-deposit').isDisabled(), 'submit disabled');
  ok(/temporarily frozen/i.test(await P.page.locator('.w3').innerText()), 'frozen note'); eq(P.errors, []); await P.ctx.close();
});

test('deposit intent: pending balance grows (server), receipt shows the intent id; admin resolves -> available', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); await P.page.fill('#w3-amount', '40000'); await P.page.click('#w3-go-intent'); await P.page.waitForSelector('.w3-modal'); ok(/pending deposit/i.test(await txt(P.page, '.w3-modal')), 'intent dialog text'); await P.page.click('.w3-modal .cta'); await P.page.waitForSelector('.w3-receipt');
  await P.page.waitForFunction(() => document.querySelector('[data-bal=pending] .w3-bal-v bdi').textContent.replace(/\D/g, '') === '40000'); eq(await balance(P.page, 'available'), '0'); eq(await balance(P.page, 'total'), '0', 'pending is not in total');
  const id = (await P.page.locator('.w3-receipt .wltr', { hasText: /^[0-9a-f-]{36}$/ }).last().innerText()); ok(/^[0-9a-f-]{36}$/.test(id), 'intent id visible: ' + id);
  const a = await adminLogin(S); const r = await a.post('wallet/deposit-intents/resolve', { intentId: id, outcome: 'succeeded' }); eq(r.status, 200, JSON.stringify(r.j));
  await P.page.click('.w3-refresh'); await P.page.waitForFunction(() => document.querySelector('[data-bal=available] .w3-bal-v bdi').textContent.replace(/\D/g, '') === '40000'); eq(await balance(P.page, 'pending'), '0'); await P.ctx.close();
});

test('history: pages of 25 with "load more", filters (type, direction, dates), details view, XSS-safe text', async (S, B) => {
  const a = await seed(S, 30, 1000); await a.post('wallet/debit', { customerNo: S.alice.customer_no, amountToman: 500, reference: { type: 'booking', id: 'BK-1' }, reason: '<img src=x onerror="window.__xss=1">' });
  const P = await newPage(B, S); await openWallet(P); await P.page.click('#w3tab-history'); await P.page.waitForSelector('.w3-tx');
  eq(await page_count(P.page, '.w3-tx'), 25, 'first page 25'); ok(/25 of 25/.test(await txt(P.page, '#w3-count')), await txt(P.page, '#w3-count'));
  await P.page.click('#w3-more'); await P.page.waitForFunction(() => document.querySelectorAll('.w3-tx').length === 31); eq(await page_count(P.page, '#w3-more:visible'), 0, 'no more button at the end'); ok(/End of the list/.test(await P.page.locator('.w3-hist-main').innerText()));
  await P.page.selectOption('#w3-f-kind', 'debit'); eq(await page_count(P.page, '.w3-tx'), 1, 'debit filter'); await P.page.selectOption('#w3-f-kind', ''); await P.page.selectOption('#w3-f-dir', 'out'); eq(await page_count(P.page, '.w3-tx'), 1, 'out filter');
  await P.page.selectOption('#w3-f-dir', 'in'); eq(await page_count(P.page, '.w3-tx'), 30, 'in filter'); await P.page.fill('#w3-f-from', '2099-01-01'); await P.page.dispatchEvent('#w3-f-from', 'change'); ok(/No transactions match/.test(await P.page.locator('.w3-hist-main').innerText()), 'future date => none');
  await P.page.click('.w3-filters .ghost2'); eq(await page_count(P.page, '.w3-tx'), 31, 'filters cleared');
  await P.page.locator('.w3-tx[data-kind=debit] .w3-detail-btn').click(); await P.page.waitForSelector('.w3-detail'); const d = await txt(P.page, '.w3-detail');
  ok(/booking: BK-1/.test(d) && /Debit/.test(d) && /500/.test(d) && /Sandbox/.test(d), d); ok(await P.page.locator('.w3-hist-main').isHidden(), 'list hidden while in details');
  eq(await P.page.evaluate(() => window.__xss), undefined, 'no script ran'); eq(await page_count(P.page, '.w3-detail img'), 0, 'no injected element');
  await P.page.click('.w3-back-btn'); ok(await P.page.locator('.w3-hist-main').isVisible(), 'back to the list'); eq(P.errors, []); await P.ctx.close();
}, {});

test('reservations tab: active reservations from the server with remaining / captured / expiry', async (S, B) => {
  const a = await seed(S, 1, 50000); const r = await a.post('wallet/reserve', { customerNo: S.alice.customer_no, amountToman: 20000, reference: { type: 'booking', id: 'BK-77' } }); eq(r.status, 200, JSON.stringify(r.j));
  await a.post('wallet/capture', { reservationId: r.j.reservation.id, amountToman: 5000 });
  const P = await newPage(B, S); await openWallet(P); eq(await balance(P.page, 'reserved'), '15000'); await P.page.click('#w3tab-res'); await P.page.waitForSelector('.w3-res'); const c = await txt(P.page, '.w3-res');
  ok(/20,000/.test(c) && /15,000/.test(c) && /5,000/.test(c) && /BK-77/.test(c) && /Active/.test(c), c); eq(P.errors, []); await P.ctx.close();
});

test('payment methods: sandbox available; Iranian cards, Toman Cash and manual transfer clearly NOT available; no card/bank input anywhere', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); await P.page.click('#w3tab-pay'); await P.page.waitForSelector('.w3-pm');
  eq(await page_count(P.page, '.w3-pm'), 4); for (const id of ['cards', 'tomancash', 'bank']) { const c = P.page.locator('[data-method=' + id + ']'); eq(await c.getAttribute('aria-disabled'), 'true', id + ' disabled'); ok(/not connected|planned/i.test(await c.innerText()), id + ' label: ' + await c.innerText()); }
  eq(await page_count(P.page, '#w3pane-pay input, #w3pane-pay textarea, #w3pane-pay form'), 0, 'no inputs in the payment pane'); ok(/not active/i.test(await txt(P.page, '#w3pane-pay .note')), 'real payments not active note'); await P.ctx.close();
});

test('exchange-rate feature is preserved and SEPARATE from the wallet balance; other services still open', async (S, B) => {
  const a = await seed(S, 1, 12345); const P = await newPage(B, S); await openWallet(P); eq(await balance(P.page, 'available'), '12345');
  await P.page.click('#w3seg-rates'); await P.page.waitForSelector('.wbal .wc'); ok(/separate from your toman wallet/i.test(await txt(P.page, '.w3-rate-note')), 'separation note');
  eq(await page_count(P.page, '.w3-bal'), 0, 'no real balances inside the rates tab'); ok(await page_count(P.page, '.wtab') >= 3, 'rates / exchange / fund tabs'); ok(!(await P.page.locator('.wbal').innerText()).includes('12,345'), 'real balance not mixed into demo balances');
  await P.page.click('#w3seg-mine'); await P.page.waitForSelector('.w3-bal'); eq(await balance(P.page, 'available'), '12345');
  for (const h of ['#/home', '#/s/flight', '#/s/hotel', '#/s/snapp', '#/s/topup', '#/s/rates', '#/offers', '#/bookings', '#/profile']) { await P.page.goto(H.PAGES_URL + h); await P.page.waitForSelector('#view > *'); ok((await P.page.locator('#view').innerText()).trim().length > 20, 'page renders: ' + h); }
  eq(P.errors, [], 'no errors across the pages'); await P.ctx.close();
});

test('white screen protection: failing / missing / broken scripts never blank the page (normal and storage-blocked)', async (S, B) => {
  // 1) wallet-me.js missing: the site behaves as before (rates preview only)
  let ctx = await B.newContext({ viewport: { width: 420, height: 900 } }); await H.emulateDeployment(ctx, S, H.makeFaults());
  await ctx.route(H.PAGES_ORIGIN + '/miri-iran-v6/js/wallet-me.js', r => r.fulfill({ status: 404, body: 'x' })); let page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto(H.PAGES_URL + '#/s/wallet'); await page.waitForSelector('.wbal'); ok(await page.locator('#view').innerText() !== '', 'rates preview still shown'); ok(await page.locator('.w3-seg').count() === 0, 'no switch without the new script'); await ctx.close();
  // 2) wallet-me.js throws while mounting: a small error card, navigation still works
  ctx = await B.newContext({ viewport: { width: 420, height: 900 } }); await H.emulateDeployment(ctx, S, H.makeFaults());
  await ctx.route(H.PAGES_ORIGIN + '/miri-iran-v6/js/wallet-me.js', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.WalletMe={mount(){throw new Error("boom")}};' }));
  page = await ctx.newPage(); await page.goto(H.PAGES_URL + '#/s/wallet'); await page.waitForSelector('.w3-crash'); ok(/could not be shown|تعذّر/.test(await page.locator('.w3-crash').innerText()), 'crash card'); ok(await page.locator('.navbar a').count() >= 5, 'navigation still present');
  await page.click('#w3seg-rates'); await page.waitForSelector('.wbal'); await page.goto(H.PAGES_URL + '#/home'); await page.waitForSelector('.hero'); await ctx.close();
  // 3) the page itself throws in a view: route() boundary
  ctx = await B.newContext({ viewport: { width: 420, height: 900 } }); await H.emulateDeployment(ctx, S, H.makeFaults());
  await ctx.route(H.PAGES_ORIGIN + '/miri-iran-v6/js/views.js', async r => { const real = fs.readFileSync(path.join(H.ROOT, 'js/views.js'), 'utf8'); await r.fulfill({ status: 200, contentType: 'text/javascript', body: real.replace("function offers(root) {", "function offers(root) { throw new Error('view exploded'); ") }); });
  page = await ctx.newPage(); await page.goto(H.PAGES_URL + '#/offers'); await page.waitForSelector('.w3-crash'); ok((await page.locator('#view').innerText()).length > 10, 'route boundary shows a card, not a blank page'); await page.click('.w3-crash a'); await page.waitForSelector('.hero'); await ctx.close();
  // 4) translations of the wallet failed to load: no crash
  ctx = await B.newContext({ viewport: { width: 420, height: 900 } }); await H.emulateDeployment(ctx, S, H.makeFaults()); await ctx.addInitScript(tok => sessionStorage.setItem('mi_session', tok), S.tokA);
  await ctx.route(H.PAGES_ORIGIN + '/miri-iran-v6/js/i18n8.js', r => r.fulfill({ status: 404, body: 'x' })); page = await ctx.newPage(); await page.goto(H.PAGES_URL + '#/s/wallet'); await page.waitForSelector('.w3-bal'); ok((await page.locator('#view').innerText()).length > 50, 'renders with missing translations (key names shown)'); await ctx.close();
  eq(errs.filter(e => !/boom|exploded/.test(e)), [], 'no unexpected errors');
});

test('private / incognito-like browsing: storage blocked, no crypto.randomUUID, no crypto at all -> still works; money still moves once', async (S, B) => {
  const blockStorage = () => { const thrower = () => { throw new DOMException('blocked', 'SecurityError'); }; for (const n of ['localStorage', 'sessionStorage']) Object.defineProperty(window, n, { get: thrower, configurable: true }); };
  let P = await newPage(B, S, { token: null, init: blockStorage }); await openWallet(P); ok(await page_count(P.page, '.w3-gate') === 1, 'gate shown with all storage blocked'); eq(P.errors, [], 'no errors with blocked storage'); ok((await P.page.locator('#view').innerText()).length > 20); await P.ctx.close();
  // storage works for the token but crypto.randomUUID is gone, and Storage for the pending record is a quota-error throwing object
  P = await newPage(B, S, { init: () => { try { Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true }); } catch (e) { crypto.randomUUID = undefined; } const orig = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('mi_w3_pending')) throw new DOMException('quota', 'QuotaExceededError'); return orig.call(this, k, v); }; } });
  await openWallet(P); await deposit(P.page, 2500); await P.page.waitForSelector('.w3-receipt'); eq(S.F.st.txs.length, 1); ok(/^w3-[A-Za-z0-9-]+$/.test(JSON.parse(P.posts[0].body).idempotencyKey.split('-').slice(0, 2).join('-') + ''), 'fallback key'); eq(P.errors, []); await P.ctx.close();
  P = await newPage(B, S, { init: () => { Object.defineProperty(window, 'crypto', { value: undefined, configurable: true }); } }); await openWallet(P); await deposit(P.page, 2600); await P.page.waitForSelector('.w3-receipt'); eq(S.F.st.txs.length, 2, 'works even without window.crypto'); eq(P.errors, []); await P.ctx.close();
});

test('cold start (Render waking up): slow answer shows the waking message, then the wallet; network failure shows retry', async (S, B) => {
  let P = await newPage(B, S); P.faults.add(/^GET \/api\/wallet\/me$/, 'delay', 1, { ms: 3800 }); const go = P.page.goto(H.PAGES_URL + '#/s/wallet'); await P.page.waitForSelector('.w3 .muted[aria-live]'); await P.page.waitForFunction(() => /waking up/i.test(document.querySelector('.w3').innerText), null, { timeout: 8000 }); await go; await P.page.waitForSelector('.w3-bal', { timeout: 10000 }); eq(P.errors, []); await P.ctx.close();
  P = await newPage(B, S); P.faults.add(/^GET \/api\/wallet\/me$/, 'drop-before', 3); await openWallet(P); await P.page.waitForSelector('.w3 .err', { timeout: 15000 }); ok(/Could not reach the server/.test(await txt(P.page, '.w3')), 'network message'); await P.page.click('.w3 .cta'); await P.page.waitForSelector('.w3-bal'); eq(P.errors, []); await P.ctx.close();
});

test('languages, RTL/LTR, themes, mobile and desktop: direction, translated texts, no horizontal scroll, readable contrast change', async (S, B) => {
  await seed(S, 3, 5000);
  for (const [lang, dir, word] of [['ar', 'rtl', 'محفظتي'], ['fa', 'rtl', 'کیف پول من'], ['en', 'ltr', 'My wallet']]) for (const theme of ['light', 'dark']) for (const [vw, vh] of [[360, 740], [1280, 900]]) {
    const P = await newPage(B, S, { lang, theme, viewport: { width: vw, height: vh }, scheme: theme }); await openWallet(P); await P.page.waitForSelector('.w3-bal');
    const info = await P.page.evaluate(() => ({ dir: document.documentElement.dir, lang: document.documentElement.lang, theme: document.documentElement.dataset.theme, over: document.documentElement.scrollWidth - window.innerWidth, bg: getComputedStyle(document.body).backgroundColor, card: getComputedStyle(document.querySelector('.w3-bal')).backgroundColor, text: document.querySelector('#view').innerText }));
    const tag = lang + '/' + theme + '/' + vw; eq(info.dir, dir, tag + ' dir'); eq(info.lang, lang); eq(info.theme, theme, tag + ' theme'); ok(info.over <= 1, tag + ' no horizontal scroll (overflow ' + info.over + ')'); ok(info.text.includes(word), tag + ' translated: ' + word);
    ok(theme === 'dark' ? /^rgb\((\d+), (\d+), (\d+)\)$/.exec(info.bg).slice(1).every(x => +x < 90) : /^rgb\((\d+), (\d+), (\d+)\)$/.exec(info.bg).slice(1).every(x => +x > 200), tag + ' background ' + info.bg);
    await P.page.click('#w3tab-history'); await P.page.waitForSelector('.w3-tx'); const over2 = await P.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); ok(over2 <= 1, tag + ' history no horizontal scroll');
    ok(!/w3_[a-zA-Z_]+/.test(await P.page.locator('#view').innerText()), tag + ' no raw translation keys on screen'); eq(P.errors, [], tag + ' errors');
    if (SHOTS && vw === 360 || SHOTS && theme === 'dark' && lang === 'ar') await P.page.screenshot({ path: path.join(SHOTS, 'customer-' + tag.replace(/\//g, '-') + '-' + (vw < 500 ? 'mobile' : 'desktop') + '.png') });
    await P.ctx.close();
  }
});

test('language switch while on the wallet re-renders in the new language and keeps working; keyboard: tabs by arrows, dialog focus trap', async (S, B) => {
  const P = await newPage(B, S, { lang: 'en' }); await openWallet(P); await P.page.selectOption('#lang', 'fa'); await P.page.waitForSelector('text=کیف پول من'); eq(await P.page.evaluate(() => document.documentElement.dir), 'rtl'); ok(/تومان/.test(await txt(P.page, '.w3-unit')), 'toman in Persian');
  await P.page.selectOption('#lang', 'en'); await P.page.waitForSelector('text=My wallet'); await P.page.focus('#w3tab-add'); await P.page.keyboard.press('ArrowRight'); eq(await P.page.getAttribute('#w3tab-history', 'aria-selected'), 'true', 'arrow key moves to the next tab (LTR)');
  await P.page.click('#w3tab-add'); await P.page.fill('#w3-amount', '1000'); await P.page.click('#w3-go-deposit'); await P.page.waitForSelector('.w3-modal'); await P.page.keyboard.press('Tab'); await P.page.keyboard.press('Tab'); await P.page.keyboard.press('Tab');
  ok(await P.page.evaluate(() => !!document.activeElement.closest('.w3-modal')), 'focus stays inside the dialog'); await P.page.keyboard.press('Escape'); eq(S.F.st.txs.length, 0); eq(P.errors, []); await P.ctx.close();
});

test('security: wrong-origin page cannot read the wallet (CORS), token never goes to another host, no secrets in storage', async (S, B) => {
  const P = await newPage(B, S); await openWallet(P); const stored = await P.page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])); ok(!/Toman|balance|password/i.test(stored), 'no money data in browser storage: ' + stored);
  const r = await fetch(S.base + '/api/wallet/me', { headers: { Origin: 'https://evil.example', Authorization: 'Bearer ' + S.tokA } }); eq(r.headers.get('access-control-allow-origin'), null, 'evil origin gets no CORS header');
  const hosts = new Set(); P.page.on('request', q => hosts.add(new URL(q.url()).host)); await P.page.click('#w3tab-history'); await P.page.waitForTimeout(300); ok([...hosts].every(h => /^(hussein39993\.github\.io|miri-iran-v6\.onrender\.com)$/.test(h)), 'only the two allowed hosts: ' + [...hosts]); await P.ctx.close();
});

// =============================== runner ===============================
(async () => {
  const browser = await chromium.launch(); const only = process.env.ONLY;
  for (const t of results) {
    if (only && !t.name.includes(only)) continue;
    const S = await H.boot(t.bootOpts || {}); const t0 = Date.now();
    try { await t.fn(S, browser); console.log('PASS  ' + t.name + ' (' + (Date.now() - t0) + ' ms)'); }
    catch (e) { failed++; console.log('FAIL  ' + t.name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 3).join('\n      ')); }
    await S.close();
  }
  await browser.close();
  const v = browser.version();
  console.log('\n' + (results.length - failed) + ' tests passed, ' + failed + ' failed; ' + total + ' assertions (Chromium ' + v + ', real backend code + in-memory DB emulation, SQL not executed)');
  process.exit(failed ? 1 : 0);
})();
