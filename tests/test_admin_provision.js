'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs/promises'), os=require('node:os'), path=require('node:path');
const {provision,validAdminConfig}=require('../tools/provision-admin');
const {createAuth,verifyPassword}=require('../server/wallet/auth');
const {spawnSync}=require('node:child_process');
const password='fixture-only-long-password-42!';
const username='qa-owner-2026';
const envFrom=s=>Object.fromEntries(s.trim().split('\n').map(line=>line.split('=')));
test('provision generates separate private config, never stores plaintext, supports login and rotation',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'miri-admin-qa-'));
  try {
    const a=await provision(username,password,password,root), b=await provision(username,password,password,root);
    assert.notEqual(a,b);
    for(const file of [a,b]){
if (process.platform === 'win32') {
  for (const target of [file, path.dirname(file)]) {
    const script = `
      $ErrorActionPreference = 'Stop'
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(target, "utf8").toString("base64")}'))
$acl = Get-Acl -LiteralPath $target
      $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
      $allowed = @($sid, 'S-1-5-18', 'S-1-5-32-544')
      $rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))
      if (@($rules | Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -notin $allowed }).Count) { throw 'Unexpected ACL grant' }
      if (@($rules | Where-Object { $_.AccessControlType -eq 'Deny' }).Count) { throw 'Unexpected ACL denial' }
      if (-not @($rules | Where-Object { $_.IdentityReference.Value -eq $sid -and $_.AccessControlType -eq 'Allow' -and ($_.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -eq [System.Security.AccessControl.FileSystemRights]::FullControl }).Count) { throw 'Owner access not verified' }
    `;
    const result = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', env: { ...process.env, MIRI_QA_ACL_PATH: target } });
    assert.equal(result.status, 0, result.stderr || 'Windows ACL check failed');
  }
} else {
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(path.dirname(file))).mode & 0o777, 0o700);
}    }
    const raw=await fs.readFile(a,'utf8'), ea=envFrom(raw), eb=envFrom(await fs.readFile(b,'utf8'));
    assert.ok(!raw.includes(password)); assert.ok(validAdminConfig(ea)); assert.notEqual(ea.WALLET_ADMIN_SECRET,eb.WALLET_ADMIN_SECRET);
    assert.notEqual(ea.WALLET_ADMIN_PASSWORD_HASH,eb.WALLET_ADMIN_PASSWORD_HASH);
    assert.ok(await verifyPassword(password,ea.WALLET_ADMIN_PASSWORD_HASH));
    const auth=createAuth(ea), session=await auth.login(username,password,'qa-ip');
    assert.equal(auth.session({headers:{cookie:'mi_admin='+session.token}}).user,username);
    assert.throws(()=>createAuth(eb).session({headers:{cookie:'mi_admin='+session.token}}),{code:'NOT_LOGGED_IN'});
    await assert.rejects(auth.login(username,'incorrect-password','qa-ip'),{code:'INVALID_CREDENTIALS'});
    assert.match(ea.SESSION_PEPPER,/^[0-9a-f]{64}$/); assert.notEqual(ea.SESSION_PEPPER,eb.SESSION_PEPPER); assert.notEqual(ea.SESSION_PEPPER,ea.WALLET_ADMIN_SECRET);
    const TOTP=require('../server/staff/totp'); assert.match(ea.WALLET_ADMIN_TOTP_SECRET,/^[A-Z2-7]{32}$/); assert.notEqual(ea.WALLET_ADMIN_TOTP_SECRET,eb.WALLET_ADMIN_TOTP_SECRET);
    const now=Date.now(); assert.ok(TOTP.verify(ea.WALLET_ADMIN_TOTP_SECRET,TOTP.hotp(TOTP.base32Decode(ea.WALLET_ADMIN_TOTP_SECRET),Math.floor(now/30000)),now),'MFA key works with an authenticator code');
    assert.equal(validAdminConfig({...ea,WALLET_ADMIN_USER:'administrator'}),false);
    assert.equal(validAdminConfig({...ea,WALLET_ADMIN_SECRET:'weak'}),false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('reject weak, generic or ambiguous credentials without creating files',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'miri-admin-qa-'));
  try{
    for(const [u,p,c] of [['admin',password,password],['a@example.test',password,password],[username,'short','short'],[username,password,'mismatch'],[username,username+'long-password',username+'long-password']])await assert.rejects(provision(u,p,c,root));
    assert.deepEqual(await fs.readdir(root),[]);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('non-interactive or command-line provisioning refused without exposing credentials',()=>{
  const r=spawnSync(process.execPath,[path.join(__dirname,'../tools/provision-admin.js'),'fixture-secret'],{encoding:'utf8'});
  assert.equal(r.status,1);assert.ok(!r.stdout.includes('fixture-secret'));assert.ok(!r.stderr.includes('fixture-secret'));
});

test('R6.8 staging database link: only the Neon staging direct host, never production or the pooler', () => {
  const { checkStagingDbUrl } = require('../tools/provision-admin');
  const ok = checkStagingDbUrl('postgresql://u:p@ep-proud-glade-bfd0dtd4.c-5.us-west-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require');
  assert.match(ok, /sslmode=require/); assert.ok(!ok.includes('channel_binding'));
  assert.match(checkStagingDbUrl('postgres://u:p@ep-proud-glade-bfd0dtd4.c-5.us-west-2.aws.neon.tech/neondb'), /sslmode=require/);
  for (const bad of ['postgresql://u:p@ep-silent-surf-bf0uqfrv.c-5.us-west-2.aws.neon.tech/neondb', 'postgresql://u:p@ep-proud-glade-bfd0dtd4-pooler.c-5.us-west-2.aws.neon.tech/neondb',
    'postgresql://u:p@dpg-x.oregon-postgres.render.com/miri', 'postgresql://ep-proud-glade-bfd0dtd4.c-5.us-west-2.aws.neon.tech/neondb', 'not a url'])
    assert.throws(() => checkStagingDbUrl(bad));
});
test('R6.8 provision writes DATABASE_URL into the private file when given', async () => {
  const os = require('node:os'), fs = require('node:fs/promises'), path = require('node:path'), { provision } = require('../tools/provision-admin');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prov-')), f = await provision('owner.staging', 'a-long-unique-pass-123', 'a-long-unique-pass-123', dir, 'postgresql://u:p@ep-proud-glade-bfd0dtd4.c-5.us-west-2.aws.neon.tech/neondb');
  const t = await fs.readFile(f, 'utf8'); assert.match(t, /^DATABASE_URL=postgresql:\/\/u:p@ep-proud-glade-bfd0dtd4/m); assert.equal(t.trim().split('\n').length, 8); assert.match(t, /^BOOKING_PII_KEY=[0-9a-f]{64}$/m);
  await fs.rm(dir, { recursive: true, force: true });
});

