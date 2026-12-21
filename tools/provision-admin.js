'use strict';
// Local operator only. Never accepts passwords in CLI arguments or prints secrets.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { Writable } = require('node:stream');
const { hashPassword, parseHash } = require('../server/wallet/auth');
const TOTP = require('../server/staff/totp');   // R6.6: the Super Admin MFA key is generated with the account

function validUsername(username) {
  return typeof username === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{5,39}$/.test(username) &&
    !/^(admin|administrator|root|operator|test|customer|user)$/i.test(username);
}
function validAdminConfig(env) {
  return validUsername(env.WALLET_ADMIN_USER) && !!parseHash(env.WALLET_ADMIN_PASSWORD_HASH) &&
    /^[a-f0-9]{64}$/.test(env.WALLET_ADMIN_SECRET || '');
}
async function provision(username, password, confirmation, directory = os.homedir()) {
  if (!validUsername(username)) throw Error('Choose a unique non-email username (6–40 characters); generic names are refused.');
  if (typeof password !== 'string' || password.length < 16 || password.length > 128 ||
      !password.trim() || password.toLowerCase().includes(username.toLowerCase()) ||
      password !== confirmation) throw Error('Use a unique password of 16–128 characters, not containing the username, and confirm it exactly.');
  const hash = await hashPassword(password);
  const secret = crypto.randomBytes(32).toString('hex'), pepper = crypto.randomBytes(32).toString('hex'), totp = TOTP.newSecret();
  // POSIX: folder 0700 + file 0600. Windows (R6.6): the file is created inside the user's own profile folder (C:\Users\<name>),
  // which Windows restricts to that user (plus SYSTEM/Administrators) by default; chmod is a no-op there.
  const folder = await fs.mkdtemp(path.join(directory, '.miri-admin-'));
  try {
    await fs.chmod(folder, 0o700);
    const file = path.join(folder, '.env');
    await fs.writeFile(file, ['WALLET_ADMIN_USER='+username,'WALLET_ADMIN_PASSWORD_HASH='+hash,'WALLET_ADMIN_SECRET='+secret,'WALLET_ADMIN_TOTP_SECRET='+totp,'WALLET_ADMIN_SESSION_MIN=30','SESSION_PEPPER='+pepper,''].join('\n'), { mode:0o600, flag:'wx' });
    return file;
  } catch (e) {
    await fs.rm(folder, {recursive:true,force:true}); throw e;
  }
}
async function main() {
  if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY) throw Error('Interactive private terminal required; do not pass secrets in arguments or stdin.');
  let muted = false;
  const out = new Writable({write(chunk, encoding, done) { if (!muted) process.stdout.write(chunk); done(); }});
  const rl = readline.createInterface({input:process.stdin,output:out,terminal:true,historySize:0});
  const ask = (prompt, hidden) => new Promise(resolve => {
    process.stdout.write(prompt);
    muted = hidden;
    rl.question('', answer => { muted=false; if(hidden) process.stdout.write('\n'); resolve(answer); });
  });
  try {
    const username = await ask('Unique admin username: ', false);
    const password = await ask('New password (hidden): ', true);
    const confirmation = await ask('Confirm password (hidden): ', true);
    const file = await provision(username,password,confirmation);
    const totp = (await fs.readFile(file, 'utf8')).match(/^WALLET_ADMIN_TOTP_SECRET=([A-Z2-7]+)$/m)[1];
    process.stdout.write('\nCreated private configuration: '+file+'\n\nMFA setup key for your authenticator app (Google/Microsoft Authenticator -> "Enter a setup key", time based):\n\n  '+totp+'\n\n'+
      'Next: copy the 6 lines of that file into Render -> Environment (staging service only), then DELETE the file and close this window.\nNever commit or share it. No account or deployment was changed.\n');
  } finally { rl.close(); }
}
if (require.main === module) main().catch(e=>{console.error('Provisioning failed: '+e.message);process.exitCode=1;});
module.exports = { provision, validAdminConfig };
