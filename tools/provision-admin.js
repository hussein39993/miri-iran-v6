'use strict';
// Local operator only. Never accepts passwords in CLI arguments or prints secrets.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { Writable } = require('node:stream');
const { hashPassword, parseHash } = require('../server/wallet/auth');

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
  const secret = crypto.randomBytes(32).toString('hex');
  // POSIX permissions are enforced; Windows ACLs must be managed separately.
  if (process.platform === 'win32') throw Error('Run provisioning in WSL/Linux or macOS with a private home directory.');
  const folder = await fs.mkdtemp(path.join(directory, '.miri-admin-'));
  try {
    await fs.chmod(folder, 0o700);
    const file = path.join(folder, '.env');
    await fs.writeFile(file, ['WALLET_ADMIN_USER='+username,'WALLET_ADMIN_PASSWORD_HASH='+hash,'WALLET_ADMIN_SECRET='+secret,'WALLET_ADMIN_SESSION_MIN=30',''].join('\n'), { mode:0o600, flag:'wx' });
    return file;
  } catch (e) {
    await fs.rm(folder, {recursive:true,force:true}); throw e;
  }
}
async function main() {
  if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY) throw Error('Interactive private terminal required; do not pass secrets in arguments or stdin.');
  if (process.platform === 'win32') throw Error('Run in WSL/Linux or macOS.');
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
    process.stdout.write('Created private configuration: '+file+'\nCopy the configuration to protected staging settings only; do not commit or share it. No account or deployment was changed.\n');
  } finally { rl.close(); }
}
if (require.main === module) main().catch(e=>{console.error('Provisioning failed: '+e.message);process.exitCode=1;});
module.exports = { provision, validAdminConfig };
