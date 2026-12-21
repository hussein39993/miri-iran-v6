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
  for(const p of ['/api/health','/api/health/wallet','/api/config','/api/airports']) assert.equal(ownerReleaseAccess('GET',p),'public');   // R7.0: the owner panel's wallet status card (non-sensitive) was 403
  assert.equal(ownerReleaseAccess('POST','/api/flights/search'),'public');
  assert.equal(ownerReleaseAccess('POST','/api/sandbox/flight/search'),'deny');
});
test('R7.0 option B: OWNER_ADMIN_WRITES opens every admin route to the owner session only; customer/commercial routes stay denied',()=>{
  const W={adminWrites:true};
  for(const [m,p] of [['POST','/api/admin/staff/create'],['POST','/api/admin/settings/commission'],['POST','/api/admin/wallet/deposit'],['POST','/api/admin/customers/status'],['POST','/api/admin/telecom/products/save'],['GET','/api/admin/reports/profit'],['GET','/api/admin/taxi/requests'],['POST','/api/admin/vpn/packages']]) assert.equal(ownerReleaseAccess(m,p,W),'owner',m+' '+p);
  for(const [m,p] of [['POST','/api/auth/register'],['POST','/api/auth/login'],['POST','/api/auth/forgot-password'],['POST','/api/bookings'],['POST','/api/telecom/orders'],['POST','/api/taxi/requests'],['POST','/api/vpn/orders'],['GET','/api/me'],['POST','/api/admin/login'],['DELETE','/api/admin/staff'],['GET','/api/admin/../me']]) assert.equal(ownerReleaseAccess(m,p,W),'deny',m+' '+p);
  assert.equal(ownerReleaseAccess('POST','/api/admin/staff/create'),'deny','without the switch the R6.9 behaviour is unchanged');
  assert.deepEqual(ownerReleaseProblems({...e,OWNER_ADMIN_WRITES:'yes',WALLET_ADMIN_MONEY_OPS:'true'}),[]);
  assert.ok(ownerReleaseProblems({...e,WALLET_ADMIN_MONEY_OPS:'true'}).length,'money ops only with the owner-admin switch');
  assert.ok(ownerReleaseProblems({...e,OWNER_ADMIN_WRITES:'maybe'}).length);
  assert.ok(ownerReleaseProblems({...e,OWNER_ADMIN_WRITES:'yes',TELECOM_ORDERS_MODE:'sandbox'}).length,'no top-up sales');
  assert.ok(ownerReleaseProblems({...e,OWNER_ADMIN_WRITES:'yes',BOOKINGS_ENABLED:'true'}).length,'no bookings');
  assert.ok(ownerReleaseProblems({...e,OWNER_ADMIN_WRITES:'yes',MAIL_DELIVERY:"brevo"}).length,"brevo without key or sender is refused");
});
test('R7.0 option C (prepared): ACCOUNTS_MODE test/open opens account routes and staff admin; commerce never; production default owner',()=>{
  for(const mode of ['test','open']){
    const O={adminWrites:true,accountsMode:mode};
    for(const p of ['/api/auth/register','/api/auth/verify-email','/api/auth/forgot-password','/api/auth/reset-password','/api/auth/login','/api/me/update']) assert.equal(ownerReleaseAccess('POST',p,O),'public',p);
    for(const p of ['/api/me','/api/wallet/me','/api/wallet/me/transactions']) assert.equal(ownerReleaseAccess('GET',p,O),'public',p);
    assert.equal(ownerReleaseAccess('POST','/api/admin/staff/create',O),'admin','staff routes go to their own permission checks');
    for(const [m,p] of [['POST','/api/bookings'],['POST','/api/telecom/orders'],['POST','/api/taxi/requests'],['POST','/api/vpn/orders'],['POST','/api/wallet/me/deposit-intents'],['POST','/api/wallet/me/sandbox-deposit'],['GET','/api/admin/sandbox/outbox'],['POST','/api/admin/login']]) assert.equal(ownerReleaseAccess(m,p,O),'deny',m+' '+p);
  }
  assert.equal(ownerReleaseAccess('POST','/api/auth/register',{adminWrites:true,accountsMode:'owner'}),'deny');
  const M={OWNER_ADMIN_WRITES:'yes',WALLET_ADMIN_MONEY_OPS:'true',MAIL_DELIVERY:'resend',MAIL_API_KEY:'re_'+'k'.repeat(30),MAIL_FROM:'Miri Iran <onboarding@resend.dev>'};
  assert.deepEqual(ownerReleaseProblems({...e,...M}),[],'owner mode may run real mail for the owner test tool');
  assert.deepEqual(ownerReleaseProblems({...e,...M,ACCOUNTS_MODE:'test',ACCOUNTS_TEST_EMAILS:'me@example.com'}),[]);
  assert.ok(ownerReleaseProblems({...e,...M,ACCOUNTS_MODE:'test'}).length,'test stage needs the address list');
  assert.ok(ownerReleaseProblems({...e,...M,ACCOUNTS_MODE:'open'}).length,'open needs your own domain');
  assert.deepEqual(ownerReleaseProblems({...e,...M,ACCOUNTS_MODE:'open',MAIL_FROM:'Miri Iran <no-reply@miri-iran.com>'}),[]);
  assert.ok(ownerReleaseProblems({...e,ACCOUNTS_MODE:'test',ACCOUNTS_TEST_EMAILS:'me@example.com'}).length,'accounts need real mail');
  assert.ok(ownerReleaseProblems({...e,ACCOUNTS_MODE:'everyone'}).length);
});
