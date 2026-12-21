# RESUME POINT — R6 (for the next session / next account)

Last updated: 2026-12-21 22:xx (Asia/Baghdad), R7.0 on branch `r7.0` (based on release/accounts-only-r69 = R6.9 owner-only production). Owner decision: Snapp Trip primary provider, Charter724 excluded (docs/ROADMAP.md). GitHub, Neon and Render connectors are linked.
Push: `git -c push.negotiate=true push origin HEAD:refs/heads/unified-admin-sandbox-candidate-20261221` (fast-forward only, never force).
main = 599e996 (backup workflow + TLS fix only). PR #2 branch = all R6.x work. Go/No-Go: docs/GO-NO-GO-R7.0.md. Rollout plan: docs/RELEASE-R7.0-PLAN.md. External blockers: docs/EXTERNAL-BLOCKERS.md.

## Resources (never write to production without owner approval)
- Render workspace tea-dc3mnk6c6qcc73b8s2n0:
  - LIVE `miri-iran-v6` srv-dc3n4ivf3r2c73938hng (branch release/accounts-only-r69, 45ab81f, `npm run start:owner`, Neon production) - change only with backup + owner approval.
  - STAGING `miri-iran-staging` srv-dcke1ocs728c73b3vid0 (PR #2 branch, free, auto-deploy off) - https://miri-iran-staging.onrender.com
  - DB `miri-iran-db` dpg-dc4pqpp7lnhs739dt98g-a, Free, expires 2026-12-27 15:10Z (read-only queries only).
- Neon project steep-cell-39040336: `production` br-bitter-credit-bfi768gp (restored data, migrations 1-4, read-only);
  `staging` br-small-feather-bfcwimbm (schema sandbox = data copy 1-9; schema sandbox_staging = app, 1-9);
  test branches ci-r65-integration, ci-r65-integration-2 (keep until the owner finishes reviewing).

## Waiting on the owner
1. Staging secrets: `node tools/provision-admin.js` -> paste the 8 lines in Render (Add from .env) -> Manual Deploy; add GitHub secret
   `STAGING_SESSION_PEPPER` (same SESSION_PEPPER value) so `staging-roles.yml` can run the role check on Render.
2. Approve the production cutover (docs/NEON-MIGRATION-PLAN.md) before 2026-12-27.
3. Snapp Trip sandbox agency account + official hotel Swagger; payment and VPN providers - docs/PROVIDER-REQUIREMENTS.md.

## Next work, in order
1. After secrets: deploy logs + /api/health; push to `ci/staging-roles` (or run the workflow) -> role check on Render; give the owner the /admin link;
   cloud-browser screenshots of staging (phone + desktop).
2. Record results in docs/test-logs/r6.7 and update GO-NO-GO-R6.7.md.
2b. Customer booking screens for Snapp Trip flights (docs/ROADMAP.md item 3); Snapp Trip hotels when the docs arrive.
3. Cutover: repeat the count comparison, fresh backup, then owner-approved switch.
4. Local test DBs: /home/claude/pgup.sh; all PG18 live suites: ROUND=r7.0 /home/claude/scripts/live18.sh (16 suites) (copy in docs/test-logs/r6.6/RESULTS.txt).

## Reproduce the environment (Linux)
```
npm ci && npm i --no-save playwright@1.66.1
export CHROME_PATH=/usr/bin/google-chrome MIRI_LOCAL_CHROME=1
# PostgreSQL 18: npm i --no-save @embedded-postgres/linux-x64@18.7.0-beta.19 ; initdb + pg_ctl -o '-p 5434'
node tools/run-all-tests.js
```

## R7.0 state
- Neon production: migrations 1-11 (0012/0013 NOT applied). Staging + CI branches: 1-13.
- New: server/telecom, server/taxi, server/tickets, server/payments; admin cards telecom/taxi/profit; customer js/services-r7.js.
- Waiting on the owner: production scope A/B/C; update GitHub secret NEW_DATABASE_URL after any Neon password change.
