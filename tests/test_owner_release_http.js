'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), http=require('node:http');
const {createApp}=require('../server/app'), {loadConfig}=require('../server/config');
const {createWalletHandler}=require('../server/wallet/handler'), {memoryStore}=require('../server/wallet/store');
const {hashPassword}=require('../server/wallet/auth'), {AppError}=require('../server/errors');
const {createAccountsHandler}=require('../server/customers/handler');
const {loadAccountsConfig}=require('../server/customers/config');
const {newSecret,verify,hotp,base32Decode}=require('../server/staff/totp');
test('owner-only HTTP: no customer or staff login, MFA required, owner read works, mutations blocked',async()=>{
  const silent={info(){},warn(){},error(){}}, user='qa-owner-r69', pass='fixture-owner-pass-1234';
  const wallet=createWalletHandler({env:{WALLET_ADMIN_USER:user,WALLET_ADMIN_PASSWORD_HASH:await hashPassword(pass),WALLET_ADMIN_SECRET:'s'.repeat(64)},store:memoryStore(),logger:silent});
  const key=newSecret(); let counter=0, attempts=0;
  // HTTP boundary fixture; the durable MFA database replay tests are separate live PostgreSQL suites.
  const staff={state:{ready:true},ownerMfa:true,installOwnerRevocation(){},
    clearStaffCookie(){return 'mi_staff=; Max-Age=0; Path=/api/admin';},
    async login({identifier,password,otp,ip}) {
      attempts++;
      const a=await wallet.auth.login(identifier,password,ip), c=verify(key,otp,Date.now(),counter);
      if(!c)throw new AppError(401,'INVALID_CREDENTIALS','Invalid credentials');
      counter=c;
      return {kind:'owner',cookie:wallet.auth.setCookie.bind(wallet.auth),token:a.token,exp:a.exp,body:{role:'admin',staffRole:'super_admin',mfa:true}};
    },
    async principal(req){const a=wallet.auth.session(req);return {user:a.user,role:'super_admin',kind:'owner',permissions:[]};},
    async logout(){},
  };
  const accounts=createAccountsHandler({cfg:loadAccountsConfig({DATABASE_URL:'postgres://fixture',SESSION_PEPPER:'p'.repeat(64),FRONTEND_URL:'https://example.test'}),db:{schema:'sandbox_test'},service:{login(){throw Error('customer path must never run');}},redis:null,adminAuth:wallet.auth,unifiedLogin:true,ownerOnly:true,staff});
  await accounts.init();
  const app=createApp({...loadConfig({},null),rateLimitPerMin:1000},{candidate:true,ownerOnly:true,staff,accountsHandler:accounts,walletHandler:wallet,logger:silent,trustProxy:false});
  const server=http.createServer(app.handler);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port;
  async function req(p,b,cookie){
    const r=await fetch(base+p,{method:b===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-Miri-Admin':'1','X-Forwarded-Proto':'https',...(cookie?{Cookie:cookie}:{})},body:b===undefined?undefined:JSON.stringify(b)});
    return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')};
  }
  try{
    assert.equal((await req('/api/health')).body.mode,'owner-only');
    assert.equal((await req('/api/admin/me')).status,401);
    for(const identifier of ['customer@example.test','qa-other-staff']) assert.equal((await req('/api/auth/unified-login',{identifier,password:pass,otp:'123456'})).status,401);
    assert.equal(attempts,0);
    assert.equal((await req('/api/auth/unified-login',{identifier:user,password:pass,otp:''})).status,401);
    const otp=hotp(base32Decode(key),Math.floor(Date.now()/30000));
    const login=await req('/api/auth/unified-login',{identifier:user,password:pass,otp});assert.equal(login.status,200);assert.equal(login.body.mfa,true);assert.match(login.cookie,/HttpOnly/);assert.match(login.cookie,/Secure/);
    const cookie=login.cookie.split(';')[0];assert.equal((await req('/api/admin/me',undefined,cookie)).status,200);
    for(const p of ['/api/auth/register','/api/auth/login','/api/auth/forgot-password','/api/admin/wallet/deposit','/api/admin/staff/create','/api/admin/settings/commission','/api/bookings','/api/vpn/orders']) assert.equal((await req(p,{},cookie)).status,403,p);
    assert.equal((await req('/api/admin/sandbox/outbox',undefined,cookie)).status,403);
    assert.equal((await req('/api/admin/me',undefined,'mi_staff=fake')).status,401);
    assert.equal((await req('/api/admin/session/logout',{},cookie)).status,200);
  }finally{await new Promise(r=>server.close(r));}
});
