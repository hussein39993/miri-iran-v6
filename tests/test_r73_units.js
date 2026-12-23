'use strict';
// R7.3 unit tests: duplicate passengers in one booking (server rule), account forms checked before the test-stage list,
// the scan report accepting the auto-capture source. Synthetic data only.
const { test } = require('node:test'), assert = require('node:assert/strict');
const V = require('../server/booking/validate'), AV = require('../server/customers/validate'), SR = require('../server/booking/scan-report');
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const cfg = { maxPassengers: 9, passportMinMonths: 6 }, prof = { required: ['gender', 'nationality'], phone: true };
const pax = (o = {}, pr = {}) => ({ firstName: 'OMAR', lastName: 'HASSAN', birthDate: '1987-03-03', documentNumber: 'A12345678', documentExpiry: day(1500), profile: { gender: 'MALE', nationality: 'IQ', documentCountry: 'IQ', ...pr }, ...o });
const body = ps => ({ offerId: 'ST-ABC', expectedFareToman: 1000, refundPolicy: 'platform_fee_refundable', acceptedRefundPolicy: true, passengers: ps });
const run = ps => V.createBody(body(ps.map((p, i) => (i === 0 ? { ...p, profile: { ...p.profile, phoneNumber: '+9647801234567' } } : p))), { cfg, quote: { passengerCount: ps.length, international: true, departureAt: day(20) + 'T08:00:00+03:00' }, nowMs: Date.now(), profile: prof });

test('booking: the same passport (number + issuing country) twice in one booking is refused on the second passenger', () => {
  assert.doesNotThrow(() => run([pax(), pax({ firstName: 'ALI', documentNumber: 'B7654321' })]));
  const e = (() => { try { run([pax(), pax({ firstName: 'ALI' })]); } catch (x) { return x; } })();
  assert.equal(e.code, 'VALIDATION_ERROR'); assert.equal(e.fields['passengers[1].documentNumber'], 'duplicate'); assert.ok(!('passengers[0].documentNumber' in e.fields), 'the first one stays');
  // letter case and spaces do not hide a copy; another issuing country is another passport
  assert.throws(() => run([pax(), pax({ documentNumber: 'a12345678' })]), x => x.fields['passengers[1].documentNumber'] === 'duplicate');
  assert.doesNotThrow(() => run([pax(), pax({}, { documentCountry: 'IR', nationality: 'IR', nationalId: '0012345678' })]));
  // three passengers: only the copy is marked
  assert.throws(() => run([pax(), pax({ documentNumber: 'C1234567' }), pax({ documentNumber: 'C1234567' })]), x => x.fields['passengers[2].documentNumber'] === 'duplicate' && !x.fields['passengers[1].documentNumber']);
});

test('accounts: the sign-up form is checked field by field (format only, nothing looked up)', () => {
  const e = (() => { try { AV.register({ fullName: 'S', email: 'nope', phone: '12', password: 'short', lang: 'ar' }); } catch (x) { return x; } })();
  assert.equal(e.code, 'VALIDATION'); assert.deepEqual(e.fields, { fullName: 'invalid', email: 'invalid', phone: 'invalid', password: 'too_short' });
  assert.equal(AV.register({ fullName: 'Test User', email: 'Test.User@Example.com', password: 'Long-enough-pass-1', lang: 'fa' }).email, 'test.user@example.com');
  assert.throws(() => AV.email({ email: 'x@' }), x => x.code === 'VALIDATION');
});

test('scan report: auto-capture source accepted, unknown sources still refused', () => {
  assert.equal(SR.clean({ source: 'camera_auto', outcome: 'read' }).source, 'camera_auto');
  assert.throws(() => SR.clean({ source: 'server' }));
});
