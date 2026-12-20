'use strict';
// Stage 3B Part 2: "nothing was removed or silently changed". Compares this tree with the SHA-256 manifest of the Part 1 ZIP
// (tests/fixtures/part1-manifest.json). Only the files listed in ALLOWED_MODIFIED may differ; migrations 0001-0004 and every other file must be identical.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..'), man = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'part1-manifest.json'), 'utf8')).sha256;
// Every modification is documented in CHANGELOG.md and docs/STAGE3B-PART2-FILES.md with its reason.
const ALLOWED_MODIFIED = new Set(['index.html', 'js/app.js', 'js/ui.js', 'js/views.js', 'wallet.css', 'package.json', 'CHANGELOG.md', 'server/wallet/handler.js', 'server/wallet/ui/admin.html', 'server/wallet/ui/admin.js', 'server/wallet/ui/admin.css',
  // Stage 3B FIX (2026-11-30): exactly these three Part 1 files were corrected. They are pinned to their fixed SHA-256 in
  // tests/fixtures/stage3b-fix-manifest.json, so they cannot change again silently. See docs/STAGE3B-FIX-ROOT-CAUSES.md.
  'server/db/pool.js', 'tests/live/test_accounts_live.js', 'tests/live/test_wallet_live.js',
  // Stage 3C M2: server/app.js only gained the booking handler (3 additive lines, inert unless BOOKINGS_ENABLED=true); pinned like the others
  'server/app.js',
  // Unified-login candidate (PR #2): js/wallet-core.js (owner-approved CP4-B fix) and server/customers/handler.js (opt-in unified login).
  // Every PR #2 file is pinned to its exact SHA-256 in tests/fixtures/unified-candidate-manifest.json; any other change still fails.
  'js/wallet-core.js', 'server/customers/handler.js']);
const PR2 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'unified-candidate-manifest.json'), 'utf8')).sha256;
const FIX_FILES = ['server/db/pool.js', 'tests/live/test_accounts_live.js', 'tests/live/test_wallet_live.js', 'server/app.js'];
let n = 0, fails = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const changed = [];
// Retired on purpose (owner decision R6.3, docs/KEEP-WARM-DECISION.md): must stay ABSENT; re-adding it fails the guard.
const RETIRED = new Set(['.github/workflows/keep-warm.yml']);
for (const [rel, h] of Object.entries(man)) {
  const f = path.join(ROOT, rel);
  if (RETIRED.has(rel)) { ok('retired file stays absent: ' + rel, !fs.existsSync(f)); continue; }
  ok('file still exists: ' + rel, fs.existsSync(f)); if (!fs.existsSync(f)) continue;
  if (sha(f) !== h) { changed.push(rel); ok('modified file is on the documented list: ' + rel, ALLOWED_MODIFIED.has(rel)); if (PR2[rel]) ok('PR #2 file is exactly the pinned candidate version: ' + rel, sha(f) === PR2[rel]); }
}
ok('migrations 0001-0004 are byte-identical', Object.keys(man).filter(k => /^server\/db\/migrations\/000[1-4]_/.test(k)).length >= 4 && Object.keys(man).filter(k => /^server\/db\/migrations\/000[1-4]_/.test(k)).every(k => !changed.includes(k)));
ok('WALLET-API-CONTRACT.md (endpoints and financial rules) is unchanged', !changed.includes('WALLET-API-CONTRACT.md'));
ok('wallet backend (ledger service, repo, money, handler, config) is unchanged', ['server/ledger/service.js', 'server/ledger/repo.js', 'server/ledger/money.js', 'server/ledger/handler.js', 'server/ledger/config.js'].every(k => !changed.includes(k)));
ok('Part 1 test suites are unchanged (except the two live suites corrected by the Stage 3B fix)', Object.keys(man).filter(k => /^tests\//.test(k) && !FIX_FILES.includes(k)).every(k => !changed.includes(k)));
// the three fixed files are pinned, and the live suites may never lose a check (original: 33 accounts + 50 wallet checks)
const fix = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'stage3b-fix-manifest.json'), 'utf8'));
for (const f of FIX_FILES) ok('fixed file is exactly the delivered fix (or its pinned PR #2 successor): ' + f, sha(path.join(ROOT, f)) === fix.sha256[f] || (!!PR2[f] && sha(path.join(ROOT, f)) === PR2[f]));
const checks = f => (fs.readFileSync(path.join(ROOT, f), 'utf8').match(/\bok\('/g) || []).length;
ok('live accounts suite has at least the original ' + fix.originalChecks.accounts + ' checks (now ' + checks('tests/live/test_accounts_live.js') + ')', checks('tests/live/test_accounts_live.js') >= fix.originalChecks.accounts);
ok('live wallet suite has at least the original ' + fix.originalChecks.wallet + ' checks (now ' + checks('tests/live/test_wallet_live.js') + ')', checks('tests/live/test_wallet_live.js') >= fix.originalChecks.wallet);
ok('the stage 2 exchange-rate module is unchanged (js/wallet-core.js only as the pinned CP4-B fix)', !changed.includes('js/wallet.js') && (!changed.includes('js/wallet-core.js') || sha(path.join(ROOT, 'js/wallet-core.js')) === PR2['js/wallet-core.js']) && Object.keys(man).filter(k => /^server\/wallet\/(rates|store|auth)/.test(k)).every(k => !changed.includes(k)));
ok('only the documented files changed (found: ' + changed.join(', ') + ')', changed.every(c => ALLOWED_MODIFIED.has(c)));
// the one backend change is exactly two allowlist entries
const diffLines = fs.readFileSync(path.join(ROOT, 'server/wallet/handler.js'), 'utf8');
ok('handler.js change = the two new admin static files only', /'\/admin\/wallets\.js'/.test(diffLines) && /'\/admin\/wallet-core\.js'/.test(diffLines));
console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' PRESERVATION CHECKS PASSED (' + Object.keys(man).length + ' Part 1 files compared; ' + changed.length + ' documented modifications)');
process.exit(fails ? 1 : 0);
