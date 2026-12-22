'use strict';
// R7.0 real e-mail delivery (prepared for option C). Messages are still written to mail_outbox INSIDE the account transaction, so only committed
// account changes produce mail. A small worker then sends new outbox rows through the provider's HTTPS API (no extra npm dependency):
//   MAIL_DELIVERY=brevo  -> POST https://api.brevo.com/v3/smtp/email   (header api-key)
//   MAIL_DELIVERY=resend -> POST https://api.resend.com/emails          (Bearer)
// Needs MAIL_API_KEY and MAIL_FROM ("Name <address>" or address; the address/domain must be verified at the provider).
// The worker starts from the newest existing row (old sandbox mail is never sent). A row queued in the last seconds before a restart can be missed;
// customers can ask again ("resend verification" / "forgot password"). Logs never contain the address, the link or the key.
const PROVIDERS = {
  // R7.2: an optional attachment list [{ filename, content: Buffer }] (ticket PDFs sent on request; never stored in mail_outbox)
  brevo: { url: 'https://api.brevo.com/v3/smtp/email', headers: k => ({ 'api-key': k }), body: (f, m) => ({ sender: f.name ? { email: f.email, name: f.name } : { email: f.email }, to: [{ email: m.to_email }], subject: m.subject, textContent: m.body,
    ...(m.attachments ? { attachment: m.attachments.map(a => ({ name: a.filename, content: a.content.toString('base64') })) } : {}) }) },
  resend: { url: 'https://api.resend.com/emails', headers: k => ({ Authorization: 'Bearer ' + k }), body: (f, m) => ({ from: f.name ? f.name + ' <' + f.email + '>' : f.email, to: [m.to_email], subject: m.subject, text: m.body,
    ...(m.attachments ? { attachments: m.attachments.map(a => ({ filename: a.filename, content: a.content.toString('base64') })) } : {}) }) }
};
function parseFrom(s) {
  const t = String(s || '').trim(), m = /^(.{1,80}?)\s*<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]{2,})>$/.exec(t);
  if (m) return { name: m[1].replace(/["<>]/g, '').trim(), email: m[2] };
  return /^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]{2,}$/.test(t) ? { name: '', email: t } : null;
}
function mailProblems(env) {
  const mode = String(env.MAIL_DELIVERY || 'off');
  if (mode === 'off') return [];
  const p = [];
  if (!PROVIDERS[mode]) p.push('MAIL_DELIVERY must be off, brevo or resend');
  if (!/^[A-Za-z0-9._-]{20,200}$/.test(String(env.MAIL_API_KEY || ''))) p.push('MAIL_API_KEY missing or malformed');
  if (!parseFrom(env.MAIL_FROM)) p.push('MAIL_FROM must be "Name <address>" or an address verified at the provider');
  if (!/^https:\/\//.test(String(env.FRONTEND_URL || ''))) p.push('FRONTEND_URL must be https so links in e-mails are safe');
  return p;
}
// One message through the configured provider. Never logs or returns the address, the body or the key.
async function sendMail({ env, fetchImpl = fetch, message: m, timeoutMs = 15000 }) {
  const mode = String(env.MAIL_DELIVERY || 'off'), P = PROVIDERS[mode];
  if (!P || mailProblems(env).length) return { ok: false, error: 'not_configured', permanent: false };
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(P.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...P.headers(String(env.MAIL_API_KEY)) },
      body: JSON.stringify(P.body(parseFrom(env.MAIL_FROM), m)), signal: ctl.signal, redirect: 'manual' });
    if (r.status >= 200 && r.status < 300) return { ok: true, status: r.status };
    return { ok: false, status: r.status, error: 'HTTP ' + r.status, permanent: r.status >= 400 && r.status < 500 && r.status !== 429 };
  } catch (e) { return { ok: false, error: e && e.name === 'AbortError' ? 'timeout' : 'network', permanent: false }; }
  finally { clearTimeout(t); }
}
// R7.1 recipient guard, shared with direct sends (R7.2 ticket e-mail)
function recipientGuard(env) {
  const listed = new Set(String([env.ACCOUNTS_TEST_EMAILS, env.MAIL_TEST_TO, env.ADMIN_ALERT_EMAIL].filter(Boolean).join(',')).split(',').map(x => x.normalize('NFKC').trim().toLowerCase()).filter(Boolean));
  const restricted = env.ACCOUNTS_MODE === 'test' || /@resend\.dev>?$/i.test(String(env.MAIL_FROM || '').trim());
  return to => !restricted || listed.has(String(to || '').normalize('NFKC').trim().toLowerCase());
}
function createMailDelivery({ db, env, fetchImpl = fetch, logger = {}, intervalMs = 5000, batch = 20 }) {
  const mode = String(env.MAIL_DELIVERY || 'off'); if (mode === 'off') return null;
  { const bad = mailProblems(env); if (bad.length) throw new Error('mail delivery misconfigured: ' + bad.join('; ')); }
  let mark = null, timer = null, busy = false; const stats = { sent: 0, failed: 0, skipped: 0, lastError: null };
  // R7.1 recipient guard: in the accounts TEST stage, or with Resend's test sender (onboarding@resend.dev), only addresses the owner listed
  // (ACCOUNTS_TEST_EMAILS, MAIL_TEST_TO, ADMIN_ALERT_EMAIL) are ever sent to; any other outbox row is skipped, never delivered.
  const listed = new Set(String([env.ACCOUNTS_TEST_EMAILS, env.MAIL_TEST_TO, env.ADMIN_ALERT_EMAIL].filter(Boolean).join(',')).split(',').map(x => x.normalize('NFKC').trim().toLowerCase()).filter(Boolean));
  const restricted = env.ACCOUNTS_MODE === 'test' || /@resend\.dev>?$/i.test(String(env.MAIL_FROM || '').trim());
  const allowed = to => !restricted || listed.has(String(to || '').normalize('NFKC').trim().toLowerCase());
  async function sendOne(m) {
    const r = await sendMail({ env, fetchImpl, message: m });
    if (r.ok) { stats.sent++; return true; }
    stats.failed++; stats.lastError = r.error; if (logger.warn) logger.warn('mail delivery failed', { template: m.template, error: r.error });
    return r.permanent;   // 4xx (not 429): do not retry this row forever; 429/5xx/network: retry next tick
  }
  async function tick() {
    if (busy) return; busy = true;
    try {
      if (mark === null) { mark = Number((await db.query('SELECT coalesce(max(id), 0) AS m FROM mail_outbox')).rows[0].m); return; }
      const rows = (await db.query('SELECT id, to_email, template, subject, body FROM mail_outbox WHERE id > $1 ORDER BY id LIMIT $2', [mark, batch])).rows;
      for (const m of rows) { if (!allowed(m.to_email)) { stats.skipped++; mark = Number(m.id); continue; } const done = await sendOne(m); if (!done) break; mark = Number(m.id); }   // keep order; a transient failure retries next tick
    } catch (e) { stats.lastError = 'db'; } finally { busy = false; }
  }
  return { start() { if (!timer) { timer = setInterval(tick, intervalMs); timer.unref && timer.unref(); tick(); } }, stop() { clearInterval(timer); timer = null; }, tick, stats, mode };
}
module.exports = { createMailDelivery, sendMail, mailProblems, parseFrom, recipientGuard, PROVIDERS };
