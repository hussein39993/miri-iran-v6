'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict'), http = require('node:http');
const { createApp } = require('../server/app'), { loadConfig } = require('../server/config');
const { createWalletHandler } = require('../server/wallet/handler'), { memoryStore } = require('../server/wallet/store');
const { hashPassword } = require('../server/wallet/auth');
const { createAccountsHandler } = require('../server/customers/handler');
const { createService } = require('../server/customers/service');
const { createLimiter } = require('../server/customers/limits');
const { createMailer } = require('../server/customers/mailer');
const { loadAccountsConfig } = require('../server/customers/config');
const { fakeRepo, fakeDb } = require('./helpers/fake_accounts');
const { validatePackage } = require('../server/ops/handler');
const pass = 'test-admin-only-pass-123!', user = 'operator';
const customer = {fullName:'Test Customer',email:'customer@example.test',password:'test-customer-pass-123!',lang:'en'};
let server, base, adminCookie, token, repo;
const silent = {info(){},warn(){},error(){}};
const headers = {'Content-Type':'application/json','X-Miri-Admin':'1'};
async function request(path, body, extra={}) {
  const r = await fetch(base+path, {method:body===undefined?'GET':'POST',headers:{...headers,...extra},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie'),cors:r.headers.get('access-control-allow-origin')};
}
before(async () => {
  const clock={t:Date.now()}, cfg=loadAccountsConfig({DATABASE_URL:'postgres://test',SESSION_PEPPER:'p'.repeat(40),FRONTEND_URL:'https://example.test/'});
  repo=fakeRepo(clock);
  const db=fakeDb(repo); db.schema='sandbox_test';
  // SQL reads here are deliberately unavailable: this suite does NOT execute PostgreSQL.
  const original=db.query;
  db.query=async (sql,args)=>sql.includes('to_regclass')?{rows:[{present:false}]}:original(sql,args);
  const authEnv={WALLET_ADMIN_USER:user,WALLET_ADMIN_PASSWORD_HASH:await hashPassword(pass),WALLET_ADMIN_SECRET:'s'.repeat(40)};
  const wallet=createWalletHandler({env:authEnv,store:memoryStore(),logger:silent});
  const limiter=createLimiter({redis:null,pepper:cfg.pepper}), mailer=createMailer({cfg,repo}), service=createService({db,repo,mailer,limiter,cfg});
  const accounts=createAccountsHandler({cfg,db,repo,service,redis:null,adminAuth:wallet.auth,unifiedLogin:true}); await accounts.init();
  const app=createApp({...loadConfig({},null),rateLimitPerMin:1000},{candidate:true,accountsHandler:accounts,walletHandler:wallet,logger:silent,trustProxy:false});
  server=http.createServer(app.handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
});
after(async()=>{if(server)await new Promise(r=>server.close(r));});
test('health declares sandbox not commercial',async()=>{const r=await request('/api/health');assert.equal(r.body.mode,'sandbox-candidate');assert.equal(r.body.payments,false);assert.equal(r.body.productionBookings,false);});
test('customer registers, verifies sandbox mail, logs in without role escalation',async()=>{
  assert.equal((await request('/api/auth/register',{...customer,role:'admin'})).status,200);
  const blocked=await request('/api/auth/unified-login',{identifier:customer.email,password:customer.password}); assert.equal(blocked.status,403);
  const key=repo.st.outbox[0].body.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1];
  assert.equal((await request('/api/auth/verify-email',{token:key})).status,200);
  const r=await request('/api/auth/unified-login',{identifier:customer.email,password:customer.password,role:'admin'});
  assert.equal(r.status,200); assert.equal(r.body.role,'customer'); token=r.body.token;
  assert.match(r.cookie,/Max-Age=0/);assert.equal((await request('/api/me',undefined,{Authorization:'Bearer '+token})).status,200);
});
test('customer bearer and anonymous requests cannot access admin or edit VPN',async()=>{
  for(const path of ['/api/admin/operations','/api/admin/vpn/packages','/api/admin/me']){
    assert.equal((await request(path,undefined,{Authorization:'Bearer '+token})).status,401);
    assert.equal((await request(path)).status,401);
  }
  assert.equal((await request('/api/admin/vpn/packages',{months:1,iqd:1000,toman:1000},{Authorization:'Bearer '+token})).status,401);
});
test('admin wrong password rejected; no fallback; cross-origin and missing header rejected',async()=>{
  assert.equal((await request('/api/auth/unified-login',{identifier:user,password:'wrong'})).status,401);
  const r=await request('/api/auth/unified-login',{identifier:user,password:pass},{Origin:'https://evil.test','Sec-Fetch-Site':'cross-site'});
  assert.equal(r.status,403);assert.equal(r.cors,null);
  assert.equal((await request('/api/auth/unified-login',{identifier:user,password:pass},{'X-Miri-Admin':''})).status,403);
});
test('admin unified login sets protected cookie, no bearer, admin resources authorize',async()=>{
  const r=await request('/api/auth/unified-login',{identifier:user,password:pass},{'X-Forwarded-Proto':'https'});
  assert.equal(r.status,200);assert.equal(r.body.role,'admin');assert.equal(r.body.token,undefined);
  assert.match(r.cookie,/HttpOnly/);assert.match(r.cookie,/SameSite=Strict/);assert.match(r.cookie,/Secure/);
  adminCookie=r.cookie.split(';')[0];
  assert.equal((await request('/api/admin/me',undefined,{Cookie:adminCookie})).status,200);
  const result=await request('/api/admin/operations',undefined,{Cookie:adminCookie});
  assert.equal(result.status,200);assert.equal(result.body.providers.snappTrip.directBooking,false);
  assert.equal(result.body.bookings.available,false);
});
test('legacy admin sign-in route disabled in candidate',async()=>assert.equal((await request('/api/admin/login',{username:user,password:pass})).status,404));
test('VPN catalogue is read-only to public, not configured until database migration',async()=>{
  const r=await request('/api/vpn/packages');assert.equal(r.status,200);assert.equal(r.body.salesEnabled,false);assert.equal(r.body.packages.length,4);
  assert.equal((await request('/api/vpn/packages',{months:1,iqd:1000,toman:1000})).status,405);
  assert.equal((await request('/api/admin/vpn/packages',{months:1,iqd:1000,toman:1000},{Cookie:adminCookie,'X-Miri-Admin':''})).status,403);
  assert.equal((await request('/api/admin/vpn/packages',{months:1,iqd:1000,toman:1000},{Cookie:adminCookie})).status,503);
});
test('VPN price validation requires integer amounts, both currencies, no client enable flag',()=>{
  assert.deepEqual(validatePackage({months:3,iqd:4000,toman:210000}),{months:3,iqd:4000,toman:210000});
  assert.deepEqual(validatePackage({months:3,iqd:null,toman:null}),{months:3,iqd:null,toman:null});
  for(const data of [{months:2,iqd:1,toman:1},{months:1,iqd:0,toman:1},{months:1,iqd:1.2,toman:1},{months:1,iqd:'1',toman:1},{months:1,iqd:null,toman:1},{months:1,iqd:1,toman:1,salesEnabled:true}])assert.throws(()=>validatePackage(data),{code:'VALIDATION'});
});
test('customer password recovery invalidates previous credential in sandbox',async()=>{
  assert.equal((await request('/api/auth/forgot-password',{email:customer.email})).status,200);
  const key=repo.st.outbox.at(-1).body.match(/#\/reset\/([A-Za-z0-9_-]{43})/)[1];
  const newPassword='different-customer-pass-789!';
  assert.equal((await request('/api/auth/reset-password',{token:key,password:newPassword})).status,200);
  assert.equal((await request('/api/auth/unified-login',{identifier:customer.email,password:customer.password})).status,401);
  assert.equal((await request('/api/auth/unified-login',{identifier:customer.email,password:newPassword})).status,200);
  assert.equal((await request('/api/auth/reset-password',{token:key,password:'yet-another-password'})).status,400);
});
test('candidate page uses the current customer frontend and unified flag; source not served',async()=>{
  const r=await fetch(base+'/js/preview-mode-r532.js');assert.equal(r.status,200);assert.match(await r.text(),/MI_UNIFIED_CANDIDATE = true/);
  const a=await fetch(base+'/admin/app.js');assert.equal(a.status,200);assert.match(await a.text(),/MI_UNIFIED_CANDIDATE = true/);
  const forbidden=await fetch(base+'/server/customers/service.js');assert.equal(forbidden.status,404);
});
test('Chromium: one customer-facing sign-in form routes operator to central admin and back', {skip: !process.env.CHROME_PATH}, async () => {
  const {chromium}=require('playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
  try {
    const context=await browser.newContext({viewport:{width:900,height:850}});
    // Keep the test off third-party networks.
    await context.route('**/*',r=>r.request().url().startsWith(base) ? r.continue() : r.abort());
    const page=await context.newPage();
    await page.goto(base+'/#/profile');
    await page.locator('#ac-email').waitFor({timeout:12000});
    await page.locator('#ac-email').fill(user);
    await page.locator('#ac-pw').fill(pass);
    await page.locator('form:has(#ac-pw) button[type=submit]').click();
    await page.waitForURL(base+'/admin',{timeout:12000});
    await page.getByText('إدارة العمليات المركزية',{exact:true}).waitFor({timeout:12000});
    await page.getByText('باقات VPN والطلب عبر واتساب',{exact:true}).waitFor({timeout:12000});   // R7.1: VPN prices moved to the plans card (owner request 2026-12-22)
    await page.getByRole('button',{name:'تسجيل الخروج',exact:true}).click();
    await page.waitForURL(base+'/#/profile',{timeout:12000});
    await page.locator('#ac-email').waitFor({timeout:12000});
    await page.locator('#ac-email').fill(customer.email);
    await page.locator('#ac-pw').fill('different-customer-pass-789!');
    await page.locator('form:has(#ac-pw) button[type=submit]').click();
    await page.getByText(customer.fullName,{exact:true}).waitFor({timeout:12000});
    assert.match(page.url(),/#\/profile$/);
    assert.equal(await page.evaluate(async ()=>(await fetch('/api/admin/me')).status),401);
  }finally{await browser.close();}
});
test('large exchange-rate change needs literal true, not truthy strings',()=>{
  const MIW=require('../js/wallet-core');
  const input={buyIQD:'145000',sellIQD:'146000',buyIRT:'10000000',sellIRT:'10100000',fundingPct:'0',exchangePct:'0',minUSD:'1',maxUSD:'10000',validHours:'24'};
  const original=MIW.validateRatesInput(input,null,Date.now(),'test');
  assert.equal(original.ok,true);
  const changed={...input,buyIQD:'175000',sellIQD:'176000'};
  const result=MIW.validateRatesInput({...changed,confirmLargeChange:'yes'},original.doc,Date.now(),'test');
  assert.equal(result.ok,false);assert.ok(result.errors.some(e=>e.code==='largeChange'));
  assert.equal(MIW.validateRatesInput({...changed,confirmLargeChange:true},original.doc,Date.now(),'test').ok,true);
});
test('admin VPN prices persist transactionally with audit; public view cannot activate sales',async()=>{
  const {createOpsHandler}=require('../server/ops/handler');
  const state={rows:[],audit:0};
  const q=async(sql,args)=>{
    if(sql.includes('to_regclass'))return{rows:[{present:true}]};
    if(sql.startsWith('SELECT months'))return{rows:state.rows};
    if(sql.startsWith('INSERT INTO vpn_packages')){state.rows=[{months:args[0],iqd_price:String(args[1]),toman_price:String(args[2])}];return{rows:[]};}
    if(sql.startsWith('SELECT pg_advisory')||sql.startsWith('SELECT hash'))return{rows:[]};
    if(sql.startsWith('INSERT INTO audit_logs')){state.audit++;return{rows:[]};}
    throw Error('unexpected SQL');
  };
  const fake={schema:'sandbox_test',query:q,tx:async fn=>fn({query:q})}, adminAuth={configured:true,user:'operator',session:()=>({user:'operator'}),csrf:()=>{}};
  const handler=createOpsHandler({accounts:{state:{status:'ready'},db:fake},adminAuth});
  let output;
  const ctx={readJson:async()=>({months:6,iqd:5000,toman:250000}),json:(res,code,body)=>output={code,body}};
  await handler.handle({url:'/api/admin/vpn/packages',method:'POST'}, {},ctx);
  assert.equal(output.code,200);assert.equal(state.audit,1);
  assert.deepEqual(output.body.packages.find(p=>p.months===6),{months:6,iqd:5000,toman:250000,available:false});
  await handler.handle({url:'/api/vpn/packages',method:'GET'}, {},ctx);
  assert.equal(output.body.salesEnabled,false);
  assert.equal(output.body.packages.find(p=>p.months===6).toman,250000);
});
