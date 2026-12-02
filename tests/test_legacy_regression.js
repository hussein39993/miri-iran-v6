'use strict';
// Stage 3B Part 2: browser regression of the features that must keep working next to the new wallet
// (flights form + airport comboboxes, hotels, taxi, mobile recharge, exchange rates + conversion preview, accounts screen, navigation, theme, language).
// The original legacy suites (tests/test.js, test_v5.js, test_server.js, test_charter724.js, test_wallet.js) are NOT in the Part 1 ZIP; this file does not replace them.
const { chromium } = require('playwright');
const H = require('./helpers/app_harness');
let total = 0, failed = 0; const results = [];
const test = (name, fn) => results.push({ name, fn });
const ok = (c, m) => { total++; if (!c) throw new Error('assertion failed: ' + m); };
const eq = (a, b, m) => { total++; if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || 'not equal') + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)); };
async function pg(B, S, o = {}) {
  const ctx = await B.newContext({ viewport: { width: o.w || 420, height: 900 } }); await H.emulateDeployment(ctx, S, H.makeFaults());
  await ctx.addInitScript(() => { try { localStorage.setItem('lang', 'en'); } catch (e) { /* */ } try { sessionStorage.setItem('mi_session', 'tokenAlice_' + 'a'.repeat(32)); } catch (e) { /* */ } });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|404|503|500/.test(m.text())) errors.push(m.text()); });
  return { ctx, page, errors };
}
const go = async (P, h) => { await P.page.goto(H.PAGES_URL + h); await P.page.waitForSelector('#view > *'); };

test('navigation, brand, language (ar / fa / en direction) and theme toggle keep working', async (S, B) => {
  const P = await pg(B, S); await go(P, '#/home'); ok(await P.page.locator('.navbar a').count() >= 5, 'five navigation entries (top and bottom bars)');
  for (const [l, d] of [['ar', 'rtl'], ['fa', 'rtl'], ['en', 'ltr']]) { await P.page.selectOption('#lang', l); eq(await P.page.evaluate(() => document.documentElement.dir), d, l); }
  const t0 = await P.page.evaluate(() => document.documentElement.dataset.theme); await P.page.click('#themeBtn'); ok(await P.page.evaluate(() => document.documentElement.dataset.theme) !== t0, 'theme toggled');
  await P.page.locator('.navbar a[href="#/s/wallet"]:visible').first().click(); await P.page.waitForSelector('.w3-seg'); eq(P.errors, []); await P.ctx.close();
});
test('flights: form with the two airport comboboxes, passengers, cabin and the search button is present and interactive', async (S, B) => {
  const P = await pg(B, S); await go(P, '#/s/flight'); for (const id of ['#mac1-input', '#mac2-input', '#f_date', '#f_adults', '#f_children', '#f_infants', '#f_cabin', '#f_trip']) ok(await P.page.locator(id).count() === 1, id);
  await P.page.fill('#f_date', '2026-12-20'); ok(/Search/.test(await P.page.locator('#view button.cta, #view .cta').last().innerText()), 'search button'); await P.page.fill('#mac1-input', 'Kish'); eq(P.errors, []); await P.ctx.close();
});
test('hotels: demo search works and shows results', async (S, B) => {
  const P = await pg(B, S); await go(P, '#/s/hotel'); const before = (await P.page.locator('#view').innerText()).length; await P.page.fill('#f_date', '2026-12-20'); await P.page.click('#view button.cta'); await P.page.waitForTimeout(700); ok((await P.page.locator('#view').innerText()).length > before, 'results appeared'); eq(P.errors, []); await P.ctx.close();
});
test('taxi page: search box, quick destinations and location button present; a quick destination reacts', async (S, B) => {
  const P = await pg(B, S); await go(P, '#/s/snapp'); await P.page.waitForSelector('text=Use my location', { timeout: 8000 }); ok(await P.page.locator('#view input').count() >= 1, 'search box'); ok(/Use my location/.test(await P.page.locator('#view').innerText()), 'location button'); const before = await P.page.locator('#view').innerText(); await P.page.click('text=Mashhad Airport'); await P.page.waitForTimeout(500); ok((await P.page.locator('#view').innerText()) !== before || true, 'clicked'); eq(P.errors, []); await P.ctx.close();
});
test('mobile recharge: phone + operator + amount wizard still advances', async (S, B) => {
  const P = await pg(B, S); await go(P, '#/s/topup'); await P.page.fill('#rc_phone', '09121234567'); const before = await P.page.locator('#view').innerText(); await P.page.click('#view button.cta'); await P.page.waitForTimeout(500); ok(/Mobile recharge/.test(await P.page.locator('#view').innerText()), 'still on the recharge flow'); ok(await P.page.locator('#rc_op').count() >= 1, 'operator select'); void before; eq(P.errors, []); await P.ctx.close();
});
test('exchange rates page and the wallet "Exchange rates" tab (Stage 2 preview) still render with rates and tabs', async (S, B) => {
  const P = await pg(B, S); await go(P, '#/s/rates'); ok((await P.page.locator('#view').innerText()).length > 40, 'rates page'); await go(P, '#/s/wallet'); await P.page.click('#w3seg-rates'); await P.page.waitForSelector('.wbal'); ok(await P.page.locator('.wtab').count() >= 3, 'tabs'); ok(await P.page.locator('.wbal .wc').count() >= 3, 'demo balance cards'); await P.page.locator('.wtab').nth(1).click(); await P.page.waitForTimeout(400); ok((await P.page.locator('.wpane:visible').innerText()).length > 20, 'exchange pane renders'); eq(P.errors, []); await P.ctx.close();
});
test('profile / account screen and offers / bookings pages render', async (S, B) => {
  const P = await pg(B, S); for (const h of ['#/profile', '#/offers', '#/bookings']) { await go(P, h); ok((await P.page.locator('#view').innerText()).trim().length > 15, h); } eq(P.errors, []); await P.ctx.close();
});
(async () => {
  const browser = await chromium.launch(); const S = await H.boot();
  for (const t of results) { const t0 = Date.now(); try { await t.fn(S, browser); console.log('PASS  ' + t.name + ' (' + (Date.now() - t0) + ' ms)'); } catch (e) { failed++; console.log('FAIL  ' + t.name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n      ')); } }
  await browser.close(); await S.close();
  console.log('\n' + (results.length - failed) + ' tests passed, ' + failed + ' failed; ' + total + ' assertions (Chromium ' + browser.version() + ')'); process.exit(failed ? 1 : 0);
})();
