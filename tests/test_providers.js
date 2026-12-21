'use strict';
// R6.7 provider decision + Snapp Trip flight adapter (no database, no network: local simulator with the official response shapes).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { loadBookingConfig } = require('../server/booking/config');
const { providerCatalogue, createFlightProvider, EXCLUDED } = require('../server/providers/registry');
const { SnappTripFlightProvider, readiness, toSnappPassenger } = require('../server/providers/snapptrip-flight');
const { SnappTripHotelProvider } = require('../server/providers/hotel-port');
const { MockProvider } = require('../server/booking/mock-provider');
const { createSnappSim, SIM_ENV } = require('./helpers/snapp-sim');
const PII = 'a'.repeat(64), day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const pax = { firstName: 'Ali', lastName: 'Rezaei', birthDate: '1990-02-03', documentNumber: 'X12345678', documentExpiry: '2031-01-01', profile: { gender: 'MALE', nationality: 'IR', nationalId: '0012345008' } };
const contact = { phoneNumber: '+989121234567', email: 'qa@example.com' };
async function setup(script) { let t = Date.now(); const sim = createSnappSim({ script }), p = new SnappTripFlightProvider({ env: SIM_ENV, send: sim.send, now: () => t });
  const s = await p.search({ adult: 1, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'MHD', date: day(20) }], cabin: 'ECONOMY' });
  return { sim, p, s, o: s.offers[0], q: await p.quote(s.offers[0].offerId), tick: ms => { t += ms; } }; }

test('owner decision: Charter724 excluded, Snapp Trip primary, no real-provider mode', () => {
  assert.ok(EXCLUDED.charter724);
  const base = { BOOKINGS_ENABLED: 'true', BOOKING_PII_KEY: PII };
  assert.equal(loadBookingConfig({ ...base, BOOKING_MODE: 'charter724' }).configured, false);
  assert.equal(loadBookingConfig({ ...base, BOOKING_MODE: 'live' }).configured, false);
  assert.equal(loadBookingConfig({ ...base, BOOKING_MODE: 'snapptrip_sandbox', ...SIM_ENV }).configured, true);
  assert.equal(loadBookingConfig({ ...base, BOOKING_MODE: 'mock' }).configured, true, 'existing modes unchanged');
  const cat = providerCatalogue(SIM_ENV, 'snapptrip_sandbox');
  assert.equal(cat.decision.primary, 'snapptrip'); assert.equal(cat.flight[0].id, 'snapptrip'); assert.equal(cat.hotel[0].ready, false);
  assert.ok(cat.flight.every(f => f.realBookings === false) && cat.hotel.every(f => f.realBookings === false));
  assert.ok(!JSON.stringify(cat).includes(SIM_ENV.SNAPPTRIP_FLIGHT_SANDBOX_API_KEY), 'no secrets in the catalogue');
  assert.ok(createFlightProvider({ mode: 'mock' }) instanceof MockProvider);
  assert.ok(createFlightProvider({ mode: 'snapptrip_sandbox' }, { env: SIM_ENV }) instanceof SnappTripFlightProvider);
});
test('Snapp Trip readiness: sandbox only, allow-listed host, explicit mutation approval, key required', () => {
  assert.equal(readiness(SIM_ENV).ok, true);
  assert.equal(readiness({ ...SIM_ENV, SNAPPTRIP_MODE: 'production' }).ok, false);
  assert.equal(readiness({ ...SIM_ENV, SNAPPTRIP_FLIGHT_SANDBOX_BASE_URL: 'https://evil.example/flight' }).ok, false);
  assert.equal(readiness({ ...SIM_ENV, SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED: 'false' }).ok, false);
  assert.equal(readiness({ ...SIM_ENV, SNAPPTRIP_FLIGHT_SANDBOX_API_KEY: '' }).ok, false);
  const p = new SnappTripFlightProvider({ env: {} }); assert.equal(p.status().configured, false);
});
test('search hides supplier codes; quote follows the cached offer and expires', async () => {
  const { s, o, q, p, tick } = await setup();
  assert.ok(!JSON.stringify(s).includes('FSC-')); assert.equal(q.totalFareToman, 5200000); assert.equal(q.supplier.payableToman, 5050000); assert.equal(q.supplier.commissionToman, 150000);
  assert.equal((await p.search({ adult: 1, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'THR', date: day(20) }] })).code, 'VALIDATION');
  tick(11 * 60000); assert.equal((await p.quote(o.offerId)).code, 'NOT_FOUND', 'offer expired');
  assert.equal((await p.reserve('k', { offerId: o.offerId, passengers: [pax], contact, quotedPayableToman: q.supplier.payableToman })).code, 'OFFER_EXPIRED', 'nothing created at the provider');
});
test('reserve validates passengers/contact before calling Snapp Trip', async () => {
  const { sim, o, q, p } = await setup(), n0 = sim.state.calls.length, ctx = x => ({ offerId: o.offerId, passengers: [pax], contact, quotedPayableToman: q.supplier.payableToman, ...x });
  assert.equal((await p.reserve('k', ctx({ contact: { phoneNumber: '12', email: 'x' } }))).code, 'PASSENGER_DATA_INVALID');
  assert.equal((await p.reserve('k', ctx({ passengers: [pax, { ...pax, lastName: 'B', profile: { ...pax.profile, nationalId: '0012345016' } }] }))).code, 'PASSENGER_MIX_MISMATCH');
  assert.equal((await p.reserve('k', ctx({ passengers: [{ ...pax, profile: { ...pax.profile, nationalId: '1111111112' } }] }))).code, 'PASSENGER_DATA_INVALID');
  assert.equal(sim.state.calls.length, n0, 'no call reached Snapp Trip');
  const ok = await p.reserve('k', ctx()); assert.equal(ok.outcome, 'success');
  assert.equal(toSnappPassenger({ ...pax, profile: { gender: 'FEMALE', nationality: 'IQ', documentIssueDate: '2022-01-01' } }, false, day(20)).passportInfo.countryCode, 'IQ', 'foreigners travel on a passport');
});
test('price rise, issue refusal, lost issue answer and cancellation rules', async () => {
  const a = await setup({ bookPriceDeltaIrr: 10 }), ctx = s => ({ offerId: s.o.offerId, passengers: [pax], contact, quotedPayableToman: s.q.supplier.payableToman });
  assert.equal((await a.p.reserve('k', ctx(a))).code, 'PRICE_CHANGED');
  const b = await setup({ issue: 'wallet' }), rb = await b.p.reserve('k', ctx(b)); assert.equal((await b.p.ticket('k', { providerRef: rb.providerRef })).outcome, 'failure');
  const c = await setup({ issue: 'pending' }), rc = await c.p.reserve('k', ctx(c)); assert.equal((await c.p.ticket('k', { providerRef: rc.providerRef })).outcome, 'unknown', 'IN_PROGRESS is not a ticket');
  assert.equal((await c.p.lookup('k', {})).outcome, 'unknown', 'lost book answer (no bookId) -> operator');
  const d = await setup(), rd = await d.p.reserve('k', ctx(d)); assert.equal((await d.p.ticket('k', { providerRef: rd.providerRef })).outcome, 'success');
  assert.equal((await d.p.cancel('k', ['a'], { ticketed: true, providerRef: rd.providerRef, activePassengerIds: ['a', 'b'] })).code, 'PARTIAL_CANCEL_NOT_SUPPORTED');
  d.sim.state.script.penalty = 'unknown'; assert.equal((await d.p.cancel('k', ['a'], { ticketed: true, providerRef: rd.providerRef, activePassengerIds: ['a'] })).code, 'PENALTY_UNKNOWN');
  d.sim.state.script.penalty = 'not_eligible'; assert.equal((await d.p.cancel('k', ['a'], { ticketed: true, providerRef: rd.providerRef, activePassengerIds: ['a'] })).code, 'NOT_ELIGIBLE_FOR_CANCELLATION');
  assert.ok(!d.sim.state.calls.includes('POST /api/v1/cancellations/submit'), 'nothing submitted when the penalty is unknown or not eligible');
  d.sim.state.script.penalty = 'with_penalty'; const ok = await d.p.cancel('k', ['a'], { ticketed: true, providerRef: rd.providerRef, activePassengerIds: ['a'] });
  assert.equal(ok.outcome, 'success'); assert.equal(ok.providerFeeToman, 400000);
  assert.equal((await d.p.cancel('k', ['a'], { ticketed: false })).outcome, 'success', 'unissued booking expires at the provider, nothing charged');
});
test('hotels: Snapp Trip hotel adapter stays blocked until official docs; assisted hotels remain', async () => {
  const h = new SnappTripHotelProvider(); assert.match(h.blocked.reason, /official Snapp Trip hotel API/); await assert.rejects(h.availability(), /NOT_SUPPORTED/);
});
