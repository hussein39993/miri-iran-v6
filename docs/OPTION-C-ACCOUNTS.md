# Option C - opening accounts (prepared in R7.0, switched OFF in production)

Everything is in the code and tested. Production runs `ACCOUNTS_MODE=owner` (default when the variable is absent).
Commercial operations (bookings, payments, top-up orders, taxi requests, VPN orders, deposit requests) stay closed in **every** mode.

| ACCOUNTS_MODE | Who can sign in | Needs |
|---|---|---|
| `owner` (now) | the owner only (password + MFA) | nothing |
| `test` | owner, staff and agents (password + MFA), and customers whose e-mail is in `ACCOUNTS_TEST_EMAILS` (max 10) | real e-mail (`MAIL_DELIVERY=resend`), `ACCOUNTS_TEST_EMAILS` |
| `open` | everyone may register | real e-mail **from your own verified domain** (the guard refuses `@resend.dev`) |

The server refuses to start if a mode's needs are missing (`server/owner-release-guard.js`).

## Step 1 - real e-mail without buying a domain (Resend test sender)
1. Create a free account at resend.com with **your own e-mail address** (this is the only address the test sender can reach).
2. In Resend: API Keys -> Create API key (permission: Sending access). Copy it.
3. In Render -> miri-iran-v6 -> Environment, add (you type the values; never send them in chat):
   - `MAIL_DELIVERY` = `resend`
   - `MAIL_API_KEY` = the key from step 2
   - `MAIL_FROM` = `Miri Iran <onboarding@resend.dev>`
   - `MAIL_TEST_TO` = the e-mail you used at Resend
4. Save and deploy. In the admin panel, card **"البريد الإلكتروني"**: enter that address -> "إرسال رسالة اختبار". The message must arrive (check spam).

## Step 2 - test sign-up, verification and password reset on the live site (still closed to the public)
1. In Render add `ACCOUNTS_MODE` = `test` and `ACCOUNTS_TEST_EMAILS` = your Resend e-mail. Deploy.
2. On the site: Profile -> create an account with that e-mail -> open the e-mail -> the link activates the account -> sign in.
3. "Forgot password" -> e-mail -> link -> new password -> sign in with it (the old password no longer works).
4. Any other address is refused (sign-up, sign-in and reset).
5. Staff and agents created in the panel can now sign in with password + MFA and see only what their permissions allow.
6. To close again: set `ACCOUNTS_MODE` = `owner` (or remove it) and deploy.

## Step 3 - commercial launch (after the domain is bought)
1. Buy the domain; in Resend -> Domains -> add it, put the DNS records it shows at your domain registrar, wait for "Verified".
2. `MAIL_FROM` = `Miri Iran <no-reply@your-domain>`; if the site moves to that domain also update `FRONTEND_URL` (code change in the guard, which pins the approved origin).
3. `ACCOUNTS_MODE` = `open`. Commerce still needs the approved providers (see docs/PROVIDERS-INTEGRATION.md).

## Evidence
- `tests/live/test_accounts_open_live.js` (PostgreSQL 18, production runtime shape, Resend API recorded): sign-up -> verification mail ->
  verify (once) -> sign-in -> reset mail -> new password, old refused, old session ended; unlisted addresses refused with no mail sent;
  agent with MFA limited to its permissions; customer mail unreadable in the panel; owner test-mail tool only to listed addresses; commerce 403.
- `tests/test_owner_release_guard.js`: routes per mode and start-up refusals.
