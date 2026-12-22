# Domain plan (to do after buying the domain; nothing to buy now)

1. **Buy the domain** at any registrar, e.g. `miri-iran.com`. Keep the registrar account protected with 2-factor authentication.
2. **Website:** Render → miri-iran-v6 → Settings → Custom Domains → add `www.miri-iran.com` and the bare domain. At the registrar, create the DNS records Render shows (CNAME for `www`, A/ALIAS for the bare domain). Render issues the HTTPS certificate automatically.
3. **Code change (one reviewed commit):** the owner-only guard pins the approved site origin (`FRONTEND_URL=https://miri-iran-v6.onrender.com`).
   - Add the new origin to `server/owner-release-guard.js` and the CORS list.
   - Run test:all and Neon CI.
   - Then set `FRONTEND_URL=https://www.miri-iran.com` in Render. E-mail links use FRONTEND_URL.
4. **E-mail sending:**
   - Resend → Domains → add `miri-iran.com` (or `mail.miri-iran.com`).
   - Add its SPF/DKIM (TXT, CNAME) and optional DMARC records at the registrar, then wait for **Verified**.
   - Set `MAIL_FROM=Miri Iran <no-reply@miri-iran.com>`.
   - Only after this does the guard accept `ACCOUNTS_MODE=open`; it refuses open sign-up with the `@resend.dev` test sender.
5. **Checks:** send a test from the admin card "البريد الإلكتروني". Then test sign-up, verification and reset with two outside addresses (Gmail, Outlook) and check they reach the inbox, not spam.
6. **Open accounts:** `ACCOUNTS_MODE=open` (public sign-up). Real bookings and payments still need the providers (docs/PROVIDERS-INTEGRATION.md).
