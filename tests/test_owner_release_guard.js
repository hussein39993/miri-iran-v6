'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {ownerReleaseAccess,ownerReleaseProblems}=require('../server/owner-release-guard');
const e={OWNER_ONLY_RELEASE:'yes',RENDER:'true',DB_SCHEMA:'sandbox',DATABASE_SSL:'auto',DATABASE_URL:'postgresql://fixture:fixture@ep-silent-surf-bf0uqfrv.c-5.us-west-2.aws.neon.tech/neondb?sslmode=verify-full',FRONTEND_URL:'https://miri-iran-v6.onrender.com',ALLOW_LIVE_TRANSACTIONS:'false',BOOKINGS_ENABLED:'false',WALLET_ADMIN_MONEY_OPS:'false',WALLET_SANDBOX_SELF_DEPOSIT:'false',DB_AUTO_MIGRATE:'false',MAIL_LOG_LINKS:'false',WALLET_ENV:'sandbox',WALLET_PAYMENT_PROVIDER:'sandbox',MAIL_MODE:'sandbox',VPN_ORDERS_MODE:'off',SESSION_PEPPER:'a'.repeat(64),BOOKING_PII_KEY:'b'.repeat(64),WALLET_ADMIN_SECRET:'c'.repeat(64),WALLET_ADMIN_TOTP_SECRET:'A'.repeat(32)};
test('explicit owner release, correct DB and MFA',()=>assert.deepEqual(ownerReleaseProblems(e),[]));
test('fail closed for unsafe or missing settings',()=>{
  for(const [k,v] of [['OWNER_ONLY_RELEASE','no'],['RENDER','false'],['DB_SCHEMA','public'],['DATABASE_SSL','require'],['DATABASE_URL',e.DATABASE_URL.replace('verify-full','require')],['DATABASE_URL',e.DATABASE_URL.replace('ep-silent-surf-bf0uqfrv','ep-proud-glade-bfd0dtd4')],['DATABASE_URL',e.DATABASE_URL.replace('ep-silent-surf-bf0uqfrv','ep-silent-surf-bf0uqfrv-pooler')],['DATABASE_URL',e.DATABASE_URL+'&sslmode=disable'],['FRONTEND_URL','http://example.com'],['ALLOW_LIVE_TRANSACTIONS','true'],['BOOKINGS_ENABLED','true'],['WALLET_ADMIN_MONEY_OPS','true'],['WALLET_SANDBOX_SELF_DEPOSIT','true'],['DB_AUTO_MIGRATE','true'],['MAIL_LOG_LINKS','true'],['WALLET_ENV','production'],['WALLET_PAYMENT_PROVIDER','live'],['MAIL_MODE','live'],['VPN_ORDERS_MODE','sandbox'],['APP_MODE','live'],['CANDIDATE_STAGING_TESTS','yes'],['SNAPPTRIP_MODE','production'],['SESSION_PEPPER',''],['BOOKING_PII_KEY',e.SESSION_PEPPER],['WALLET_ADMIN_TOTP_SECRET','']]) assert.ok(ownerReleaseProblems({...e,[k]:v}).length,k);
});
test('only unified login and authorized owner panel reads',()=>{
  assert.equal(ownerReleaseAccess('POST','/api/auth/unified-login'),'login');
  assert.equal(ownerReleaseAccess('POST','/api/admin/session/logout'),'owner');
  for(const p of ['/api/admin/me','/api/admin/customers','/api/admin/wallets','/api/admin/reports/summary','/api/admin/providers']) assert.equal(ownerReleaseAccess('GET',p),'owner');
});
test('customer login/registration/recovery and all mutations forbidden',()=>{
  for(const p of ['/api/auth/register','/api/auth/login','/api/auth/forgot-password','/api/auth/reset-password','/api/auth/verify-email','/api/admin/login','/api/admin/staff/create','/api/admin/wallet/deposit','/api/admin/bookings/resolve','/api/admin/settings/commission','/api/bookings','/api/tickets/issue','/api/refunds','/api/vpn/orders','/api/hotels/requests']) assert.equal(ownerReleaseAccess('POST',p),'deny',p);
  for(const p of ['/api/admin/sandbox/outbox','/api/me','/api/wallet/me','/api/admin/unknown','/api/admin/me/']) assert.equal(ownerReleaseAccess('GET',p),'deny',p);
});
test('preview utilities public, real and unknown endpoints not public',()=>{
  for(const p of ['/api/health','/api/config','/api/airports']) assert.equal(ownerReleaseAccess('GET',p),'public');
  assert.equal(ownerReleaseAccess('POST','/api/flights/search'),'public');
  assert.equal(ownerReleaseAccess('POST','/api/sandbox/flight/search'),'deny');
});
