'use strict';
// Stage 3C milestone 2 - MOCKED tests (no PostgreSQL, no network). The booking service runs on top of the same in-memory PostgreSQL emulation as the wallet tests
// (row locks, rollback of every write of a failed transaction, wallet-vs-ledger check at commit), so booking rows, wallet movements and audit rows really share one transaction.
// They prove the LOGIC and the interleaving. The real SQL is proven only by tests/live/test_booking_m2_live.js (NOT RUN by the author).
const crypto = require('crypto');
const { AppError } = require('../server/errors');
const { loadLedgerConfig } = require('../server/ledger/config');
const { createLedgerService } = require('../server/ledger/service');
const { createFakeLedger } = require('./helpers/fake_ledger');
const { createFakeBookingStore } = require('./helpers/fake_booking_store');
const { createBookingService } = require('../server/booking/service');
const { createBookingHandler } = require('../server/booking/handler');
const { loadBookingConfig } = require('../server/booking/config');
const { MockProvider } = require('../server/booking/mock-provider');
const { createPiiCipher } = require('../server/booking/crypto');
let n = 0, fails = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };
const errOf = async p => { try { await p; return null; } catch (e) { return e; } };
const code = async p => { const e = await errOf(p); return e ? (e.code || 'ERR') : 'none'; };
const PII = crypto.randomBytes(32).toString('hex'); let kk = 0; const key = () => 'm2-key-' + String(++kk).padStart(8, '0');
const ADMIN = { type: 'admin', id: 'boss' };

function rig({ env = {}, provider = {}, funds = 30000000, logger } = {}) {
  const F = createFakeLedger(), lcfg = loadLedgerConfig({}), now = () => new Date(F.clock.t), store = createFakeBookingStore(F);
  const ledger = createLedgerService({ db: F.db, repo: F.repo, cfg: lcfg, now }), cfg = loadBookingConfig({ BOOKINGS_ENABLED: 'true', BOOKING_PII_KEY: PII, ...env });
  const prov = new MockProvider(provider), bsvc = createBookingService({ db: F.db, store, ledgerRepo: F.repo, ledgerCfg: lcfg, provider: prov, cfg, now, providerTimeoutMs: 300, logger });
  const mkCust = () => F.addCustomer(), A = mkCust(), R = { F, ledger, store, prov, bsvc, cfg, A, ctx: { ipHash: 'iphash' }, now };
  R.wal = c => F.st.wallets.find(w => w.customerId === (c || A).id);
  R.fund = async (amount, c) => { await ledger.deposit({ actor: ADMIN, ctx: R.ctx, idemKey: key(), target: { customerNo: (c || A).customer_no }, amount, reference: null, description: 'm2 funding' }); };
  R.pax = (k, tag = '') => Array.from({ length: k }, (_, i) => ({ firstName: 'Ali', lastName: 'Hassan' + tag, birthDate: '1990-05-0' + (1 + (i % 9)), documentNumber: 'A' + String(1234567 + i) + tag.toUpperCase(), documentExpiry: '2031-01-01' }));
  R.body = (k = 1, extra = {}) => ({ offerId: 'MOCK-BGW-IKA-1', expectedFareToman: 4200000 * k, refundPolicy: R.policy || 'platform_fee_refundable', acceptedRefundPolicy: true, passengers: R.pax(k), ...extra });
  R.create = (k = 1, o = {}) => bsvc.createAndProcess({ customerId: (o.cust || A).id, idemKey: o.key || key(), body: o.body || R.body(k), ctx: R.ctx });
  R.raw = (o = {}) => bsvc.createBooking({ customerId: (o.cust || A).id, idemKey: o.key || key(), body: o.body || R.body(1), ctx: R.ctx });
  R.bal = c => { const w = R.wal(c); return { a: w.available, r: w.reserved, p: w.pending }; };
  R.events = no => store.st.events.filter(e => e.booking_id === store.st.bookings.find(b => b.booking_no === no).id).map(e => e.kind);
  R.audits = () => F.st.audit.map(a => a.action);
  if (funds) R.ready = R.fund(funds); else R.ready = Promise.resolve();
  return R;
}
const rowOf = (R, no) => R.store.st.bookings.find(b => b.booking_no === no);

(async () => {
  // ================= quote =================
  { const R = rig(); await R.ready; const q = await R.bsvc.quote(R.A.id, { offerId: 'MOCK-BGW-IKA-1', passengerCount: 2 });
    ok('QUOTE: price for 2 passengers, zero platform fee in sandbox, refund policy shown, balance check, offer flagged fictional', q.fareToman === 8400000 && q.platformFeeToman === 0 && q.totalToman === 8400000 && q.sufficientFunds === true && q.refundPolicy === 'platform_fee_refundable' && q.fictional === true && q.holdSeconds === 900);
    const poor = rig({ funds: 1000 }); await poor.ready; ok('QUOTE: reports insufficient funds without moving money', (await poor.bsvc.quote(poor.A.id, { offerId: 'MOCK-BGW-IKA-1', passengerCount: 1 })).sufficientFunds === false && poor.bal().r === 0);
    ok('QUOTE: unknown offer -> OFFER_NOT_FOUND', await code(R.bsvc.quote(R.A.id, { offerId: 'NOPE-OFFER', passengerCount: 1 })) === 'OFFER_NOT_FOUND'); }

  // ================= successful booking =================
  { const R = rig(); await R.ready; const before = R.bal(), seen = [];
    const orig = R.prov.reserve.bind(R.prov); R.prov.reserve = async (...a) => { const w = R.wal(); seen.push({ a: w.available, r: w.reserved }); return orig(...a); };
    const v = await R.create(1);
    ok('BOOKING: success ends ticketed, the amount is captured, nothing stays reserved', v.status === 'ticketed' && v.totalToman === 4200000 && R.bal().r === 0 && R.bal().a === before.a - 4200000, JSON.stringify([v.status, R.bal()]));
    ok('BOOKING: the money was RESERVED before the provider was called (available already reduced, reserved = total)', seen.length === 1 && seen[0].r === 4200000 && seen[0].a === before.a - 4200000, JSON.stringify(seen));
    ok('BOOKING: events and audit records exist for every step', R.events(v.bookingNo).join() === 'created,funds_held,submit_started,provider_reserved,ticketing_started,ticketed' && ['booking_created', 'booking_reserved', 'booking_ticketed'].every(a => R.audits().includes(a)), R.events(v.bookingNo).join());
    const row = rowOf(R, v.bookingNo), cap = R.F.st.txs.find(t => t.kind === 'capture');
    ok('BOOKING: the booking points to the capture ledger entry and the provider reference', row.capture_tx_id === cap.id && /^MOCK-[0-9a-f]{8}-000001$/.test(row.provider_ref) && row.provider_ref === (() => { const all = [...R.prov.bookings.values()]; return all.length === 1 ? all[0].ref : null; })() && cap.amount === 4200000);
    ok('BOOKING: customer view hides internal data (request key, reservation id, provider internals)', !JSON.stringify(v).includes(row.provider_request_key) && !JSON.stringify(v).includes(row.reservation_id) && v.environment === 'sandbox'); }

  // ================= balance / atomicity =================
  { const R = rig({ funds: 1000000 }); await R.ready; const before = R.bal(); const e = await errOf(R.create(1));
    ok('INSUFFICIENT FUNDS: 409 INSUFFICIENT_FUNDS, no booking, no reservation, wallet unchanged, provider never asked to book', e && e.code === 'INSUFFICIENT_FUNDS' && e.status === 409 && R.store.st.bookings.length === 0 && R.F.st.reservations.length === 0 && JSON.stringify(R.bal()) === JSON.stringify(before) && !R.prov.calls.some(c => c[0] === 'reserve'), e && e.code); }
  { const R = rig(); await R.ready; const before = R.bal(), auditBefore = R.F.st.audit.length, orig = R.store.addPassengers; R.store.addPassengers = async () => { throw new Error('disk full (test)'); };
    const e = await errOf(R.raw()); R.store.addPassengers = orig;
    ok('ROLLBACK: a failure AFTER the money was reserved undoes everything: booking, reservation, ledger entry, audit', !!e && R.store.st.bookings.length === 0 && R.F.st.reservations.length === 0 && R.F.st.txs.filter(t => t.kind === 'reserve').length === 0 && JSON.stringify(R.bal()) === JSON.stringify(before) && R.F.st.audit.length === auditBefore && R.store.st.events.length === 0); }
  { const R = rig(); await R.ready; const before = R.bal(), orig = R.store.setStatus; let n1 = 0; R.store.setStatus = async (...a) => { if (a[2] === 'funds_held' && !n1++) throw new Error('crash (test)'); return orig(...a); };
    await errOf(R.raw()); R.store.setStatus = orig; ok('ROLLBACK: a crash while marking the booking funds_held leaves no held money', R.bal().r === 0 && R.bal().a === before.a && R.store.st.bookings.length === 0); }

  // ================= concurrency / duplicates =================
  { const R = rig({ funds: 13000000 }); await R.ready; const rs = await Promise.all(Array.from({ length: 10 }, () => errOf(R.create(1))));
    const good = rs.filter(e => e === null).length, poor = rs.filter(e => e && e.code === 'INSUFFICIENT_FUNDS').length, w = R.wal();
    ok('CONCURRENT: 10 parallel bookings of 4.2M with 13M funds: exactly 3 succeed, 7 refused, no overdraft', good === 3 && poor === 7 && w.available === 400000 && w.reserved === 0, JSON.stringify({ good, poor, w: R.bal() }));
    ok('CONCURRENT: every booking is ticketed and has exactly one capture; ledger and wallet agree', R.store.st.bookings.length === 3 && R.store.st.bookings.every(b => b.status === 'ticketed') && R.F.st.txs.filter(t => t.kind === 'capture').length === 3 && (await R.ledger.verifyAll({})).ok === true); }
  { const R = rig(); await R.ready; const k = key(), rs = await Promise.all(Array.from({ length: 10 }, () => R.create(1, { key: k })));
    ok('DUPLICATE: the same Idempotency-Key 10 times in parallel creates ONE booking, ONE reservation, ONE provider booking', new Set(rs.map(r => r.bookingNo)).size === 1 && R.store.st.bookings.length === 1 && R.F.st.txs.filter(t => t.kind === 'reserve').length === 1 && R.prov.calls.filter(c => c[0] === 'reserve').length === 1 && rs.filter(r => r.idempotentReplay).length === 9, JSON.stringify(rs.map(r => r.idempotentReplay)));
    ok('DUPLICATE: and the customer was charged exactly once', R.bal().a === 30000000 - 4200000 && R.bal().r === 0);
    ok('DUPLICATE: the same key with a different request is refused (IDEMPOTENCY_KEY_REUSED)', await code(R.create(1, { key: k, body: R.body(2) })) === 'IDEMPOTENCY_KEY_REUSED'); }
  { const R = rig(); await R.ready; const k = key(); const a = await R.create(1, { key: k }), b = await R.create(1, { key: k });
    ok('DUPLICATE: replaying later returns the first booking in its current state', a.bookingNo === b.bookingNo && b.idempotentReplay === true && b.status === 'ticketed'); }
  { const R = rig(); await R.ready; const e = await errOf(R.raw({ key: 'short' })); ok('INPUT: a missing/invalid Idempotency-Key is refused before anything happens', e && /IDEMPOTENCY/.test(e.code) && R.store.st.bookings.length === 0); }

  // ================= provider outcomes =================
  { const R = rig({ provider: { defaults: { reserve: 'reject' } } }); await R.ready; const before = R.bal(), v = await R.create(1);
    ok('FAILED BOOKING: a definite provider rejection -> failed and the money is released (available restored)', v.status === 'failed' && JSON.stringify(R.bal()) === JSON.stringify(before) && R.F.st.txs.some(t => t.kind === 'release')); }
  { const R = rig({ provider: { defaults: { reserve: 'timeout' } } }); await R.ready; const before = R.bal(), v = await R.create(1), row = rowOf(R, v.bookingNo), res = R.F.st.reservations[0];
    ok('UNKNOWN: a provider timeout -> provider_unknown, money stays RESERVED, available unchanged, no release, no capture', v.status === 'provider_unknown' && v.uncertain === true && R.bal().r === 4200000 && R.bal().a === before.a - 4200000 && !R.F.st.txs.some(t => ['release', 'capture'].includes(t.kind)));
    ok('UNKNOWN: the hold was extended to about 30 days in the same step, the reservation is still active', res.status === 'active' && +res.expiresAt >= R.F.clock.t + 29 * 24 * 3600 * 1000);
    R.F.clock.t += 3 * 3600 * 1000; const rel = await R.ledger.releaseExpired({ limit: 50 });
    ok('UNKNOWN: three hours later the generic "release expired" job does not touch it', R.bal().r === 4200000 && res.status === 'active' && (rel.released || 0) === 0, JSON.stringify(rel));
    ok('UNKNOWN: exactly one provider call (no retry)', R.prov.calls.filter(c => c[0] === 'reserve').length === 1);
    const again = await R.bsvc.submit(row.id); ok('UNKNOWN: submitting it again is refused (skipped), still one provider call', again.skipped === true && R.prov.calls.filter(c => c[0] === 'reserve').length === 1); }
  { const R = rig({ provider: { defaults: { reserve: 'late_success' } } }); await R.ready; const v = await R.create(1);
    const rec = await R.bsvc.recover({ ctx: R.ctx }); const row = rowOf(R, v.bookingNo);
    ok('LATE SUCCESS: unknown first, recovery finds the provider booking -> reserved (not ticketed, not captured)', v.status === 'provider_unknown' && row.status === 'reserved' && rec.length === 1 && R.F.st.txs.every(t => t.kind !== 'capture') && R.bal().r === 4200000);
    const t = await R.bsvc.issueTicket(row.id, R.ctx); ok('LATE SUCCESS: then the ticket is issued and the money captured once', t.status === 'ticketed' && R.F.st.txs.filter(x => x.kind === 'capture').length === 1 && R.bal().r === 0 && R.prov.calls.filter(c => c[0] === 'reserve').length === 1); }
  { const R = rig({ provider: { defaults: { reserve: 'timeout' }, lookupAuthoritative: true } }); await R.ready; const v = await R.create(1); await R.bsvc.recover({ ctx: R.ctx }); const row = rowOf(R, v.bookingNo);
    ok('TIMEOUT + authoritative "not found": failed and released through recovery', row.status === 'failed' && R.bal().r === 0 && R.bal().a === 30000000); }
  { const R = rig({ provider: { defaults: { reserve: 'timeout' }, lookupAuthoritative: false } }); await R.ready; const v = await R.create(1); const rec = await R.bsvc.recover({ ctx: R.ctx });
    ok('TIMEOUT + NON-authoritative "not found": nothing released, an operator is needed', rowOf(R, v.bookingNo).status === 'provider_unknown' && R.bal().r === 4200000 && rec.some(x => x.action === 'needs_operator')); }
  { const R = rig({ provider: { defaults: { ticket: 'late_success' } } }); await R.ready; const v = await R.create(1);
    ok('TICKET UNKNOWN: provider issued the ticket but we never saw it -> ticket_unknown, money still reserved (not captured, not released)', v.status === 'ticket_unknown' && R.bal().r === 4200000 && R.F.st.txs.every(t => !['capture', 'release'].includes(t.kind)));
    await R.bsvc.recover({ ctx: R.ctx }); ok('TICKET UNKNOWN: recovery sees the ticket -> ticketed, captured exactly once', rowOf(R, v.bookingNo).status === 'ticketed' && R.F.st.txs.filter(t => t.kind === 'capture').length === 1 && R.bal().r === 0);
    await R.bsvc.recover({ ctx: R.ctx }); ok('TICKET UNKNOWN: running recovery again changes nothing', R.F.st.txs.filter(t => t.kind === 'capture').length === 1); }
  { const R = rig({ provider: { defaults: { ticket: 'reject' } } }); await R.ready; const v = await R.create(1);
    ok('TICKET REFUSED: definite refusal -> failed, money released, flagged for provider-side cancel', v.status === 'failed' && R.bal().r === 0 && R.bal().a === 30000000 && R.store.st.events.some(e => e.kind === 'ticketing_refused' && e.detail.needsProviderCancel)); }
  { const R = rig(); await R.ready; const crashed = { v: false }, orig = R.store.setStatus; R.store.setStatus = async (...a) => { if (a[2] === 'reserved' && !crashed.v) { crashed.v = true; throw new Error('simulated server crash after the provider answered'); } return orig(...a); };
    const v = await R.create(1); R.store.setStatus = orig;
    ok('CRASH: the server died after the provider booked but before the result was saved: booking stays "submitting", money reserved', v.status === 'submitting' && R.bal().r === 4200000 && R.prov.calls.filter(c => c[0] === 'reserve').length === 1);
    const early = await R.bsvc.recover({ ctx: R.ctx }); ok('CRASH: a fresh "submitting" booking is left alone', early.length === 0 && rowOf(R, v.bookingNo).status === 'submitting');
    R.F.clock.t += 10 * 60 * 1000; const rec = await R.bsvc.recover({ ctx: R.ctx }), row = rowOf(R, v.bookingNo);
    ok('CRASH: after the stale time recovery marks it unknown, finds the provider booking and continues; the provider was called once only', rec.length >= 1 && row.status === 'reserved' && R.prov.calls.filter(c => c[0] === 'reserve').length === 1 && R.bal().r === 4200000);
    const t = await R.bsvc.issueTicket(row.id, R.ctx); ok('CRASH: and the booking can then be completed normally', t.status === 'ticketed' && R.bal().r === 0); }
  { const R = rig({ provider: { assisted: true } }); await R.ready; const v = await R.create(1);
    ok('ASSISTED: no provider booking call, status awaiting_operator, money stays reserved', v.status === 'awaiting_operator' && R.bal().r === 4200000 && !R.prov.calls.some(c => ['reserve', 'ticket'].includes(c[0]))); }

  { const R = rig(); await R.ready; const v0 = await R.raw(), row = rowOf(R, v0.bookingNo); R.F.clock.t += 20 * 60 * 1000;   // the 15-minute hold ran out before the booking was submitted (server was down)
    const s1 = await R.bsvc.submit(row.id, R.ctx);
    ok('HOLD EXPIRED: a booking whose wallet hold ran out is NEVER sent to the provider; it becomes expired and the money is released', s1.status === 'expired' && rowOf(R, v0.bookingNo).status === 'expired' && R.bal().r === 0 && R.bal().a === 30000000 && !R.prov.calls.some(c => c[0] === 'reserve'), JSON.stringify([s1, R.bal()]));
    const R2 = rig(); await R2.ready; const w0 = await R2.raw(); await R2.F.st.reservations[0] && (R2.F.st.reservations[0].status = 'settled');
    ok('HOLD LOST: if the reservation was already released elsewhere the booking just expires (no second release, no provider call)', (await R2.bsvc.submit(rowOf(R2, w0.bookingNo).id, R2.ctx)).status === 'expired' && !R2.prov.calls.some(c => c[0] === 'reserve')); }

  { const R = rig(); await R.ready; const v0 = await R.raw(); await R.bsvc.submit(rowOf(R, v0.bookingNo).id, R.ctx); R.F.clock.t += 3 * 3600 * 1000; await R.ledger.releaseExpired({ limit: 50 });
    ok('RESERVED AT PROVIDER: while the ticket is not issued yet the money stays held (extended 24 h), the expiry job does not release it', rowOf(R, v0.bookingNo).status === 'reserved' && R.bal().r === 4200000 && R.F.st.reservations[0].status === 'active'); }

  // ================= price, policy, fees =================
  { const R = rig({ provider: { offers: { 'P-1': { farePerPassengerToman: 5000000, departureAt: '2027-03-10T06:30:00Z', international: true, cancellationRules: [{ minHoursBefore: 0, percentBps: 1000 }] } } } }); await R.ready; const b = (extra = {}) => ({ ...R.body(1, extra), offerId: 'P-1', expectedFareToman: 4800000 });
    const e = await errOf(R.raw({ body: b() })); ok('PRICE INCREASE: refused with the new price until the customer confirms it; nothing is charged', e && e.code === 'PRICE_INCREASED' && e.fields.newFareToman === 5000000 && R.store.st.bookings.length === 0 && R.bal().r === 0);
    ok('PRICE INCREASE: confirming a DIFFERENT amount is still refused', await code(R.raw({ body: b({ confirmedFareToman: 4900000 }) })) === 'PRICE_INCREASED');
    const v = await R.raw({ body: b({ confirmedFareToman: 5000000 }) }); ok('PRICE INCREASE: confirming the exact new price works and charges the new price', v.fareToman === 5000000 && R.bal().r === 5000000);
    const R2 = rig({ provider: { offers: { 'P-2': { farePerPassengerToman: 3900000, departureAt: '2027-03-10T06:30:00Z', international: true, cancellationRules: [{ minHoursBefore: 0, percentBps: 1000 }] } } } }); await R2.ready;
    const v2 = await R2.raw({ body: { ...R2.body(1), offerId: 'P-2', expectedFareToman: 4200000 } }); ok('PRICE DECREASE: applied automatically, the customer pays the lower price', v2.fareToman === 3900000); }
  { const R = rig({ env: { BOOKING_PLATFORM_FEE_TYPE: 'percent', BOOKING_PLATFORM_FEE_BPS: '250', BOOKING_PLATFORM_FEE_REFUNDABLE: 'false' } }); await R.ready; R.policy = 'platform_fee_non_refundable';
    ok('POLICY: the customer must send the refund policy that is in force', await code(R.raw({ body: { ...R.body(1), refundPolicy: 'platform_fee_refundable' } })) === 'REFUND_POLICY_CHANGED');
    ok('POLICY: the customer must explicitly accept it', await code(R.raw({ body: { ...R.body(1), acceptedRefundPolicy: false } })) === 'VALIDATION_ERROR');
    const v = await R.raw(); ok('FEE: a 2.5 % platform fee is added to the total and shown (105,000 on 4.2M)', v.platformFeeToman === 105000 && v.totalToman === 4305000 && R.bal().r === 4305000 && v.refundPolicy === 'platform_fee_non_refundable'); }

  // ================= cancellation and refunds =================
  { const R = rig(); await R.ready; const v = await R.create(1), before = R.bal(); const k = key();
    const c1 = await R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: k, body: { passengerIds: v.passengers.map(p => p.id) }, ctx: R.ctx });
    ok('FULL REFUND: cancelling the only passenger >72h before departure refunds fare minus 10 % (3,780,000) and the booking becomes cancelled', c1.status === 'cancelled' && c1.refund.refundToman === 3780000 && c1.refund.airlineFeeToman === 420000 && R.bal().a === before.a + 3780000, JSON.stringify(c1.refund));
    const again = await R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: k, body: { passengerIds: v.passengers.map(p => p.id) }, ctx: R.ctx });
    ok('DUPLICATE REFUND: repeating the same cancel request returns the first result and refunds nothing more', again.idempotentReplay === true && R.F.st.txs.filter(t => t.kind === 'refund').length === 1 && R.bal().a === before.a + 3780000);
    ok('DUPLICATE REFUND: a new request for the same passenger is refused (booking already cancelled)', ['BOOKING_NOT_CANCELLABLE', 'ALREADY_CANCELLED'].includes(await code(R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: v.passengers.map(p => p.id) }, ctx: R.ctx })))); }
  { const R = rig({ env: { BOOKING_PLATFORM_FEE_TYPE: 'percent', BOOKING_PLATFORM_FEE_BPS: '250', BOOKING_PLATFORM_FEE_REFUNDABLE: 'false' } }); await R.ready; R.policy = 'platform_fee_non_refundable';
    const v = await R.create(3), a0 = R.bal().a, ids = v.passengers.map(p => p.id);
    ok('PARTIAL: 3 passengers booked (12.6M + 315,000 fee, captured)', v.status === 'ticketed' && v.totalToman === 12915000 && R.bal().r === 0);
    const c1 = await R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: [ids[0]] }, ctx: R.ctx });
    ok('PARTIAL: cancelling ONE passenger refunds only that passenger: 4.2M + 105,000 fee share - 420,000 airline - 105,000 kept = 3,780,000, booking partially_cancelled', c1.status === 'partially_cancelled' && c1.refund.refundToman === 3780000 && c1.refund.platformFeeKeptToman === 105000 && R.bal().a === a0 + 3780000 && c1.passengers.filter(p => p.cancelled).length === 1, JSON.stringify(c1.refund));
    const e = await errOf(R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: [ids[0]] }, ctx: R.ctx })); ok('PARTIAL: the same passenger cannot be cancelled twice', e && e.code === 'ALREADY_CANCELLED' && R.F.st.txs.filter(t => t.kind === 'refund').length === 1);
    const c2 = await R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: [ids[1], ids[2]] }, ctx: R.ctx });
    ok('PARTIAL: cancelling the other two refunds their share; booking cancelled; total refunds never exceed what was charged', c2.status === 'cancelled' && c2.refund.refundToman === 7560000 && R.store.st.refunds.reduce((a, r) => a + r.refund_toman, 0) === 11340000 && 11340000 <= 12915000 && R.bal().r === 0, JSON.stringify(c2.refund)); }
  { const R = rig(); await R.ready; const v = await R.create(3), ids = v.passengers.map(p => p.id), a0 = R.bal().a;
    const rs = await Promise.all(Array.from({ length: 6 }, () => errOf(R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: [ids[0]] }, ctx: R.ctx }))));
    ok('CONCURRENT CANCEL: 6 parallel cancellations of the same passenger -> exactly one refund, the others are refused', rs.filter(e => e === null).length === 1 && R.F.st.txs.filter(t => t.kind === 'refund').length === 1 && R.bal().a === a0 + 3780000, JSON.stringify(rs.map(e => e && e.code)));
    const rs2 = await Promise.all([1, 2].map(i => errOf(R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: [ids[i]] }, ctx: R.ctx }))));
    ok('CONCURRENT CANCEL: two different passengers at the same time: no double refund, total refunds <= charge, ledger consistent', R.store.st.refunds.reduce((a, r) => a + r.refund_toman, 0) <= 12600000 && (await R.ledger.verifyAll({})).ok === true && rs2.some(e => e === null)); }
  { const R = rig(); await R.ready; const v0 = await R.raw(); const row = rowOf(R, v0.bookingNo); await R.bsvc.submit(row.id, R.ctx); const a0 = R.bal();
    const c = await R.bsvc.cancel({ customerId: R.A.id, bookingNo: v0.bookingNo, idemKey: key(), body: { passengerIds: v0.passengers.map(p => p.id) }, ctx: R.ctx });
    ok('CANCEL BEFORE TICKET: the hold is released, nothing was captured, the whole booking is cancelled', c.status === 'cancelled' && R.bal().r === 0 && R.bal().a === a0.a + 4200000 && !R.F.st.txs.some(t => t.kind === 'capture'));
    const R2 = rig(); await R2.ready; const v1 = await R2.raw(); await R2.bsvc.submit(rowOf(R2, v1.bookingNo).id, R2.ctx); const w2 = await R2.raw({ body: R2.body(2) }); await R2.bsvc.submit(rowOf(R2, w2.bookingNo).id, R2.ctx);
    ok('CANCEL BEFORE TICKET: partial cancellation is refused (whole booking only)', await code(R2.bsvc.cancel({ customerId: R2.A.id, bookingNo: w2.bookingNo, idemKey: key(), body: { passengerIds: [w2.passengers[0].id] }, ctx: R2.ctx })) === 'PARTIAL_NOT_ALLOWED_BEFORE_TICKET'); }
  { const R = rig({ provider: { defaults: { cancel: 'timeout' } } }); await R.ready; const v = await R.create(1), a0 = R.bal().a, ids = v.passengers.map(p => p.id);
    const c = await R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: ids }, ctx: R.ctx });
    ok('CANCEL UNKNOWN: provider timeout -> cancel_unknown, NO refund yet, no duplicate request', c.status === 'cancel_unknown' && R.bal().a === a0 && !R.F.st.txs.some(t => t.kind === 'refund') && R.prov.calls.filter(x => x[0] === 'cancel').length === 1);
    ok('CANCEL UNKNOWN: a further cancel request is refused while waiting (BOOKING_BUSY)', await code(R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: ids }, ctx: R.ctx })) === 'BOOKING_BUSY');
    R.prov.bookings.get(rowOf(R, v.bookingNo).provider_request_key).cancelledPassengers.push(...ids);   // the provider did cancel after all
    await R.bsvc.recover({ ctx: R.ctx }); ok('CANCEL UNKNOWN: recovery sees the provider cancelled it -> refund recorded exactly once', rowOf(R, v.bookingNo).status === 'cancelled' && R.F.st.txs.filter(t => t.kind === 'refund').length === 1 && R.bal().a === a0 + 3780000, rowOf(R, v.bookingNo).status);
    await R.bsvc.recover({ ctx: R.ctx }); ok('CANCEL UNKNOWN: recovery repeated changes nothing', R.F.st.txs.filter(t => t.kind === 'refund').length === 1); }
  { const R = rig({ provider: { defaults: { cancel: 'reject' } } }); await R.ready; const v = await R.create(1);
    const e = await errOf(R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: v.passengers.map(p => p.id) }, ctx: R.ctx }));
    ok('CANCEL REFUSED by the provider: nothing refunded, the booking returns to ticketed', e && e.code === 'CANCEL_REFUSED' && rowOf(R, v.bookingNo).status === 'ticketed' && !R.F.st.txs.some(t => t.kind === 'refund')); }
  { const R = rig({ provider: { offers: { 'NR-1': { farePerPassengerToman: 1000000, departureAt: '2027-03-10T06:30:00Z', international: true, cancellationRules: [{ percent: 25, description: 'x' }] } } } }); await R.ready; const v = await R.create(1, { body: { ...R.body(1), offerId: 'NR-1', expectedFareToman: 1000000 } });
    const e = await errOf(R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: v.passengers.map(p => p.id) }, ctx: R.ctx }));
    ok('RULES UNUSABLE: cancellation fee not computable -> NEEDS_OPERATOR before the provider is asked; nothing changes', e && e.code === 'NEEDS_OPERATOR' && rowOf(R, v.bookingNo).status === 'ticketed' && !R.prov.calls.some(c => c[0] === 'cancel')); }

  // ================= authorization / privacy / validation =================
  { const R = rig(); await R.ready; const B = R.F.addCustomer(); await R.fund(20000000, B); const v = await R.create(1);
    ok('ACCESS: another customer gets 404 (not 403) for my booking, for reading and for cancelling', await code(R.bsvc.get(B.id, v.bookingNo)) === 'NOT_FOUND' && await code(R.bsvc.cancel({ customerId: B.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: v.passengers.map(p => p.id) }, ctx: R.ctx })) === 'NOT_FOUND' && R.F.st.txs.every(t => t.kind !== 'refund'));
    ok('ACCESS: list shows only my own bookings', (await R.bsvc.list(B.id)).length === 0 && (await R.bsvc.list(R.A.id)).length === 1);
    ok('ACCESS: malformed booking numbers are 404', await code(R.bsvc.get(R.A.id, "BK-'; DROP TABLE")) === 'NOT_FOUND' && await code(R.bsvc.get(R.A.id, undefined)) === 'NOT_FOUND');
    ok('ACCESS: a booking of mine cannot be cancelled with another customer\'s passenger id', await code(R.bsvc.cancel({ customerId: R.A.id, bookingNo: v.bookingNo, idemKey: key(), body: { passengerIds: ['11111111-1111-1111-1111-111111111111'] }, ctx: R.ctx })) === 'NOT_FOUND'); }
  { const R = rig(); await R.ready; const v = await R.create(1), raw = R.store.st.passengers[0], cipher = createPiiCipher(PII);
    ok('PRIVACY: the passport number is stored encrypted (not readable in the row), only the last 3 characters are visible', raw.document_enc.startsWith('v1:') && !raw.document_enc.includes('1234567') && raw.document_last3 === '567' && v.passengers[0].document === '******567' && !JSON.stringify(v).includes('A1234567'));
    ok('PRIVACY: decryption works only with the right key and the right passenger id', cipher.decrypt(raw.document_enc, raw.id) === 'A1234567' && (() => { try { cipher.decrypt(raw.document_enc, 'other-passenger'); return false; } catch (_) { return true; } })() && (() => { try { createPiiCipher(crypto.randomBytes(32).toString('hex')).decrypt(raw.document_enc, raw.id); return false; } catch (_) { return true; } })());
    ok('PRIVACY: two bookings of the same passport produce different ciphertexts', (() => { const c = createPiiCipher(PII); return c.encrypt('A1', 'x') !== c.encrypt('A1', 'x'); })()); }
  { const R = rig(); await R.ready; const bad = async (mut, key2) => { const e = await errOf(R.raw({ body: mut(R.body(1)) })); return e && e.code === 'VALIDATION_ERROR' && (!key2 || JSON.stringify(e.fields).includes(key2)); };
    ok('VALIDATION: passport must be valid 6 months after the (international) departure date', await bad(b => { b.passengers[0].documentExpiry = '2027-06-01'; return b; }, 'PASSPORT_EXPIRES_TOO_SOON'));
    ok('VALIDATION: expired passport, bad dates, bad names, bad document numbers, unknown fields, too many passengers are refused', await bad(b => { b.passengers[0].documentExpiry = '2020-01-01'; return b; }, 'expired') && await bad(b => { b.passengers[0].birthDate = '2999-01-01'; return b; }, 'birthDate') && await bad(b => { b.passengers[0].birthDate = '1990-02-31'; return b; }, 'birthDate') && await bad(b => { b.passengers[0].firstName = '<script>'; return b; }, 'firstName') && await bad(b => { b.passengers[0].documentNumber = 'A 12'; return b; }, 'documentNumber') && await bad(b => { b.admin = true; return b; }, 'admin') && await bad(b => { b.passengers[0].role = 'x'; return b; }, 'role') && await bad(b => { b.passengers = R.pax(10); return b; }, 'passengers') && await bad(b => { b.expectedFareToman = 4200000.5; return b; }, 'expectedFareToman') && await bad(b => { b.expectedFareToman = -5; return b; }, 'expectedFareToman'));
    ok('VALIDATION: nothing was charged or stored by any refused request', R.store.st.bookings.length === 0 && R.bal().r === 0); }
  { const R = rig(); await R.ready; await R.wal(); R.F.st.wallets[0].status = 'frozen'; const e = await errOf(R.create(1)); ok('FROZEN WALLET: no booking, no hold', e && e.code === 'WALLET_FROZEN' && R.store.st.bookings.length === 0 && R.bal().r === 0); }

  // ================= HTTP layer =================
  { const R = rig(); await R.ready; const B = R.F.addCustomer(); const tokens = { TOKENAAAAAAAAAAAAAAAAAAAA: R.A.id, TOKENBBBBBBBBBBBBBBBBBBBB: B.id };
    const accounts = { state: { status: 'ready' }, cfg: { pepper: 'p' }, db: R.F.db, service: { authenticate: async t => { if (!tokens[t]) throw new AppError(401, 'NOT_LOGGED_IN', 'Please log in.'); return { customer: { customer_id: tokens[t] } }; } } };
    const hits = []; const limiter = { hit: async (res, scope, id, limit) => { hits.push([scope, limit]); if (R.limited) throw new AppError(429, 'RATE_LIMITED', 'Too many requests.'); } };
    const lcfg = loadLedgerConfig({ WALLET_ENABLED: 'true', WALLET_ENV: 'sandbox' }); lcfg.enabled = true; lcfg.configured = true;
    const h = createBookingHandler({ cfg: R.cfg, accounts, limiter, service: R.bsvc, ledgerCfg: lcfg, logger: {} });
    const call = async (method, path, { token, body, headers = {} } = {}) => { let status = 0, out = null; const req = { method, url: path, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers } }; const res = { setHeader() { } };
      const ctx = { ip: '1.2.3.4', json: (r, s, b) => { status = s; out = b; }, readJson: async () => body }; try { await h.handle(req, res, ctx); } catch (e) { status = e.status || 500; out = { error: { code: e.code, fields: e.fields } }; } return { status, out }; };
    const TA = 'TOKENAAAAAAAAAAAAAAAAAAAA', TB = 'TOKENBBBBBBBBBBBBBBBBBBBB';
    ok('HTTP: disabled by default (no route owned, the old placeholder keeps answering)', createBookingHandler({ cfg: loadBookingConfig({}), accounts, limiter }).owns('/api/bookings') === false && h.owns('/api/bookings') === true && h.owns('/api/wallet/me') === false);
    ok('HTTP: no token -> 401', (await call('GET', '/api/bookings')).status === 401 && (await call('POST', '/api/bookings', { body: R.body(1) })).status === 401);
    const q = await call('POST', '/api/bookings/quote', { token: TA, body: { offerId: 'MOCK-BGW-IKA-1', passengerCount: 1 } }); ok('HTTP: quote works for a logged-in customer', q.status === 200 && q.out.totalToman === 4200000);
    ok('HTTP: creating without an Idempotency-Key is refused', (await call('POST', '/api/bookings', { token: TA, body: R.body(1) })).status === 400 && R.store.st.bookings.length === 0);
    const c = await call('POST', '/api/bookings', { token: TA, body: R.body(1), headers: { 'idempotency-key': 'http-key-0000001' } }); ok('HTTP: booking created (201) and ticketed; the sandbox label is present', c.status === 201 && c.out.booking.status === 'ticketed' && c.out.environment === 'sandbox');
    const rp = await call('POST', '/api/bookings', { token: TA, body: R.body(1), headers: { 'idempotency-key': 'http-key-0000001' } }); ok('HTTP: replay with the same key returns 200 and the same booking, charged once', rp.status === 200 && rp.out.booking.bookingNo === c.out.booking.bookingNo && R.F.st.txs.filter(t => t.kind === 'capture').length === 1);
    const no = c.out.booking.bookingNo;
    ok('HTTP: another customer cannot read or cancel it (404) and sees an empty list', (await call('GET', '/api/bookings/' + no, { token: TB })).status === 404 && (await call('POST', '/api/bookings/' + no + '/cancel', { token: TB, body: { passengerIds: c.out.booking.passengers.map(p => p.id) }, headers: { 'idempotency-key': 'http-key-0000002' } })).status === 404 && (await call('GET', '/api/bookings', { token: TB })).out.bookings.length === 0);
    ok('HTTP: the owner can read it and list it', (await call('GET', '/api/bookings/' + no, { token: TA })).out.booking.bookingNo === no && (await call('GET', '/api/bookings', { token: TA })).out.bookings.length === 1);
    ok('HTTP: the customer id can never be chosen by the request (extra fields are refused)', (await call('POST', '/api/bookings', { token: TA, body: { ...R.body(1), customerId: B.id }, headers: { 'idempotency-key': 'http-key-0000003' } })).status === 422 && R.store.st.bookings.length === 1);
    ok('HTTP: bad route and wrong method', (await call('GET', '/api/bookings/BK-WRONG', { token: TA })).status === 404 && (await call('DELETE', '/api/bookings', { token: TA })).status === 405);
    ok('HTTP: writes and reads use separate rate limits from configuration', hits.some(x => x[0] === 'booking-w' && x[1] === 6) && hits.some(x => x[0] === 'booking-r' && x[1] === 60));
    R.limited = true; const lim = await call('POST', '/api/bookings', { token: TA, body: R.body(1), headers: { 'idempotency-key': 'http-key-0000004' } }); R.limited = false; ok('HTTP: rate limit -> 429 and nothing is created', lim.status === 429 && R.store.st.bookings.length === 1);
    const cx = await call('POST', '/api/bookings/' + no + '/cancel', { token: TA, body: { passengerIds: c.out.booking.passengers.map(p => p.id) }, headers: { 'idempotency-key': 'http-key-0000005' } }); ok('HTTP: cancel works and refunds', cx.status === 200 && cx.out.booking.status === 'cancelled' && cx.out.booking.refund.refundToman === 3780000);
    const R2 = rig({ funds: 100 }); await R2.ready; const a2 = { ...accounts, db: R2.F.db, service: { authenticate: async () => ({ customer: { customer_id: R2.A.id } }) } };
    const h2 = createBookingHandler({ cfg: R2.cfg, accounts: a2, limiter, service: R2.bsvc, ledgerCfg: lcfg, logger: {} }); let st2 = 0, out2 = null; await h2.handle({ method: 'POST', url: '/api/bookings', headers: { authorization: 'Bearer TOKENAAAAAAAAAAAAAAAAAAAA', 'idempotency-key': 'http-key-0000009' } }, { setHeader() { } }, { ip: 'x', json: (r, s, b) => { st2 = s; out2 = b; }, readJson: async () => R2.body(1) }).catch(e => { st2 = e.status; out2 = { code: e.code }; });
    ok('HTTP: insufficient balance is a clear 409 and creates nothing', st2 === 409 && R2.store.st.bookings.length === 0); }
  // ================= configuration / safety =================
  ok('CONFIG: bookings are OFF by default; enabling without a PII key is a configuration problem', loadBookingConfig({}).enabled === false && loadBookingConfig({ BOOKINGS_ENABLED: 'true' }).configured === false && loadBookingConfig({ BOOKINGS_ENABLED: 'true', BOOKING_PII_KEY: PII }).configured === true);
  ok('CONFIG: a real-provider mode cannot be configured (only mock / assisted)', loadBookingConfig({ BOOKINGS_ENABLED: 'true', BOOKING_PII_KEY: PII, BOOKING_MODE: 'charter724' }).configured === false && loadBookingConfig({ BOOKINGS_ENABLED: 'true', BOOKING_PII_KEY: PII, BOOKING_MODE: 'assisted' }).configured === true);
  ok('CONFIG: hold time, fee policy and limits are validated', loadBookingConfig({ BOOKING_HOLD_SECONDS: '5' }).problems.length === 1 && loadBookingConfig({ BOOKING_PLATFORM_FEE_TYPE: 'weird' }).problems.length === 1 && loadBookingConfig({ BOOKING_PLATFORM_FEE_TYPE: 'fixed', BOOKING_PLATFORM_FEE_TOMAN: '25000' }).feePolicy.toman === 25000 && loadBookingConfig({}).holdSeconds === 900 && loadBookingConfig({}).feePolicy.type === 'none');
  { const R = rig(); await R.ready; await R.create(2); await R.create(1);
    ok('INVARIANT: after all of this the wallet ledger verifies and every ticketed booking has exactly one capture of its total', (await R.ledger.verifyAll({})).ok === true && R.store.st.bookings.filter(b => b.status === 'ticketed').every(b => R.F.st.txs.filter(t => t.kind === 'capture' && t.id === b.capture_tx_id && t.amount === b.total_toman).length === 1)); }
  console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' BOOKING M2 TESTS PASSED (MOCKED: no PostgreSQL, no network; real SQL: tests/live/test_booking_m2_live.js NOT RUN by the author)'); process.exit(fails ? 1 : 0);
})();
