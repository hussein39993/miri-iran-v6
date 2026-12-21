'use strict';
// R7.0 real e-mail delivery: config checks, provider payloads (Brevo/Resend), only NEW committed outbox rows, retries, no secrets in logs.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { createMailDelivery, mailProblems, parseFrom } = require('../server/customers/mail-delivery');
const { loadAccountsConfig } = require('../server/customers/config');
const KEY = 'xkeysib-test-0123456789abcdefABCDEF';
function fakeDb(rows) { return { rows, async query(sql, a) { if (/max\(id\)/.test(sql)) return { rows: [{ m: rows.length ? Math.max(...rows.map(r => r.id)) : 0 }] }; return { rows: rows.filter(r => r.id > a[0]).sort((x, y) => x.id - y.id).slice(0, a[1]) }; } }; }
test('configuration: sandbox stays default; providers need key, verified sender and https links', () => {
  assert.deepEqual(mailProblems({}), []);
  assert.ok(mailProblems({ MAIL_DELIVERY: 'smtp' }).length);
  assert.ok(mailProblems({ MAIL_DELIVERY: 'brevo', MAIL_API_KEY: 'short', MAIL_FROM: 'x', FRONTEND_URL: 'http://a' }).length >= 3);
  assert.deepEqual(mailProblems({ MAIL_DELIVERY: 'brevo', MAIL_API_KEY: KEY, MAIL_FROM: 'Miri Iran <no-reply@example.com>', FRONTEND_URL: 'https://miri-iran-v6.onrender.com/' }), []);
  assert.deepEqual(parseFrom('Miri Iran <a@b.io>'), { name: 'Miri Iran', email: 'a@b.io' }); assert.equal(parseFrom('bad'), null);
  const base = { DATABASE_URL: 'postgres://u:p@h/db', SESSION_PEPPER: 'a'.repeat(64), WALLET_ENV: 'sandbox', FRONTEND_URL: 'https://miri-iran-v6.onrender.com/' };
  // MAIL_MODE stays "sandbox" (the protected Stage 3 config is unchanged); MAIL_DELIVERY only adds the sender worker
  assert.equal(loadAccountsConfig({ ...base, MAIL_DELIVERY: 'resend' }).configured, true);
  assert.equal(createMailDelivery({ db: {}, env: { MAIL_DELIVERY: 'off' } }), null);
  assert.throws(() => createMailDelivery({ db: {}, env: { ...base, MAIL_DELIVERY: 'resend' } }), /misconfigured/, 'fail closed without key/sender');
});
test('delivery: sends only rows created after start, in order, provider-specific payload; transient errors retry; logs carry no address/link/key', async () => {
  const rows = [{ id: 1, to_email: 'old@example.com', template: 'verify', subject: 'old', body: 'old link' }], calls = [], logs = [];
  let fail = 0;
  const fetchImpl = async (url, o) => { calls.push({ url, o }); if (fail > 0) { fail--; return { status: 503 }; } return { status: 201 }; };
  const d = createMailDelivery({ db: fakeDb(rows), env: { MAIL_DELIVERY: 'brevo', MAIL_API_KEY: KEY, MAIL_FROM: 'Miri Iran <no-reply@example.com>', FRONTEND_URL: 'https://x.test/' }, fetchImpl, logger: { warn: (m, x) => logs.push(JSON.stringify([m, x])) } });
  await d.tick(); assert.equal(calls.length, 0, 'old sandbox mail is never sent');
  rows.push({ id: 2, to_email: 'new@example.com', template: 'verify', subject: 'Activate', body: 'Open https://x.test/#/verify/TOKEN' }, { id: 3, to_email: 'b@example.com', template: 'reset', subject: 'Reset', body: 'link' });
  fail = 1; await d.tick(); assert.equal(calls.length, 1); assert.equal(d.stats.failed, 1, 'transient failure, nothing skipped');
  await d.tick(); assert.equal(calls.length, 3); assert.equal(d.stats.sent, 2);
  const b = JSON.parse(calls[1].o.body); assert.equal(calls[1].url, 'https://api.brevo.com/v3/smtp/email'); assert.equal(calls[1].o.headers['api-key'], KEY);
  assert.deepEqual(b.to, [{ email: 'new@example.com' }]); assert.deepEqual(b.sender, { email: 'no-reply@example.com', name: 'Miri Iran' }); assert.equal(b.subject, 'Activate');
  await d.tick(); assert.equal(calls.length, 3, 'not sent twice');
  assert.ok(!logs.join().includes('new@example.com') && !logs.join().includes('TOKEN') && !logs.join().includes(KEY));
  const r = createMailDelivery({ db: fakeDb([]), env: { MAIL_DELIVERY: 'resend', MAIL_API_KEY: 're_' + 'b'.repeat(30), MAIL_FROM: 'no-reply@example.com', FRONTEND_URL: 'https://x.test/' }, fetchImpl });
  await r.tick(); r.tick; assert.equal(createMailDelivery({ db: fakeDb([]), env: {} }), null, 'sandbox: no worker');
});
