'use strict';
// Generates the Super Admin (owner) MFA secret on YOUR computer. Works on Windows (PowerShell), macOS and Linux.
//   npm.cmd run make:owner-totp
// 1. Add the printed secret to an authenticator app (Google Authenticator / Microsoft Authenticator): "Enter a setup key", time-based.
// 2. Put the same secret in Render -> Environment -> WALLET_ADMIN_TOTP_SECRET (never in GitHub, never in chat).
// 3. From then on the owner signs in with username + password + the 6-digit code.
const { newSecret, otpauthUri, verify } = require('../server/staff/totp');
const s = newSecret();
if (!verify(s, require('../server/staff/totp').hotp(require('../server/staff/totp').base32Decode(s), Math.floor(Date.now() / 30000)))) throw Error('self-check failed');
process.stdout.write('\nOwner MFA secret (setup key):\n\n  ' + s + '\n\nAuthenticator link (optional):\n  ' + otpauthUri(s, 'owner') + '\n\n' +
  'Keep it private. Close this window after you have added it to the app and to Render (WALLET_ADMIN_TOTP_SECRET).\n\n');
