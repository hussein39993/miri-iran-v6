'use strict';
// R7.1 event e-mails in the customer's language (Arabic, Persian, English), written to mail_outbox and sent by the delivery worker.
// The wallet/booking code is not touched (it is frozen by the preservation tests): this worker READS committed events afterwards.
//   wallet_transactions  deposit / pending_confirm  -> "wallet credited"      refund -> "refund"
//   booking_events       ticketed                   -> "booking confirmed"    cancelled / partially_cancelled -> "booking cancelled"
//   hotel_requests, taxi_requests, booking needs_operator -> one "admin alert" to ADMIN_ALERT_EMAIL (if set)
// Exactly once per event (event_mail_log primary key, same transaction as the outbox row). Events older than the first start are never mailed.
// Bodies carry only what the customer already sees in the app (numbers, amounts); never passport data, tokens or links with secrets.
const T = {
  wallet_credited: { ar: ['تم شحن محفظتك', 'مرحباً،\nتمت إضافة {amount} تومان إلى محفظتك في ميري إيران.\nالرصيد المتاح الآن: {balance} تومان.'],
    fa: ['کیف پول شما شارژ شد', 'سلام،\nمبلغ {amount} تومان به کیف پول میری ایران شما اضافه شد.\nموجودی قابل استفاده: {balance} تومان.'],
    en: ['Your wallet was credited', 'Hello,\n{amount} Toman was added to your Miri Iran wallet.\nAvailable balance: {balance} Toman.'] },
  wallet_refund: { ar: ['تم استرداد مبلغ إلى محفظتك', 'مرحباً،\nأُعيد مبلغ {amount} تومان إلى محفظتك.\nالرصيد المتاح الآن: {balance} تومان.'],
    fa: ['مبلغ به کیف پول شما برگشت', 'سلام،\nمبلغ {amount} تومان به کیف پول شما برگشت داده شد.\nموجودی قابل استفاده: {balance} تومان.'],
    en: ['A refund reached your wallet', 'Hello,\n{amount} Toman was refunded to your wallet.\nAvailable balance: {balance} Toman.'] },
  booking_ticketed: { ar: ['تأكيد حجز الرحلة {no}', 'مرحباً،\nتم تأكيد حجزك رقم {no} وإصدار التذكرة.\nالمبلغ: {amount} تومان.\nيمكنك تنزيل التذكرة من «حجوزاتي».'],
    fa: ['تأیید رزرو پرواز {no}', 'سلام،\nرزرو شماره {no} تأیید و بلیت صادر شد.\nمبلغ: {amount} تومان.\nبلیت را از «سفرهای من» دریافت کنید.'],
    en: ['Flight booking {no} confirmed', 'Hello,\nYour booking {no} is confirmed and the ticket was issued.\nAmount: {amount} Toman.\nDownload the ticket from "My bookings".'] },
  booking_cancelled: { ar: ['إلغاء الحجز {no}', 'مرحباً،\nتم إلغاء الحجز رقم {no}.\nالمبلغ المسترد إلى محفظتك: {amount} تومان.'],
    fa: ['لغو رزرو {no}', 'سلام،\nرزرو شماره {no} لغو شد.\nمبلغ بازگشتی به کیف پول: {amount} تومان.'],
    en: ['Booking {no} cancelled', 'Hello,\nBooking {no} was cancelled.\nRefunded to your wallet: {amount} Toman.'] },
  // R7.2 flight-change notices: sent when the provider reports such an event (booking_events kind schedule_changed / flight_delayed /
  // airline_cancelled). Snapp Trip has no callbacks today, so these are ready but only fire once a provider event is recorded.
  schedule_changed: { ar: ['تغيير في موعد رحلتك {no}', 'مرحباً،\nأبلغتنا شركة الطيران بتغيير في رحلة الحجز {no}.\nالموعد الجديد: {when}\nراجع «حجوزاتي» للتفاصيل.'],
    fa: ['تغییر زمان پرواز {no}', 'سلام،\nایرلاین تغییری در پرواز رزرو {no} اعلام کرد.\nزمان جدید: {when}\nجزئیات در «سفرهای من».'],
    en: ['Schedule change for booking {no}', 'Hello,\nThe airline reported a change to the flight in booking {no}.\nNew time: {when}\nSee "My bookings" for details.'] },
  flight_delayed: { ar: ['تأخير رحلتك {no}', 'مرحباً،\nرحلة الحجز {no} متأخرة.\nالموعد المتوقع: {when}'], fa: ['تأخیر پرواز {no}', 'سلام،\nپرواز رزرو {no} تأخیر دارد.\nزمان تقریبی: {when}'],
    en: ['Flight delayed: booking {no}', 'Hello,\nThe flight in booking {no} is delayed.\nExpected time: {when}'] },
  airline_cancelled: { ar: ['ألغت شركة الطيران رحلتك {no}', 'مرحباً،\nأبلغتنا شركة الطيران بإلغاء رحلة الحجز {no}. سنتواصل معك بشأن البدائل أو الاسترداد.'],
    fa: ['لغو پرواز {no} توسط ایرلاین', 'سلام،\nایرلاین پرواز رزرو {no} را لغو کرد. درباره جایگزین یا استرداد با شما تماس می‌گیریم.'],
    en: ['The airline cancelled booking {no}', 'Hello,\nThe airline cancelled the flight in booking {no}. We will contact you about alternatives or a refund.'] },
  admin_alert: { en: ['Miri Iran admin: {what}', 'Hello,\n{what}\nReference: {no}\nOpen the admin panel to handle it.'] }
};
const TEST_LINE = { ar: '\n\n(بيئة تجريبية: لا توجد مبالغ أو حجوزات حقيقية.)', fa: '\n\n(محیط آزمایشی: مبلغ یا رزرو واقعی وجود ندارد.)', en: '\n\n(Test environment: no real money or bookings.)' };
const fmt = n => Number(n || 0).toLocaleString('en-US');
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] == null ? '' : v[k]));
function render(kind, lang, vars, test) {
  const t = T[kind][lang] || T[kind].en || T[kind].ar; return { subject: fill(t[0], vars), body: fill(t[1], vars) + (test ? (TEST_LINE[lang] || TEST_LINE.en) : '') };
}
const ALERT = { hotel_request: 'New hotel request', taxi_request: 'New taxi request', needs_operator: 'A booking needs a manual check' };

function createEventMail({ db, env = process.env, logger = {}, intervalMs = 15000, batch = 50 }) {
  const admin = String(env.ADMIN_ALERT_EMAIL || '').trim().toLowerCase(), test = env.WALLET_ENV !== 'production';
  let timer = null, busy = false; const stats = { mailed: 0, lastError: null };
  let cipher = null; try { if (env.BOOKING_PII_KEY) cipher = require('../booking/crypto').createPiiCipher(env.BOOKING_PII_KEY); } catch (_) { cipher = null; }
  const otherOf = r => { const n = r.notify; if (!n || n.to !== 'other' || !n.enc || !cipher) return null; try { const d = JSON.parse(cipher.decrypt(n.enc, r.bid + ':notify')); return d.email || null; } catch (_) { return null; } };
  async function start() { await db.query("INSERT INTO event_mail_log (source, ref) VALUES ('start', 'start') ON CONFLICT DO NOTHING"); }
  // one e-mail per (source, ref); outbox + log in one transaction
  async function queue(c, source, ref, to, lang, kind, vars) {
    const ins = await c.query('INSERT INTO event_mail_log (source, ref) VALUES ($1, $2) ON CONFLICT DO NOTHING', [source, ref]);
    if (!ins.rowCount || !to) return false;
    const m = render(kind, ['ar', 'fa', 'en'].includes(lang) ? lang : 'ar', vars, test);
    await c.query('INSERT INTO mail_outbox (to_email, template, lang, subject, body) VALUES ($1, $2, $3, $4, $5)', [to, kind, lang || 'ar', m.subject, m.body]);
    stats.mailed++; return true;
  }
  async function tick() {
    if (busy) return; busy = true;
    try {
      const since = (await db.query("SELECT created_at FROM event_mail_log WHERE source = 'start'")).rows[0]; if (!since) return;
      const tx = (await db.query(`SELECT t.id::text, t.kind, t.amount::text, t.available_after::text, c.email, c.preferred_lang FROM wallet_transactions t JOIN wallets w ON w.id = t.wallet_id JOIN customers c ON c.id = w.customer_id
        WHERE t.created_at >= $1 AND t.kind IN ('deposit', 'pending_confirm', 'refund') AND NOT EXISTS (SELECT 1 FROM event_mail_log l WHERE l.source = 'wallet_tx' AND l.ref = t.id::text) ORDER BY t.created_at LIMIT $2`, [since.created_at, batch])).rows;
      for (const r of tx) await db.tx(c => queue(c, 'wallet_tx', r.id, r.email, r.preferred_lang, r.kind === 'refund' ? 'wallet_refund' : 'wallet_credited', { amount: fmt(r.amount), balance: fmt(r.available_after) }));
      const ev = (await db.query(`SELECT e.id::text, e.kind, e.to_status, e.detail, b.id::text AS bid, b.booking_no, b.total_toman::text, b.price_snapshot->'notify' AS notify, c.email, c.preferred_lang FROM booking_events e JOIN flight_bookings b ON b.id = e.booking_id JOIN customers c ON c.id = b.customer_id
        WHERE e.at >= $1 AND (e.kind IN ('ticketed', 'cancelled', 'partially_cancelled', 'needs_operator', 'schedule_changed', 'flight_delayed', 'airline_cancelled')) AND NOT EXISTS (SELECT 1 FROM event_mail_log l WHERE l.source = 'booking_event' AND l.ref = e.id::text) ORDER BY e.id LIMIT $2`, [since.created_at, batch])).rows;
      const CHANGE = new Set(['schedule_changed', 'flight_delayed', 'airline_cancelled']);
      for (const r of ev) await db.tx(async c => {
        if (r.kind === 'needs_operator') return queue(c, 'booking_event', r.id, admin, 'en', 'admin_alert', { what: ALERT.needs_operator, no: r.booking_no });
        const kind = CHANGE.has(r.kind) ? r.kind : r.kind === 'ticketed' ? 'booking_ticketed' : 'booking_cancelled';
        const vars = { no: r.booking_no, amount: fmt(r.kind === 'ticketed' ? r.total_toman : (r.detail && r.detail.refundToman) || 0), when: (r.detail && r.detail.newTime) || '—' };
        const sent = await queue(c, 'booking_event', r.id, r.email, r.preferred_lang, kind, vars);
        // R7.2 the person the customer chose to inform (encrypted in the booking); the delivery worker still sends only to allowed test addresses
        const other = sent && otherOf(r); if (other) await queue(c, 'booking_event', r.id + ':other', other, r.preferred_lang, kind, vars);
        return sent;
      });
      if (admin) for (const [src, table, no] of [['hotel_request', 'hotel_requests', 'request_no'], ['taxi_request', 'taxi_requests', 'request_no']]) {
        const rows = (await db.query(`SELECT ${no} AS no FROM ${table} q WHERE q.created_at >= $1 AND NOT EXISTS (SELECT 1 FROM event_mail_log l WHERE l.source = $2 AND l.ref = q.${no}) ORDER BY q.created_at LIMIT $3`, [since.created_at, src, batch])).rows;
        for (const r of rows) await db.tx(c => queue(c, src, r.no, admin, 'en', 'admin_alert', { what: ALERT[src], no: r.no }));
      }
    } catch (e) {
      if (e && e.code === '42P01') return;   // migration 0014 not applied yet
      stats.lastError = e && e.code ? 'db ' + e.code : 'error'; if (logger.warn) logger.warn('event mail failed', { code: e && e.code });
    } finally { busy = false; }
  }
  return { start: async () => { try { await start(); } catch (e) { if (!(e && e.code === '42P01')) throw e; } if (!timer) { timer = setInterval(() => { tick().catch(() => {}); }, intervalMs); if (timer.unref) timer.unref(); } },
    stop: () => { if (timer) clearInterval(timer); timer = null; }, tick, stats, render };
}
module.exports = { createEventMail, render, T };
