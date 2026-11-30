'use strict';
// Runs every available test suite one after another and writes the RAW output of each suite to docs/test-logs/<name>.log
// plus docs/test-logs/SUMMARY.txt. Nothing is edited by hand: the logs shipped in the ZIP are exactly what this script wrote.
//   npm run test:all            (needs: npm i --no-save playwright && npx playwright install chromium)
// Environment: SHOTS_DIR=docs/screenshots to also save screenshots. SKIP_BROWSER=1 skips the Chromium suites.
const { spawnSync } = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.resolve(__dirname, '..'), OUT = path.join(ROOT, 'docs', 'test-logs'); fs.mkdirSync(OUT, { recursive: true });
const SUITES = [['01-accounts', 'tests/test_accounts.js', false], ['02-airport-combobox', 'tests/test_airport_combobox.js', true], ['03-wallet-ledger', 'tests/test_wallet_ledger.js', false], ['04-wallet-http', 'tests/test_wallet_http.js', false],
  ['05-wallet-migrations', 'tests/test_wallet_migrations.js', false], ['06-wallet-ui-core-static', 'tests/test_wallet_ui_core.js', false], ['07-wallet-i18n', 'tests/test_wallet_i18n.js', false], ['08-preservation', 'tests/test_preservation.js', false],
  ['09-wallet-ui-browser', 'tests/test_wallet_ui_browser.js', true], ['10-wallet-admin-browser', 'tests/test_wallet_admin_browser.js', true], ['11-legacy-regression-browser', 'tests/test_legacy_regression.js', true],
  ['12-fix-stage3b-regression', 'tests/test_fix_stage3b.js', false], ['13-local-chrome-config', 'tests/test_local_chrome_config.js', false]];
const lines = ['Miri Iran V6 - Stage 3B Part 2 - test run', 'Started: ' + new Date().toISOString(), 'Node ' + process.version + ' on ' + os.platform() + ' ' + os.release(), ''];
// Optional: MIRI_LOCAL_CHROME=1 or CHROME_PATH=<chrome.exe> makes the browser suites use the installed Chrome (tools/playwright-local-chrome.js).
const PRELOAD = path.join(__dirname, 'playwright-local-chrome.js'), wantsLocal = !!(process.env.MIRI_LOCAL_CHROME || process.env.CHROME_PATH);
const browserEnv = (env, browser) => (browser && wantsLocal) ? Object.assign({}, env, { NODE_OPTIONS: ((env.NODE_OPTIONS || '') + ' --require "' + PRELOAD + '"').trim() }) : env;
let bad = 0;
for (const [name, file, browser] of SUITES) {
  if (browser && process.env.SKIP_BROWSER) { lines.push('SKIPPED  ' + name + ' (SKIP_BROWSER)'); continue; }
  const t0 = Date.now(), r = spawnSync(process.execPath, [file], { cwd: ROOT, encoding: 'utf8', env: browserEnv(process.env, browser), maxBuffer: 64 * 1024 * 1024, timeout: 20 * 60 * 1000 }), out = (r.stdout || '') + (r.stderr || '');
  fs.writeFileSync(path.join(OUT, name + '.log'), '$ node ' + file + '\n' + out + '\n[exit code ' + r.status + (r.error ? ', error: ' + r.error.message : '') + ']\n');
  const ls = out.trim().split('\n').filter(Boolean), last = ls.slice().reverse().find(l => /passed|PASSED|FAILED|failed/i.test(l)) || ls.pop() || '';
  lines.push((r.status === 0 ? 'PASSED   ' : 'FAILED   ') + name.padEnd(30) + ' exit ' + r.status + '  ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s  | ' + last.slice(0, 160)); if (r.status !== 0) bad++;
}
lines.push('', bad ? bad + ' SUITE(S) FAILED' : 'ALL SUITES PASSED', 'Finished: ' + new Date().toISOString(), 'NOT RUN HERE: tests/live/* (they need a real PostgreSQL: run npm run test:live and npm run test:wallet-live); legacy suites tests/test*.js of the Part 0 repo (missing from the uploaded ZIP).');
fs.writeFileSync(path.join(OUT, 'SUMMARY.txt'), lines.join('\n') + '\n'); console.log(lines.join('\n')); process.exit(bad ? 1 : 0);
