'use strict';
// R7.0 payment gateway port: signed callbacks, replay window, amount/ref match, no real gateway possible.
const { test } = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const { SandboxGateway, GatewayPort } = require('../server/payments/gateway-port');
const { loadLedgerConfig } = require('../server/ledger/config');
test('sandbox gateway: only correctly signed, fresh, matching callbacks are accepted', async () => {
  let t = Date.now(); const g = new SandboxGateway({ secret: crypto.randomBytes(32).toString('hex'), now: () => t });
  const p = await g.createPayment({ intentId: crypto.randomUUID(), amountToman: 500000, returnUrl: 'https://example.test/' });
  assert.match(p.providerRef, /^SBX-/);
  const cb = g.callbackFor(p.providerRef, 'succeeded'), v = g.verifyCallback(cb); assert.equal(v.valid, true); assert.equal(v.amountToman, 500000);
  assert.equal(g.verifyCallback({ ...cb, rawBody: cb.rawBody.replace('500000', '900000') }).valid, false, 'tampered amount');
  assert.equal(g.verifyCallback({ headers: { ...cb.headers, 'x-sandbox-signature': '0'.repeat(64) }, rawBody: cb.rawBody }).valid, false, 'bad signature');
  t += 10 * 60000; assert.equal(g.verifyCallback(cb).valid, false, 'stale callback (replay outside the window)');
  assert.equal((await g.queryPayment(p.providerRef)).status, 'succeeded'); assert.equal((await g.queryPayment('SBX-x')).status, 'not_found');
  await assert.rejects(new GatewayPort().createPayment({}), /NOT_SUPPORTED/);
});
test('no real gateway can be configured', () => {
  assert.ok(loadLedgerConfig({ WALLET_ENV: 'sandbox', WALLET_PAYMENT_PROVIDER: 'tomancash' }).problems.length > 0);
  assert.ok(loadLedgerConfig({ WALLET_ENV: 'live' }).problems.length > 0);
});
