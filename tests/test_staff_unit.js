'use strict';
// R6.3 staff access building blocks (no database): TOTP against RFC 6238, replay window, role ceilings, owner-only rights.
const { test } = require('node:test'), assert = require('node:assert/strict');
const TOTP = require('../server/staff/totp'), P = require('../server/staff/permissions');
test('TOTP matches the RFC 6238 SHA-1 test vectors (6-digit truncation)', () => {
  const key = Buffer.from('12345678901234567890');
  for (const [s, want] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) assert.equal(TOTP.hotp(key, Math.floor(s / 30)), want);
});
test('verify: accepts previous/current/next step only, refuses replays and malformed codes', () => {
  const sec = TOTP.newSecret(), key = TOTP.base32Decode(sec), t = 1700000000000, c = Math.floor(t / 30000);
  assert.equal(TOTP.verify(sec, TOTP.hotp(key, c), t), c);
  assert.equal(TOTP.verify(sec, TOTP.hotp(key, c - 1), t), c - 1);
  assert.equal(TOTP.verify(sec, TOTP.hotp(key, c + 2), t), 0, 'too far ahead');
  assert.equal(TOTP.verify(sec, TOTP.hotp(key, c), t, c), 0, 'already used counter');
  for (const bad of ['', '12345', '1234567', 'abcdef', null, undefined, 123456]) assert.equal(TOTP.verify(sec, bad, t), 0);
  assert.equal(TOTP.verify('not base32!', '123456', t), 0);
  assert.equal(TOTP.base32Decode(TOTP.base32Encode(key)).equals(key), true);
  assert.match(TOTP.otpauthUri(sec, 'emp.one'), /^otpauth:\/\/totp\/Miri%20Iran%3Aemp\.one\?secret=[A-Z2-7]+&issuer=Miri%20Iran/);
});
test('role ceilings: owner-only rights are never grantable; employee/agent are limited', () => {
  for (const r of P.ROLES) for (const o of P.OWNER_ONLY) assert.equal(P.validPermissions(r, [o]), false, r + ' ' + o);
  assert.equal(P.validPermissions('agent', ['customers.read', 'bookings.read', 'bookings.manage']), true);
  assert.equal(P.validPermissions('agent', ['reports.read']), false);
  assert.equal(P.validPermissions('employee', ['audit.read']), false);
  assert.equal(P.validPermissions('employee', ['customers.read', 'customers.read']), false, 'duplicates');
  assert.equal(P.validPermissions('super_admin', []), false, 'super_admin is not a staff role');
  assert.equal(P.validPermissions('admin', P.ALL), true);
  for (const r of P.ROLES) assert.equal(P.validPermissions(r, P.DEFAULTS[r]), true, 'defaults inside ceiling: ' + r);
  assert.ok(P.ownerPermissions().includes('staff.manage') && P.ownerPermissions().includes('wallets.manage'));
});
test('MFA secrets are encrypted at rest (AES-256-GCM), tamper-evident and key-bound', () => {
  const { createStaffService } = require('../server/staff/service');
  assert.throws(() => createStaffService({ db: {}, adminAuth: {}, pepper: 'short' }), /SESSION_PEPPER/);
  const a = createStaffService({ db: {}, adminAuth: {}, pepper: 'p'.repeat(64) }), b = createStaffService({ db: {}, adminAuth: {}, pepper: 'q'.repeat(64) }), sec = TOTP.newSecret();
  const enc = a._encrypt(sec); assert.match(enc, /^v1:/); assert.ok(!enc.includes(sec)); assert.notEqual(a._encrypt(sec), enc, 'random IV');
  assert.equal(a._decrypt(enc), sec);
  assert.throws(() => b._decrypt(enc), 'other key cannot decrypt');
  const raw = Buffer.from(enc.slice(3), 'base64'); raw[raw.length - 1] ^= 1; assert.throws(() => a._decrypt('v1:' + raw.toString('base64')), 'tampering detected');
});
