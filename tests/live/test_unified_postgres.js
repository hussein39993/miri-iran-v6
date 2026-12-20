'use strict';
// Runs only on an explicitly disposable local PostgreSQL database; never on Render.
const {test}=require('node:test'), assert=require('node:assert/strict');
const crypto=require('node:crypto'), http=require('node:http');
const {spawnSync}=require('node:child_process');
const {createDb}=require('../../server/db/pool');
const {runMigrations,status}=require('../../server/db/migrate');
const {createApp}=require('../../server/app');
const {loadConfig}=require('../../server/config');
const {hashPassword}=require('../../server/wallet/auth');
test('real PostgreSQL unified authentication and admin catalogue acceptance',async()=>{
  const url=process.env.UNIFIED_QA_DATABASE_URL;
  assert.ok(url && process.env.CONFIRM_DISPOSABLE_LOCAL_DB==='yes','Explicit disposable local database required, not production.');
  const parsed=new URL(url);
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(parsed.hostname) && !parsed.search && !parsed.hash && /^\/miri_unified_qa(?:_[a-z0-9]+)?$/.test(parsed.pathname),'Only loopback miri_unified_qa database allowed.');
  const schema='sandbox_qa_'+crypto.randomBytes(8).toString('hex');
  const username='qa-owner-'+crypto.randomBytes(4).toString('hex'), password=crypto.randomBytes(24).toString('hex');
  const email='unified@example.test', customerPass=crypto.randomBytes(24).toString('hex');
  const env={DATABASE_URL:url,DB_SCHEMA:schema,SESSION_PEPPER:crypto.randomBytes(32).toString('hex'),FRONTEND_URL:'http://127.0.0.1/',WALLET_ENV:'sandbox',MAIL_MODE:'sandbox',WALLET_PAYMENT_PROVIDER:'sandbox',DB_AUTO_MIGRATE:'false',BOOKINGS_ENABLED:'false',ALLOW_LIVE_TRANSACTIONS:'false',WALLET_ADMIN_MONEY_OPS:'false',WALLET_SANDBOX_SELF_DEPOSIT:'false',WALLET_ADMIN_USER:username,WALLET_ADMIN_PASSWORD_HASH:await hashPassword(password),WALLET_ADMIN_SECRET:crypto.randomBytes(32).toString('hex'),CANDIDATE_CONFIRM_ISOLATED_DATABASE:'yes',CONFIRM_SANDBOX_OPS_MIGRATION:'yes',MAIL_LOG_LINKS:'false'};
  // Dedicated test process and explicit allowlist: ignore any deployed provider variables.
  for(const key of Object.keys(process.env)) if(/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|PG)/.test(key))delete process.env[key];
  Object.assign(process.env,env);
  const db=createDb({url,schema}); let server, app, ownsSchema=false;
  try{
    await db.query('CREATE SCHEMA '+schema); ownsSchema=true;
    await runMigrations(db,{schema});
    const migrations=await status(db,schema); assert.equal(migrations.applied,4);assert.deepEqual(migrations.pending,[]);assert.deepEqual(migrations.changed,[]);
    const migration=spawnSync(process.execPath,['tools/migrate-ops-candidate.js'],{env:process.env,encoding:'utf8'});assert.equal(migration.status,0,'Catalogue migration failed');
    const walletHandler=require('../../server/wallet/handler').createWalletHandler({env,store:require('../../server/wallet/store').memoryStore()});
    app=createApp({...loadConfig(env,null),rateLimitPerMin:1000},{candidate:true,trustProxy:false,walletHandler});
    assert.equal((await app.accounts.init()).status,'ready');
    server=http.createServer(app.handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const base='http://127.0.0.1:'+server.address().port;
    async function req(route,body,extra={}){
      const r=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-Miri-Admin':'1',...extra},body:body===undefined?undefined:JSON.stringify(body)});
      return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')};
    }
    const admin=await req('/api/auth/unified-login',{identifier:username,password});assert.equal(admin.status,200);assert.equal(admin.body.role,'admin');
    const cookie={Cookie:admin.cookie.split(';')[0]};
    assert.equal((await req('/api/admin/operations',undefined,cookie)).status,200);
    assert.equal((await req('/api/auth/register',{fullName:'QA Customer',email,password:customerPass,lang:'en',role:'admin'})).status,200);
    const mail=(await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'",[email])).rows[0].body;
    assert.equal((await req('/api/auth/verify-email',{token:mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1]})).status,200);
    const customer=await req('/api/auth/unified-login',{identifier:email,password:customerPass,role:'admin'});
    assert.equal(customer.status,200);assert.equal(customer.body.role,'customer');
    const bearer={Authorization:'Bearer '+customer.body.token};
    assert.equal((await req('/api/me',undefined,bearer)).status,200);
    assert.equal((await req('/api/admin/operations',undefined,bearer)).status,401);
    assert.equal((await req('/api/admin/vpn/packages',{months:3,iqd:4000,toman:250000},bearer)).status,401);
    assert.equal((await req('/api/admin/vpn/packages',{months:3,iqd:4000,toman:250000},cookie)).status,200);
    const row=(await db.query('SELECT iqd_price,toman_price FROM vpn_packages WHERE months=3')).rows[0];
    assert.equal(Number(row.iqd_price),4000);assert.equal(Number(row.toman_price),250000);
    assert.equal((await req('/api/vpn/packages')).body.salesEnabled,false);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='vpn_catalogue_price'")).rows[0].n,1);
  }finally{
    if(server)await new Promise(r=>server.close(r));
    if(app?.accounts.db)await app.accounts.db.close();
    try{if(ownsSchema)await db.query('DROP SCHEMA '+schema+' CASCADE');}finally{await db.close();}
  }
});
