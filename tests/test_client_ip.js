'use strict';
// R6.2 security: a client-supplied X-Forwarded-For must not choose the IP used for login lockout and rate limiting.
const { test } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { clientIpFrom } = require('../server/lib/client-ip');

test('behind Render: Cloudflare CF-Connecting-IP wins over a (possibly client-supplied) True-Client-IP and any X-Forwarded-For', () => {
  assert.equal(clientIpFrom({ 'cf-connecting-ip': '198.51.100.8', 'true-client-ip': '6.6.6.6', 'x-forwarded-for': '9.9.9.9' }, '10.0.0.5', true), '198.51.100.8');
  assert.equal(clientIpFrom({ 'true-client-ip': '198.51.100.7', 'x-forwarded-for': '1.1.1.1, 198.51.100.7' }, '10.0.0.5', true), '198.51.100.7');
});
test('behind Render without Cloudflare headers: the LAST X-Forwarded-For entry, never the spoofable first one', () => {
  assert.equal(clientIpFrom({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }, '10.0.0.5', true), '203.0.113.9');
});
test('invalid header values fall back to the socket address; no proxy trust ignores all headers', () => {
  assert.equal(clientIpFrom({ 'true-client-ip': 'evil<script>', 'x-forwarded-for': 'not an ip' }, '10.0.0.5', true), '10.0.0.5');
  assert.equal(clientIpFrom({ 'true-client-ip': '198.51.100.7', 'x-forwarded-for': '6.6.6.6' }, '127.0.0.1', false), '127.0.0.1');
});
test('admin lockout cannot be bypassed by rotating a fake first X-Forwarded-For entry', async () => {
  const { hashPassword } = require('../server/wallet/auth');
  const { createApp } = require('../server/app'), { loadConfig } = require('../server/config');
  process.env.WALLET_ADMIN_USER = 'owner-qa'; process.env.WALLET_ADMIN_PASSWORD_HASH = await hashPassword('a-strong-test-password-123');
  process.env.WALLET_ADMIN_SECRET = 'x'.repeat(48);
  const { handler } = createApp(loadConfig({}), { trustProxy: true, logger: { info() {}, warn() {}, error() {} } });
  const srv = http.createServer(handler); await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  const attempt = i => fetch('http://127.0.0.1:' + port + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-miri-admin': '1',
    'cf-connecting-ip': '203.0.113.50', 'true-client-ip': '10.8.' + i + '.1', 'x-forwarded-for': '10.9.' + i + '.1, 203.0.113.50' }, body: JSON.stringify({ username: 'owner-qa', password: 'wrong-' + i }) }).then(r => r.status);
  try {
    const codes = []; for (let i = 0; i < 7; i++) codes.push(await attempt(i));
    assert.deepEqual(codes.slice(0, 5), [401, 401, 401, 401, 401]); assert.equal(codes[5], 429, JSON.stringify(codes)); assert.equal(codes[6], 429);
  } finally { srv.close(); }
});
