'use strict';
// Which databases may the destructive live tests use? (They create and drop their own random sandbox_* schemas.)
//  * a loopback database whose name matches the suite's pattern (local runs), or
//  * in CI only: the ONE Neon test-branch host named in NEON_CI_ALLOWED_HOST - direct (not -pooler), *.neon.tech,
//    and never the production host named in NEON_CI_PRODUCTION_HOST.
const assert = require('node:assert/strict');
function assertDisposableDb(url, namePattern) {
  assert.ok(url && process.env.CONFIRM_DISPOSABLE_LOCAL_DB === 'yes', 'Explicit disposable database required (CONFIRM_DISPOSABLE_LOCAL_DB=yes).');
  const u = new URL(url), host = u.hostname;
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(host) && namePattern.test(u.pathname);
  const allowed = process.env.NEON_CI_ALLOWED_HOST || '', prod = process.env.NEON_CI_PRODUCTION_HOST || '';
  const neonCi = !!allowed && !!prod && host === allowed && host !== prod && /\.neon\.tech$/.test(host) && !host.includes('-pooler');
  assert.ok(loopback || neonCi, 'Only a loopback test database or the named Neon CI test branch (never production, never the pooler) is allowed.');
  return { loopback, neonCi };
}
module.exports = { assertDisposableDb };
