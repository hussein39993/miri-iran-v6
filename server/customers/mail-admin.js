'use strict';
// R7.0 option C preparation: the OWNER checks real e-mail before customer accounts open.
//   GET  /api/admin/mail/status  -> delivery mode, sender, accounts mode, worker counters (no key, no addresses)
//   POST /api/admin/mail/test    -> one short test message to an address on the owner's list (ACCOUNTS_TEST_EMAILS or MAIL_TEST_TO),
//                                   at most 5 per hour, audited (only the recipient's domain is stored).
// Resend without a domain: MAIL_FROM=onboarding@resend.dev delivers ONLY to the e-mail of the Resend account itself - exactly this test.
const { AppError } = require('../errors');
const { sendMail, parseFrom } = require('./mail-delivery');
const { writeAudit } = require('./audit');

function createMailAdmin({ env = process.env, auth, accounts, accountsMode = null, fetchImpl, now = () => Date.now() }) {
  const sent = [];
  const list = () => String((env.ACCOUNTS_TEST_EMAILS || '') + ',' + (env.MAIL_TEST_TO || '')).split(',').map(x => x.normalize('NFKC').trim().toLowerCase()).filter(Boolean);
  const owns = p => p === '/api/admin/mail/status' || p === '/api/admin/mail/test';
  async function handle(req, res, ctx) {
    const p = new URL(req.url, 'http://x').pathname;
    const s = auth.session(req);   // owner session only (password + MFA); staff sessions are not accepted here
    if (p === '/api/admin/mail/status') {
      if (req.method !== 'GET') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
      const from = parseFrom(env.MAIL_FROM), d = accounts && accounts.mailDelivery;
      ctx.json(res, 200, { delivery: String(env.MAIL_DELIVERY || 'off'), from: from ? from.email : null, testSender: !!(from && /@resend\.dev$/i.test(from.email)),
        accountsMode: accountsMode || 'owner', testAddresses: list().length, worker: d ? { sent: d.stats.sent, failed: d.stats.failed, lastError: d.stats.lastError } : null });
      return true;
    }
    if (req.method !== 'POST') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    auth.csrf(req);
    const b = await ctx.readJson(req), to = String((b && b.to) || '').normalize('NFKC').trim().toLowerCase();
    if (String(env.MAIL_DELIVERY || 'off') === 'off') throw new AppError(409, 'MAIL_NOT_CONFIGURED', 'Real e-mail is not configured (MAIL_DELIVERY is off).');
    if (!to || !list().includes(to)) throw new AppError(400, 'VALIDATION', 'Only addresses on your test list can receive a test message.', { to: 'not_on_list' });
    const t = now(); while (sent.length && t - sent[0] > 3600e3) sent.shift();
    if (sent.length >= 5) throw new AppError(429, 'RATE_LIMITED', 'At most 5 test messages per hour.');
    sent.push(t);
    const lang = ['ar', 'fa', 'en'].includes(b.lang) ? b.lang : 'ar';
    const text = { ar: 'هذه رسالة اختبار من منصة ميري إيران. وصولها يعني أن البريد الحقيقي يعمل.', fa: 'این یک پیام آزمایشی از میری ایران است. رسیدن آن یعنی ایمیل واقعی کار می‌کند.', en: 'This is a test message from Miri Iran. If it arrived, real e-mail works.' }[lang];
    const r = await sendMail({ env, fetchImpl, message: { to_email: to, template: 'mail_test', subject: 'Miri Iran - test e-mail', body: text } });
    if (accounts && accounts.db) await accounts.db.tx(c => writeAudit(c, { actorType: 'admin', actorId: s.user, action: 'mail_test_sent', entityType: 'mail', entityId: to.split('@')[1], meta: { ok: r.ok, status: r.status || null, error: r.ok ? null : r.error } }));
    ctx.json(res, r.ok ? 200 : 502, r.ok ? { ok: true } : { ok: false, error: { code: 'MAIL_PROVIDER_ERROR', message: 'The e-mail provider refused or did not answer (' + r.error + ').' } });
    return true;
  }
  return { owns, handle };
}
module.exports = { createMailAdmin };
