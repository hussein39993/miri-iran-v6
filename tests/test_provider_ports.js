'use strict';
// R7.0: every external connection has a port (contract) and a sandbox adapter, so a real supplier is ONE new adapter file.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { TaxiProviderPort, MockTaxiProvider } = require('../server/taxi/provider-port');
const { HotelProviderPort, SnappTripHotelProvider } = require('../server/providers/hotel-port');
const { GatewayPort, SandboxGateway } = require('../server/payments/gateway-port');
const { MockTelecomProvider } = require('../server/telecom/provider'), { MockVpnProvider } = require('../server/vpn/provider');
const { providerCatalogue } = require('../server/providers/registry');

test('base ports refuse every operation until a real adapter exists', async () => {
  for (const op of ['estimate', 'requestRide', 'status', 'cancel']) await assert.rejects(new TaxiProviderPort()[op](), /NOT_SUPPORTED/);
  for (const op of ['availability', 'book', 'confirm', 'status', 'cancel']) await assert.rejects(new HotelProviderPort()[op]());
  await assert.rejects(new GatewayPort().createPayment({}), /NOT_SUPPORTED/); assert.throws(() => new GatewayPort().verifyCallback({}), /NOT_SUPPORTED/);
  assert.ok(new SnappTripHotelProvider().blocked.operations.length > 5);
});
test('sandbox adapters follow the contract: idempotent per request key, lookup/status resolves unknowns', async () => {
  const t = new MockTaxiProvider(), q = await t.estimate({ from: { lat: 36.29, lng: 59.6 }, to: { lat: 36.3, lng: 59.55 } });
  assert.equal(q.outcome, 'success'); assert.ok(Number.isSafeInteger(q.priceToman) && q.priceToman > 0);
  const a = await t.requestRide('k1', { quoteId: q.quoteId }), b = await t.requestRide('k1', { quoteId: q.quoteId });
  assert.equal(a.rideRef, b.rideRef); assert.equal(b.repeated, true); assert.equal((await t.status('k1')).status, 'searching');
  assert.equal((await t.cancel(a.rideRef)).outcome, 'success'); assert.equal((await t.status(a.rideRef)).status, 'cancelled');
  assert.equal((await t.estimate({ from: {}, to: {} })).outcome, 'failure');
  const tel = new MockTelecomProvider(), r1 = await tel.fulfil('x', { productCode: 'p' }), r2 = await tel.fulfil('x', { productCode: 'p' });
  assert.equal(r1.ref, r2.ref); assert.equal((await tel.lookup('x')).status, 'done'); assert.equal((await tel.lookup('y')).status, 'not_found');
  assert.equal(typeof new MockVpnProvider().create, 'function'); assert.equal(new SandboxGateway({ secret: 's'.repeat(40) }).name, 'sandbox');
});
test('admin provider list: every service with what is missing, no secrets, mail ready only on an own domain', () => {
  const env = { MAIL_DELIVERY: 'resend', MAIL_API_KEY: 're_' + 'z'.repeat(30), MAIL_FROM: 'Miri <onboarding@resend.dev>', SNAPPTRIP_API_KEY: 'secret-' + 'q'.repeat(30) };
  const c = providerCatalogue(env), s = JSON.stringify(c);
  assert.deepEqual(c.services.map(x => x.id), ['payment', 'telecom', 'taxi', 'vpn', 'mail']);
  for (const x of c.services) { assert.ok(x.needs.length && x.env.length && x.port); assert.equal(x.realMoney, false); }
  assert.ok(!s.includes(env.MAIL_API_KEY) && !s.includes(env.SNAPPTRIP_API_KEY), 'no secrets in the admin list');
  assert.equal(c.services.find(x => x.id === 'mail').ready, false, 'test sender is not production-ready');
  assert.equal(providerCatalogue({ ...env, MAIL_FROM: 'Miri <no-reply@miri-iran.com>' }).services.find(x => x.id === 'mail').ready, true);
});
