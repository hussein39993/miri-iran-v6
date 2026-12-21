'use strict';
// R6.4 operator resolution of stuck bookings (decision D5). Used when the provider cannot be asked automatically (assisted mode, no lookup)
// or an operator has definite evidence from the provider. Rules:
//  * only from states that wait for a human or an unknown answer; only along the state machine (also enforced by the database trigger);
//  * every resolution needs written evidence; reserved needs the provider reference, ticketed needs the ticket number;
//  * money moves use the SAME idempotency keys as the automatic path (bk:<no>:capture / bk:<no>:release): never twice;
//  * permissions are checked by the caller: 'reserved' = bookings.manage; 'ticketed'/'failed' move money = owner only (wallets.manage).
const { AppError } = require('../errors');
const { createLedgerService } = require('../ledger/service');
const { writeAudit } = require('../customers/audit');
const S = require('./states'), { store } = require('./store');
const { notify } = require('../notify');
const FROM = { reserved: ['awaiting_operator', 'provider_unknown', 'ticket_unknown'], ticketed: ['provider_unknown', 'ticket_unknown'], failed: ['awaiting_operator', 'provider_unknown', 'ticket_unknown'] };
const REF = /^[A-Za-z0-9._:\/-]{3,60}$/;
const MONEY = new Set(['ticketed', 'failed']);

function validate(b) {
  if (!b || typeof b !== 'object' || typeof b.bookingNo !== 'string' || !/^BK-[A-Z2-9]{8}$/.test(b.bookingNo)) throw new AppError(400, 'VALIDATION', 'bookingNo is required.', { bookingNo: 'invalid' });
  if (!FROM[b.outcome]) throw new AppError(400, 'VALIDATION', 'outcome must be reserved, ticketed or failed.', { outcome: 'invalid' });
  if (typeof b.evidence !== 'string' || b.evidence.trim().length < 10 || b.evidence.length > 500) throw new AppError(400, 'VALIDATION', 'Describe the evidence from the provider (10-500 characters).', { evidence: 'required' });
  if (b.outcome === 'reserved' && !(typeof b.providerRef === 'string' && REF.test(b.providerRef))) throw new AppError(400, 'VALIDATION', 'The provider booking reference is required.', { providerRef: 'required' });
  if (b.outcome === 'ticketed' && !(typeof b.ticketNo === 'string' && REF.test(b.ticketNo))) throw new AppError(400, 'VALIDATION', 'The ticket number is required.', { ticketNo: 'required' });
  return { no: b.bookingNo, outcome: b.outcome, evidence: b.evidence.trim(), providerRef: b.providerRef || null, ticketNo: b.ticketNo || null };
}
function createOperatorResolver({ db, ledgerRepo, ledgerCfg, now = () => new Date() }) {
  const ledgerIn = c => createLedgerService({ db: { tx: fn => fn(c), query: (...a) => c.query(...a) }, repo: ledgerRepo, cfg: ledgerCfg, now });
  const SYS = { type: 'system', id: 'booking-operator' };
  async function resolve(actor, body, ctx = {}) {
    const v = validate(body);
    return db.tx(async c => {
      const id = (await c.query('SELECT id FROM flight_bookings WHERE booking_no = $1', [v.no])).rows[0];
      if (!id) throw new AppError(404, 'NOT_FOUND', 'Booking not found.');
      const b = await store.lock(c, id.id);
      if (b.status === v.outcome) return { bookingNo: b.booking_no, status: b.status, idempotentReplay: true };
      if (!FROM[v.outcome].includes(b.status) || !S.canTransition(b.status, v.outcome)) throw new AppError(409, 'NOT_RESOLVABLE', 'This booking cannot be resolved that way from status ' + b.status + '.');
      const detail = { by: actor.actorId, evidence: v.evidence, providerRef: v.providerRef, ticketNo: v.ticketNo };
      if (v.outcome === 'reserved') {
        if (b.reservation_id) await store.extendReservation(c, b.reservation_id, 24 * 3600 * 1000);
        await store.setStatus(c, b.id, 'reserved', { provider_ref: v.providerRef });
      } else if (v.outcome === 'ticketed') {
        const cap = await ledgerIn(c).capture({ actor: SYS, ctx, idemKey: 'bk:' + b.booking_no + ':capture', reservationId: b.reservation_id, amount: null, description: 'Ticket issued ' + b.booking_no + ' (operator)' });
        await store.setStatus(c, b.id, 'ticketed', { capture_tx_id: cap.transaction.id }); detail.captureTxId = cap.transaction.id;
      } else {
        if (b.reservation_id) await ledgerIn(c).release({ actor: SYS, ctx, idemKey: 'bk:' + b.booking_no + ':release', reservationId: b.reservation_id, amount: null, description: 'Booking ' + b.booking_no + ' failed (operator)' });
        await store.setStatus(c, b.id, 'failed');
      }
      await store.addEvent(c, b.id, { kind: 'operator_resolved', actor: { type: 'admin', id: actor.actorId }, detail }, b.status, v.outcome);
      await writeAudit(c, { actorType: 'admin', actorId: actor.actorId, action: 'booking_operator_resolved', entityType: 'booking', entityId: b.booking_no, ipHash: ctx.ipHash || null, meta: { from: b.status, to: v.outcome, ...detail } }, now);
      await notify(c, b.customer_id, 'booking_resolved', { bookingNo: b.booking_no, status: v.outcome });
      return { bookingNo: b.booking_no, status: v.outcome, idempotentReplay: false };
    });
  }
  async function detail(no) {
    if (typeof no !== 'string' || !/^BK-[A-Z2-9]{8}$/.test(no)) throw new AppError(400, 'VALIDATION', 'bookingNo is invalid.');
    const b = (await db.query(`SELECT b.id, b.booking_no, b.status, b.mode, b.provider, b.provider_ref, b.total_toman::text, b.fare_toman::text, b.platform_fee_toman::text, b.created_at, b.updated_at, c.customer_no,
      (SELECT count(*)::int FROM booking_passengers p WHERE p.booking_id = b.id) AS passengers FROM flight_bookings b JOIN customers c ON c.id = b.customer_id WHERE b.booking_no = $1`, [no])).rows[0];
    if (!b) throw new AppError(404, 'NOT_FOUND', 'Booking not found.');
    const events = (await db.query('SELECT kind, from_status, to_status, actor_type, actor_id, at FROM booking_events WHERE booking_id = $1 ORDER BY id', [b.id])).rows;
    const resolvable = Object.entries(FROM).filter(([, f]) => f.includes(b.status)).map(([o]) => ({ outcome: o, moneyMove: MONEY.has(o) }));
    delete b.id; return { booking: b, events, resolvable };   // no passenger names or documents
  }
  return { resolve, detail, MONEY };
}
module.exports = { createOperatorResolver, validate, FROM, MONEY };
