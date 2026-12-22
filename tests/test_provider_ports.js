'use strict';
// R7.0: every external connection has a port (contract) and a sandbox adapter, so a real supplier is ONE new adapter file.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { TaxiProviderPort, MockTaxiProvider } = require('../server/taxi/provider-port');
const { HotelProviderPort, SnappTripHotelProvider } = require('../server/providers/hotel-port');
const { GatewayPort, SandboxGateway } = require('../server/payments/gateway-port');
const { MockTelecomProvider } = require('../server/telecom/provider'), { MockVpnProvider } = require('../server/vpn/provider');
const { providerCatalogue } = require('../server/providers/registry');
const { MapsProviderPort, StraightLineMaps } = require('../server/maps/provider-port');
const { createSnappSim, SIM_ENV } = require('../server/providers/snapptrip-sim'), { SnappTripFlightProvider } = require('../server/providers/snapptrip-flight');
test('R7.1 maps port: base refuses, straight-line fallback estimates and validates', async () => {
  for (const op of ['geocode', 'reverse', 'route']) await assert.rejects(new MapsProviderPort()[op](), /NOT_SUPPORTED/);
  const r = await new StraightLineMaps().route({ lat: 35.70, lng: 51.40 }, { lat: 35.76, lng: 51.41 }); assert.equal(r.outcome, 'success'); assert.ok(r.km > 6 && r.km < 12 && r.minutes > 5);
  assert.equal((await new StraightLineMaps().route({ lat: 200, lng: 0 }, { lat: 1, lng: 1 })).outcome, 'failure');
});
test('R7.1 simulator variety: 4 airlines, a connection, business 2.5x, international dearer; booking price matches the offer', async () => {
  const sim = createSnappSim({ variety: true }), p = new SnappTripFlightProvider({ env: SIM_ENV, send: sim.send, simulated: true });
  const d = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10), q = (o, de, cab) => p.search({ adult: 1, tripType: 'ONE_WAY', cabin: cab, legs: [{ origin: o, destination: de, date: d }] });
  const eco = await q('THR', 'MHD', 'ECONOMY'), biz = await q('THR', 'MHD', 'BUSINESS'), intl = await q('BGW', 'MHD', 'ECONOMY');
  assert.equal(eco.offers.length, 4); assert.equal(new Set(eco.offers.flatMap(o => o.carriers)).size, 4); assert.deepEqual(eco.offers.map(o => o.stops), [0, 0, 1, 0]);
  assert.equal(biz.offers[0].totalFareToman, eco.offers[0].totalFareToman * 2.5); assert.ok(biz.offers.every(o => o.cabin === 'BUSINESS'));
  assert.ok(intl.offers[0].totalFareToman > eco.offers[0].totalFareToman * 2);
  const plain = createSnappSim(); const pp = new SnappTripFlightProvider({ env: SIM_ENV, send: plain.send, simulated: true });
  assert.equal((await pp.search({ adult: 1, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'MHD', date: d }] })).offers.length, 2, 'default simulator unchanged for older tests');
});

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
  assert.deepEqual(c.services.map(x => x.id), ['payment', 'telecom', 'taxi', 'vpn', 'maps', 'mail']);
  for (const x of c.services) { assert.ok(x.needs.length && x.env.length && x.port); assert.equal(x.realMoney, false); }
  assert.ok(!s.includes(env.MAIL_API_KEY) && !s.includes(env.SNAPPTRIP_API_KEY), 'no secrets in the admin list');
  assert.equal(c.services.find(x => x.id === 'mail').ready, false, 'test sender is not production-ready');
  assert.equal(providerCatalogue({ ...env, MAIL_FROM: 'Miri <no-reply@miri-iran.com>' }).services.find(x => x.id === 'mail').ready, true);
});
