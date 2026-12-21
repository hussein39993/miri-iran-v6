'use strict';
const { AppError } = require('./errors');
// In-app customer notifications (R6.6). Written in the SAME transaction as the event that causes them, so a notification
// exists exactly when its event committed. The text is chosen by the client from `kind` (+ params) in the customer's language.
const KINDS = new Set(['hotel_request_received', 'hotel_request_status', 'vpn_delivered', 'vpn_failed', 'vpn_refunded', 'booking_resolved', 'telecom_fulfilled', 'telecom_failed', 'telecom_refunded', 'taxi_request_received', 'taxi_request_status']);
async function notify(c, customerId, kind, params = {}) {
  if (!KINDS.has(kind)) throw new Error('unknown notification kind ' + kind);
  const safe = {}; for (const [k, v] of Object.entries(params)) if (/^[a-zA-Z]{2,20}$/.test(k) && (typeof v === 'string' ? v.length <= 60 : Number.isSafeInteger(v))) safe[k] = v;
  const has = (await c.query("SELECT to_regclass(current_schema() || '.customer_notifications') IS NOT NULL AS ok")).rows[0].ok;
  if (!has) return null;   // migration 0009 not applied yet: the event itself still commits
  return (await c.query('INSERT INTO customer_notifications (customer_id, kind, params) VALUES ($1, $2, $3) RETURNING id', [customerId, kind, safe])).rows[0].id;
}
async function list(db, customerId, limit = 30) {
  return (await db.query('SELECT id::text, kind, params, created_at, read_at FROM customer_notifications WHERE customer_id = $1 ORDER BY id DESC LIMIT $2', [customerId, Math.min(100, Math.max(1, limit))])).rows;
}
async function markRead(db, customerId, ids) {
  if (!Array.isArray(ids) || ids.length > 100 || !ids.every(x => typeof x === 'string' && /^\d{1,18}$/.test(x))) throw new AppError(400, 'VALIDATION', 'ids must be a list of notification ids.', { ids: 'invalid' });
  const r = await db.query('UPDATE customer_notifications SET read_at = now() WHERE customer_id = $1 AND id = ANY($2::bigint[]) AND read_at IS NULL', [customerId, ids]);   // own rows only
  return { marked: r.rowCount };
}
module.exports = { notify, list, markRead, KINDS };
