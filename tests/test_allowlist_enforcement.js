'use strict';
// Allowlist expansion enforcement: the static/admin file allowlists may not grow silently, and no source, secret or data file is ever served.
const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const ADMIN_UI_DOCUMENTED = ['/admin', '/admin/', '/admin/app.js', '/admin/admin.css', '/admin/wallets.js', '/admin/wallet-core.js'];
const STATIC_OK_DOCUMENTED = String.raw`/^\/(index\.html|styles\.css|wallet\.css|js\/[A-Za-z0-9_.-]+\.js)$/`;
const NEVER = ['/.env', '/.env.example', '/package.json', '/package-lock.json', '/server/app.js', '/server/config.js', '/server/wallet/auth.js', '/server/db/pool.js',
  '/r532-preview/server.cjs', '/tools/provision-admin.js', '/docs/RESUME-R6.md', '/.git/config', '/js/../server/config.js', '/js/%2e%2e/server/config.js', '/%2e%2e/package.json',
  '/admin/admin-wallets.js', '/admin/handler.js', '/admin/auth.js', '/admin/store.js', '/admin/../auth.js', '/tests/fixtures/part1-manifest.json'];

test('admin UI allowlist is exactly the documented set (no expansion)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server/wallet/handler.js'), 'utf8'), block = src.slice(src.indexOf('const UI_FILES'), src.indexOf('const UI_HEADERS'));
  const keys = [...block.matchAll(/'(\/admin[^']*)':\s*\[/g)].map(m => m[1]);
  assert.deepEqual(keys.sort(), ADMIN_UI_DOCUMENTED.slice().sort());
});
test('server static allowlist regex is exactly the documented one (no expansion)', () => {
  const m = fs.readFileSync(path.join(ROOT, 'server/app.js'), 'utf8').match(/const STATIC_OK = (\/.*\/);/); assert.ok(m); assert.equal(m[1], STATIC_OK_DOCUMENTED);
});

let servers = [];
async function start(candidate) {
  const { createApp } = require('../server/app'), { loadConfig } = require('../server/config');
  const cfg = { ...loadConfig({}), serveStatic: true, rateLimitPerMin: 10000 }, app = createApp(cfg, { candidate, logger: { info() {}, warn() {}, error() {} }, trustProxy: false });
  const s = http.createServer(app.handler); await new Promise(r => s.listen(0, '127.0.0.1', r)); servers.push(s); return 'http://127.0.0.1:' + s.address().port;
}
// raw request: fetch() would normalise ".." away before sending
const raw = (base, p) => new Promise((ok, no) => { const u = new URL(base); const rq = http.request({ host: u.hostname, port: u.port, path: p, method: 'GET' }, r => { r.resume(); r.on('end', () => ok(r.statusCode)); }); rq.on('error', no); rq.end(); });
after(() => servers.forEach(s => s.close()));
for (const candidate of [false, true]) test((candidate ? 'candidate' : 'standard') + ' server never serves source, secrets, data or traversal paths', async () => {
  const base = await start(candidate);
  for (const p of NEVER) { const code = await raw(base, p); assert.ok(code === 404 || code === 400, p + ' -> ' + code); }
  for (const p of ADMIN_UI_DOCUMENTED) assert.equal(await raw(base, p), 200, p);
});
