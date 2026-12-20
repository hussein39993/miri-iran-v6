# .github/workflows/keep-warm.yml — investigation and proposed decision

Status: **APPROVED by the owner (R6.3, 2026-12-21) and applied** in tests/test_preservation.js (157 checks, file must stay absent).
Before the change it reported one failure (`file still exists: .github/workflows/keep-warm.yml`); now it requires the file to stay absent.

## Search (2026-12-21)
- `hussein39993/miri-iran-v6`: full history of every branch (main, stage3c-m2, backup-before-visual-update-20261212,
  visual-preview-20261212, pre-r532-preview-20261218, unified-admin-sandbox-candidate-20261221) and PR refs #1, #2.
  The file never existed in any commit. The only `.github` commits are the R6 backup workflow.
- `hussein39993/miri-iran` (V2): full history, no such file.
- The Stage 3A ZIP that contained it is not available in this session.
- Only its SHA-256 is known: `9022991c1cd07ec40f6dbe33eb002e07f1fd7c6928f53984c80c35e7765c3a69`
  (tests/fixtures/part1-manifest.json). It cannot be recreated byte-for-byte without the original.

## Original purpose (docs/STAGE3A-INSTALL-AR.md §10)
It requested the Render server every 10 minutes, so that the free instance would not sleep. The doc itself calls it optional
("delete it to stop it") and says that only a paid plan really fixes cold starts.

## Assessment
- It keeps a free instance awake on purpose. The owner ruled this out in the R6.2 instructions ("no keep-alive to work around free hosting limits").
- It is not needed for correctness. The frontend already handles cold starts with the "server is waking up" message, retries and timeouts
  (Stage 3A API client; covered by the wallet browser test "waking up").
- **Decision proposed: do not restore and do not replace it.**

## Proposed exact test change (apply only after approval)
In `tests/test_preservation.js`, files that were deliberately retired must stay absent. This is stricter than ignoring them:
if anyone re-adds the file, the test fails.
```js
// Retired on purpose (owner decision R6.2, docs/KEEP-WARM-DECISION.md): must stay ABSENT; re-adding it fails the guard.
const RETIRED = new Set(['.github/workflows/keep-warm.yml']);
for (const [rel, h] of Object.entries(man)) {
  const f = path.join(ROOT, rel);
  if (RETIRED.has(rel)) { ok('retired file stays absent: ' + rel, !fs.existsSync(f)); continue; }
  ok('file still exists: ' + rel, fs.existsSync(f)); if (!fs.existsSync(f)) continue;
  ...unchanged...
}
```
The total number of checks stays the same (157). The "file still exists" check for this one path becomes "retired file stays absent".
