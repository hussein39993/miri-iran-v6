'use strict';
// CP4-B: administrator exchange-rate confirmation through the REAL admin HTTP endpoint (login -> preview/publish).
const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { createWalletHandler } = require('../server/wallet/handler'), { hashPassword } = require('../server/wallet/auth'), { memoryStore } = require('../server/wallet/store');
let server, base, cookie;
const user = 'rates-owner', pass = 'a-long-rates-test-password-42';
const H = extra => ({ 'content-type': 'application/json', 'x-miri-admin': '1', ...(cookie ? { cookie } : {}), ...extra });
const post = async (p, body) => { const r = await fetch(base + p, { method: 'POST', headers: H(), body: JSON.stringify(body) }); return { status: r.status, body: await r.json(), setCookie: r.headers.get('set-cookie') }; };
const rates = { buyIQD: '145000', sellIQD: '146000', buyIRT: '10000000', sellIRT: '10100000', fundingPct: '0', exchangePct: '0', minUSD: '1', maxUSD: '10000', validHours: '24' };
const big = { ...rates, buyIQD: '175000', sellIQD: '176000' }, small = { ...rates, buyIQD: '146000', sellIQD: '147000' };
before(async () => {
  const wallet = createWalletHandler({ env: { WALLET_ADMIN_USER: user, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(pass), WALLET_ADMIN_SECRET: 's'.repeat(48) }, store: memoryStore(), logger: {} });
  server = http.createServer(async (req, res) => {
    const json = (r, code, b) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(b)); };
    const readJson = rq => new Promise(ok => { let d = ''; rq.on('data', c => d += c); rq.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch (_) { ok(null); } }); });
    try { if (!(await wallet.handle(req, res, { json, readJson, ip: '127.0.0.1' }))) json(res, 404, {}); }
    catch (e) { json(res, e.status || 500, { error: { code: e.code || 'X', fields: e.fields } }); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  const l = await post('/api/admin/login', { username: user, password: pass }); assert.equal(l.status, 200); cookie = l.setCookie.split(';')[0];
  assert.equal((await post('/api/admin/rates', rates)).status, 200, 'first publication');
});
after(() => server && server.close());
test('large change without confirmation -> 400 largeChange', async () => {
  const r = await post('/api/admin/rates', big); assert.equal(r.status, 400); assert.ok(r.body.error.fields.some(f => f.code === 'largeChange'));
});
for (const v of ['yes', 'true', 1, 'false', null, {}, []]) test('confirmLargeChange=' + JSON.stringify(v) + ' is rejected as invalid (even for a small change)', async () => {
  for (const body of [{ ...big, confirmLargeChange: v }, { ...small, confirmLargeChange: v }]) {
    const r = await post('/api/admin/rates', body); assert.equal(r.status, 400); assert.deepEqual(r.body.error.fields, [{ field: 'confirmLargeChange', code: 'invalid' }]);
  }
});
test('confirmLargeChange=false on a large change -> still 400 largeChange', async () => {
  const r = await post('/api/admin/rates', { ...big, confirmLargeChange: false }); assert.equal(r.status, 400); assert.ok(r.body.error.fields.some(f => f.code === 'largeChange'));
});
test('literal true publishes the large change; a small change needs no confirmation', async () => {
  assert.equal((await post('/api/admin/rates', { ...big, confirmLargeChange: true })).status, 200);
  assert.equal((await post('/api/admin/rates', { ...big, buyIQD: '175500', sellIQD: '176500' })).status, 200);
});
test('existing rules preserved: buy above sell is still refused even with confirmation', async () => {
  const r = await post('/api/admin/rates', { ...big, buyIQD: '180000', sellIQD: '176000', confirmLargeChange: true }); assert.equal(r.status, 400); assert.ok(r.body.error.fields.some(f => f.code === 'buyAboveSell'));
});
