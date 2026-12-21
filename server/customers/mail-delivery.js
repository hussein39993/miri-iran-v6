'use strict';
// R7.0 real e-mail delivery (prepared for option C). Messages are still written to mail_outbox INSIDE the account transaction, so only committed
// account changes produce mail. A small worker then sends new outbox rows through the provider's HTTPS API (no extra npm dependency):
//   MAIL_DELIVERY=brevo  -> POST https://api.brevo.com/v3/smtp/email   (header api-key)
//   MAIL_DELIVERY=resend -> POST https://api.resend.com/emails          (Bearer)
// Needs MAIL_API_KEY and MAIL_FROM ("Name <address>" or address; the address/domain must be verified at the provider).
// The worker starts from the newest existing row (old sandbox mail is never sent). A row queued in the last seconds before a restart can be missed;
// customers can ask again ("resend verification" / "forgot password"). Logs never contain the address, the link or the key.
const PROVIDERS = {
  brevo: { url: 'https://api.brevo.com/v3/smtp/email', headers: k => ({ 'api-key': k }), body: (f, m) => ({ sender: f.name ? { email: f.email, name: f.name } : { email: f.email }, to: [{ email: m.to_email }], subject: m.subject, textContent: m.body }) },
  resend: { url: 'https://api.resend.com/emails', headers: k => ({ Authorization: 'Bearer ' + k }), body: (f, m) => ({ from: f.name ? f.name + ' <' + f.email + '>' : f.email, to: [m.to_email], subject: m.subject, text: m.body }) }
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
function createMailDelivery({ db, env, fetchImpl = fetch, logger = {}, intervalMs = 5000, batch = 20 }) {
  const mode = String(env.MAIL_DELIVERY || 'off'); if (mode === 'off') return null;
  { const bad = mailProblems(env); if (bad.length) throw new Error('mail delivery misconfigured: ' + bad.join('; ')); }
  const problems = mailProblems(env); if (problems.length) throw new Error('Mail configuration refused: ' + problems.join('; '));
  const P = PROVIDERS[mode], from = parseFrom(env.MAIL_FROM), key = String(env.MAIL_API_KEY);
  let mark = null, timer = null, busy = false; const stats = { sent: 0, failed: 0, lastError: null };
  async function sendOne(m) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetchImpl(P.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...P.headers(key) }, body: JSON.stringify(P.body(from, m)), signal: ctl.signal, redirect: 'manual' });
      if (r.status >= 200 && r.status < 300) { stats.sent++; return true; }
      stats.failed++; stats.lastError = 'HTTP ' + r.status; if (logger.warn) logger.warn('mail delivery failed', { template: m.template, status: r.status }); return r.status >= 400 && r.status < 500 && r.status !== 429;   // 4xx (not 429): do not retry forever
    } catch (e) { stats.failed++; stats.lastError = e && e.name === 'AbortError' ? 'timeout' : 'network'; if (logger.warn) logger.warn('mail delivery error', { template: m.template, error: stats.lastError }); return false; }
    finally { clearTimeout(t); }
  }
  async function tick() {
    if (busy) return; busy = true;
    try {
      if (mark === null) { mark = Number((await db.query('SELECT coalesce(max(id), 0) AS m FROM mail_outbox')).rows[0].m); return; }
      const rows = (await db.query('SELECT id, to_email, template, subject, body FROM mail_outbox WHERE id > $1 ORDER BY id LIMIT $2', [mark, batch])).rows;
      for (const m of rows) { const done = await sendOne(m); if (!done) break; mark = Number(m.id); }   // keep order; a transient failure retries next tick
    } catch (e) { stats.lastError = 'db'; } finally { busy = false; }
  }
  return { start() { if (!timer) { timer = setInterval(tick, intervalMs); timer.unref && timer.unref(); tick(); } }, stop() { clearInterval(timer); timer = null; }, tick, stats, mode };
}
module.exports = { createMailDelivery, mailProblems, parseFrom, PROVIDERS };
