'use strict';
// Booking service (Stage 3C milestone 2, SANDBOX). Customer wallet <-> flight booking, with these guarantees:
//  * every change that moves money is ONE database transaction: booking row + wallet ledger + audit row (all or nothing);
//  * the provider is called with NO transaction open; the intent is committed first, the result after;
//  * an unknown provider answer never releases or captures money: the hold is extended in the same transaction and the booking waits;
//  * a request is idempotent (same Idempotency-Key = same booking); a passenger can be cancelled and refunded once; refunds can never exceed the charge.
// Only the mock and assisted providers exist. Nothing here is specific to Charter724.
const crypto = require('crypto');
const { AppError } = require('../errors');
const M = require('../ledger/money');
const { createLedgerService } = require('../ledger/service');
const { writeAudit, stable } = require('../customers/audit');
const S = require('./states'), F = require('./fees'), V = require('./validate');
const { callProvider } = require('./provider-port');
const { createPiiCipher, last3, mask } = require('./crypto');
const HOLD_UNKNOWN_MS = 30 * 24 * 3600 * 1000, RESERVED_HOLD_MS = 24 * 3600 * 1000, SYS = { type: 'system', id: 'booking-service' };
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', bookingNo = () => 'BK-' + Array.from(crypto.randomBytes(8)).map(b => ALPHA[b % 32]).join('');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
// R7.2 adult / child / infant on the departure day (airline rule: under 2 infant, under 12 child)
function paxType(birth, dep) { if (!birth || !dep) return null; const x = new Date(String(birth).slice(0, 10) + 'T00:00:00Z'), d = new Date(String(dep).slice(0, 10) + 'T00:00:00Z'); let a = d.getUTCFullYear() - x.getUTCFullYear(); if (d.getUTCMonth() < x.getUTCMonth() || (d.getUTCMonth() === x.getUTCMonth() && d.getUTCDate() < x.getUTCDate())) a--; return a < 2 ? 'INFANT' : a < 12 ? 'CHILD' : 'ADULT'; }

function createBookingService({ db, store, ledgerRepo, ledgerCfg, provider, cfg, logger = {}, now = () => new Date(), providerTimeoutMs = 15000, settings = null, rates = null }) {
  // R6.8: the commission (platform fee) policy comes from the owner's admin setting when present, else from the environment.
  async function policyNow() {
    if (!settings) return { fee: cfg.feePolicy, refundable: cfg.refundablePlatformFee };
    const p = await settings.feePolicy(); return { fee: p.type === 'fixed' ? { type: 'fixed', toman: p.toman } : p.type === 'percent' ? { type: 'percent', bps: p.bps } : { type: 'none' }, refundable: p.refundable !== false };
  }
  const cipher = createPiiCipher(cfg.piiKey), log = (l, m, x) => { try { if (logger[l]) logger[l](m, x); } catch (_) { /* never break on logging */ } };
  // the ledger service, bound to an OPEN transaction: its operations join our transaction instead of starting their own
  const ledgerIn = c => createLedgerService({ db: { tx: fn => fn(c), query: (...a) => c.query(...a) }, repo: ledgerRepo, cfg: ledgerCfg, logger, now });
  const audit = (c, ctx, actor, action, b, meta) => writeAudit(c, { actorType: actor.type, actorId: actor.id, action, entityType: 'booking', entityId: b.booking_no, ipHash: (ctx && ctx.ipHash) || null, meta }, now);
  const ev = (c, b, kind, from, to, actor, detail) => store.addEvent(c, b.id, { kind, actor, detail }, from, to);
  const refundPolicyOf = b => F.policyCode(!(b.fee_policy && b.fee_policy.refundablePlatformFee === false));

  const view = (b, ps) => ({
    bookingNo: b.booking_no, status: b.status, uncertain: S.isUncertain(b.status), terminal: S.isTerminal(b.status), mode: b.mode, environment: 'sandbox', currency: 'IRT',
    fareToman: Number(b.fare_toman), platformFeeToman: Number(b.platform_fee_toman), totalToman: Number(b.total_toman), refundPolicy: refundPolicyOf(b),
    departureAt: (b.price_snapshot || {}).departureAt || null, fx: (b.price_snapshot || {}).fx || null, notifyTo: ((b.price_snapshot || {}).notify || {}).to || 'self', priceBreakdown: (b.price_snapshot || {}).breakdown || null, cancellationRules: (b.price_snapshot || {}).cancellationRules || [], providerRef: b.provider_ref || null, fictional: !!(b.price_snapshot || {}).fictional, itinerary: (b.price_snapshot || {}).itinerary || null,
    holdExpiresAt: b.hold_expires_at ? new Date(b.hold_expires_at).toISOString() : null, createdAt: new Date(b.created_at).toISOString(),
    passengers: (ps || []).map(p => ({ id: p.id, firstName: p.first_name, lastName: p.last_name, document: mask(p.document_last3), fareToman: Number(p.fare_toman), cancelled: !!p.cancelled_at, type: paxType(p.birth_date, (b.price_snapshot || {}).departureAt) }))
  });
  const owned = async (c, customerId, no) => { if (typeof no !== 'string' || !/^BK-[A-Z2-9]{8}$/.test(no)) throw new AppError(404, 'NOT_FOUND', 'Booking not found.'); const b = await store.byNoForCustomer(c, customerId, no); if (!b) throw new AppError(404, 'NOT_FOUND', 'Booking not found.'); return b; };   // another customer's booking looks exactly like a missing one
  const fullView = async (c, b) => { const v = view(b, await store.passengers(c, b.id)); if (['ticketed', 'partially_cancelled', 'cancelled', 'completed'].includes(b.status)) v.ticketNo = typeof store.ticketNo === 'function' ? await store.ticketNo(c, b.id) : null; if ((b.price_snapshot || {}).simulated) v.simulated = true; return v; };

  // A provider that prices a whole passenger mix (Snapp Trip) gives totalFareToman; others give a fare per passenger.
  const fareOf = (q, n) => Number.isSafeInteger(q.totalFareToman) && q.totalFareToman > 0 ? q.totalFareToman : q.farePerPassengerToman * n;
  const caps = () => provider.capabilities || {};
  const profileRule = () => caps().requiredProfile ? { required: caps().requiredProfile, phone: !!caps().needsBookingContext, requireIssueDate: !!(cfg.requirePassportIssueDate || caps().requiresPassportIssueDate) } : null;
  async function getQuote(offerId) {
    const q = await callProvider(() => provider.quote(offerId), providerTimeoutMs);
    if (q.outcome === 'failure') throw new AppError(404, 'OFFER_NOT_FOUND', 'This flight offer is not available.');
    if (q.outcome !== 'success' || !Number.isSafeInteger(q.farePerPassengerToman) || q.farePerPassengerToman < 1) throw new AppError(503, 'PROVIDER_UNAVAILABLE', 'The flight price could not be confirmed. Nothing was charged. Please try again.');
    return q;
  }
  // R7.2 IQD equivalent from the owner's published wallet rates (units per 100 USD, mid of buy and sell). No valid rate -> no figure:
  // an expired or missing rate is reported as such, never guessed. Integer IQD, rounded up.
  async function fxOf(totalToman) {
    let v = null; try { v = rates ? await rates() : null; } catch (_) { v = null; }
    if (!v || v.status !== 'ok' || !v.buy || !v.sell) return { status: v && v.status === 'expired' ? 'expired' : 'unavailable' };
    const mid = k => (Number(v.buy[k]) + Number(v.sell[k])) / 2, iqd = mid('IQD'), irt = mid('IRT');
    if (!(iqd > 0) || !(irt > 0)) return { status: 'unavailable' };
    return { status: 'ok', totalIqd: Math.ceil(totalToman * iqd / irt), iqdPerThousandToman: Math.round(1000 * iqd / irt * 100) / 100, rateVersion: v.version || null, rateUpdatedAt: v.updatedAt || null, at: now().toISOString() };
  }
  // R7.2 the price details shown before confirming, computed HERE (never taken from the browser): passengers and price per type,
  // taxes (inside the fare), Miri commission, total in toman, IQD equivalent with the rate used, the balance and what is still missing.
  function breakdownOf(q, fare, fee, available, fx, n) {
    const by = q.breakdown && Array.isArray(q.breakdown.byType) && q.breakdown.byType.length ? q.breakdown.byType.map(x => ({ type: x.type, count: x.count, unitToman: x.unitToman, totalToman: x.totalToman }))
      : [{ type: 'ADULT', count: n, unitToman: q.farePerPassengerToman, totalToman: fare }];
    return { byType: by, taxesToman: q.breakdown && Number.isSafeInteger(q.breakdown.taxesToman) ? q.breakdown.taxesToman : null, fareToman: fare, miriCommissionToman: fee, totalToman: fare + fee, currency: 'IRT',
      fx, availableToman: available, dueToman: fare + fee, shortfallToman: Math.max(0, fare + fee - available) };
  }
  // ---------- quote (no money moves) ----------
  async function quote(customerId, { offerId, passengerCount }) {
    const q = await getQuote(offerId);
    if (Number.isInteger(q.passengerCount) && q.passengerCount !== passengerCount) throw new AppError(409, 'PASSENGER_COUNT_MISMATCH', 'This offer was priced for ' + q.passengerCount + ' passenger(s). Search again with the right number of passengers.', { passengerCount: q.passengerCount });
    const pol = await policyNow(), fare = fareOf(q, passengerCount), fee = F.platformFee(pol.fee, fare);
    const available = await db.tx(async c => { const w = await ledgerRepo.getWalletByCustomerId(c, customerId); return w ? w.available : 0; });
    const fx = await fxOf(fare + fee);
    return { offerId, fictional: !!q.fictional, testMode: !!q.testMode, provider: provider.name, passengerCount, farePerPassengerToman: q.farePerPassengerToman, fareToman: fare, platformFeeToman: fee, totalToman: fare + fee, currency: 'IRT', departureAt: q.departureAt || null,
      cancellationRules: q.cancellationRules || [], refundPolicy: F.policyCode(pol.refundable), sufficientFunds: available >= fare + fee, availableToman: available, holdSeconds: cfg.holdSeconds,
      mix: q.mix || null, seatsRemaining: Number.isInteger(q.seatsRemaining) ? q.seatsRemaining : null, breakdown: breakdownOf(q, fare, fee, available, fx, passengerCount) };
  }
  // ---------- R7.2 add / remove a passenger after choosing a flight: price the SAME flight again for the new mix. Nothing is booked
  // and no money moves; the old price is no longer valid and the customer must confirm the new one (a new quote with a new offer id).
  async function reprice(customerId, { offerId, adult, child, infant }) {
    if (typeof provider.reprice !== 'function') throw new AppError(501, 'REPRICE_NOT_SUPPORTED', 'Changing the passengers is not supported here. Search again with the new number of passengers.');
    const r = await callProvider(() => provider.reprice(offerId, { adult, child, infant }), providerTimeoutMs + 25000);
    if (r.outcome === 'failure' && r.code === 'NOT_FOUND') throw new AppError(404, 'OFFER_NOT_FOUND', 'This flight offer is not available.');
    if (r.outcome === 'failure' && r.code === 'SEATS_UNAVAILABLE') return { available: false, code: 'SEATS_UNAVAILABLE', alternatives: (r.alternatives || []).map(x => ({ ...x })) };
    if (r.outcome !== 'success' || !r.offer) throw new AppError(503, 'PROVIDER_UNAVAILABLE', 'The new price could not be confirmed. Nothing changed. Please try again.');
    const qv = await quote(customerId, { offerId: r.offer.offerId, passengerCount: r.offer.passengerCount });
    return { available: true, offer: r.offer, quote: qv, previousOfferId: offerId, priceChanged: r.previousTotalToman !== r.offer.totalFareToman };
  }
  // R7.2 each passenger's part of the fare by passenger type (adult / child / infant fares differ); the parts always add up to the fare
  function passengerShares(q, ps, fare) {
    const by = new Map(((q.breakdown && q.breakdown.byType) || []).map(x => [x.type, x.unitToman])), day = String(q.departureAt || '').slice(0, 10);
    if (!by.size || !day) return F.allocate(fare, ps.map(() => 1));
    const typeOf = b => { const x = new Date(b + 'T00:00:00Z'), d = new Date(day + 'T00:00:00Z'); let a = d.getUTCFullYear() - x.getUTCFullYear(); if (d.getUTCMonth() < x.getUTCMonth() || (d.getUTCMonth() === x.getUTCMonth() && d.getUTCDate() < x.getUTCDate())) a--; return a < 2 ? 'INFANT' : a < 12 ? 'CHILD' : 'ADULT'; };
    return F.allocate(fare, ps.map(p => by.get(typeOf(p.birthDate)) || by.get('ADULT') || 1));
  }
  // ---------- create: balance check + reserve + booking + passengers + audit in ONE transaction ----------
  async function createBooking({ customerId, idemKey, body, ctx = {} }) {
    M.idempotencyKey(idemKey);
    if (!body || typeof body.offerId !== 'string') throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid.', { offerId: 'invalid' });
    const q = await getQuote(body.offerId);                                            // network call: before, never inside, the transaction
    const req = V.createBody(body, { cfg, quote: q, nowMs: now().getTime(), profile: profileRule() });
    const fare = fareOf(q, req.passengers.length), pc = F.priceCheck(req.expectedFareToman, fare, req.confirmedFareToman);
    if (!pc.ok) throw new AppError(409, 'PRICE_INCREASED', 'The price went up. Confirm the new price to continue.', { newFareToman: fare, increaseToman: pc.increaseToman });
    const pol = await policyNow();
    if (req.refundPolicy !== F.policyCode(pol.refundable)) throw new AppError(409, 'REFUND_POLICY_CHANGED', 'The refund policy changed. Review it and confirm again.', { refundPolicy: F.policyCode(pol.refundable) });
    const fee = F.platformFee(pol.fee, fare), total = fare + fee, reqKey = 'bk-' + sha(customerId + '|' + idemKey).slice(0, 40), fx = await fxOf(total);   // R7.2 rate frozen at booking time (tickets show it, not today's rate)
    const hash = crypto.createHmac('sha256', Buffer.from(cfg.piiKey, 'hex')).update(stable(['create', req.offerId, req.refundPolicy, req.passengers])).digest('hex');
    const attempt = () => db.tx(async c => {
      const ex = await store.byRequestKey(c, reqKey);
      if (ex) { if (ex.customer_id !== customerId || (ex.price_snapshot || {}).requestHash !== hash) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different booking. Use a new key.'); return { b: ex, replay: true }; }
      const L = ledgerIn(c), w0 = await ledgerRepo.getWalletByCustomerId(c, customerId); if (!w0) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
      // Lock order: wallet row FIRST. Inserting flight_bookings (FK -> wallets) takes FOR KEY SHARE on the wallet; if reserve() then asked for
      // FOR UPDATE, two parallel bookings of one customer would deadlock (40P01). Taking FOR UPDATE here serialises them instead.
      const w = await ledgerRepo.lockWallet(c, w0.id); if (!w) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
      const id = crypto.randomUUID(), no = bookingNo();
      let b = await store.insertBooking(c, { id, bookingNo: no, customerId, walletId: w.id, status: 'created', mode: cfg.mode, fareToman: fare, platformFeeToman: fee, totalToman: total, provider: cfg.mode,
        priceSnapshot: { requestHash: hash, offerId: req.offerId, farePerPassengerToman: q.farePerPassengerToman, departureAt: q.departureAt || null, international: q.international !== false, cancellationRules: q.cancellationRules || [], fictional: !!q.fictional, ...(q.simulated ? { simulated: true } : {}), ...(q.itinerary ? { itinerary: q.itinerary } : {}), quotedAt: now().toISOString(), ...(q.supplier ? { supplier: q.supplier, passengerCount: q.passengerCount } : {}), ...(fx.status === 'ok' ? { fx } : {}), ...(q.breakdown ? { breakdown: q.breakdown } : {}),
          notify: req.notify && req.notify.to === 'other' ? { to: 'other', enc: cipher.encrypt(JSON.stringify(req.notify), id + ':notify') } : { to: 'self' } },
        feePolicy: { ...pol.fee, refundablePlatformFee: pol.refundable }, providerRequestKey: reqKey });
      await ev(c, b, 'created', null, 'created', { type: 'customer', id: customerId });
      const r = await L.reserve({ actor: SYS, ctx, idemKey: 'bk:' + no + ':reserve', target: { customerId }, amount: total, reference: { type: 'booking', id: no }, description: 'Flight booking ' + no, expiresInSec: cfg.holdSeconds });   // INSUFFICIENT_FUNDS aborts everything
      b = await store.setStatus(c, id, 'funds_held', { reservation_id: r.reservation.id, hold_expires_at: new Date(now().getTime() + cfg.holdSeconds * 1000) });
      const profiles = [], shares = passengerShares(q, req.passengers, fare);
      await store.addPassengers(c, req.passengers.map((p, i) => { const pid = crypto.randomUUID(); if (p.profile) profiles.push([pid, cipher.encrypt(JSON.stringify(p.profile), pid + ':profile')]); return { id: pid, bookingId: id, position: i + 1, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate, documentEnc: cipher.encrypt(p.documentNumber, pid), documentLast3: last3(p.documentNumber), documentExpiry: p.documentExpiry, fareToman: shares[i] }; }));
      for (const [pid, enc] of profiles) await store.setProviderProfile(c, pid, enc);
      await ev(c, b, 'funds_held', 'created', 'funds_held', SYS, { totalToman: total });
      await audit(c, ctx, { type: 'customer', id: customerId }, 'booking_created', b, { totalToman: total, passengers: req.passengers.length, mode: cfg.mode });
      return { b, replay: false };
    });
    let out; try { out = await attempt(); } catch (e) { if (e && e.code === '23505' && /request_key/.test(String(e.constraint || e.message))) out = await attempt(); else throw e; }   // two identical requests raced: the loser just reads the winner
    const v = { ...(await db.tx(c => fullView(c, out.b))), idempotentReplay: out.replay };
    Object.defineProperty(v, '_id', { value: out.b.id, enumerable: false }); return v;
  }
  // create, then try to move the booking forward (provider call outside any transaction). A provider or ledger problem AFTER the booking exists never loses the booking: the customer just sees its current state.
  async function createAndProcess(args) {
    const v = await createBooking(args); if (v.idempotentReplay) return v;
    try { await process(v._id, args.ctx); } catch (e) { log('error', 'booking processing failed after creation', { code: e && e.code, message: String((e && e.message) || '').slice(0, 120) }); }
    return { ...(await get(args.customerId, v.bookingNo)), idempotentReplay: false };
  }
  // ---------- submit to the provider (mock) or hand to an operator (assisted) ----------
  async function submit(id, ctx = {}) {
    const st = await db.tx(async c => {
      const b = await store.lock(c, id); if (!b || b.status !== 'funds_held') return { skipped: true };
      // The wallet hold must still exist. If its time ran out (for example the server was down), the booking is never sent to the provider without money behind it.
      const hold = b.reservation_id ? await ledgerRepo.lockReservation(c, b.reservation_id) : null;
      if (!hold || hold.status !== 'active' || (hold.expiresAt && new Date(hold.expiresAt).getTime() <= now().getTime())) {
        if (hold && hold.status === 'active') await release(c, b, ctx, 'Booking ' + b.booking_no + ' hold expired');
        await store.setStatus(c, id, 'expired'); await ev(c, b, 'hold_expired', 'funds_held', 'expired', SYS, {}); await audit(c, ctx, SYS, 'booking_expired', b, {}); return { expired: true, status: 'expired' };
      }
      if (provider.capabilities.requiresHumanStep) { await store.setStatus(c, id, 'awaiting_operator'); await ev(c, b, 'assisted_requested', 'funds_held', 'awaiting_operator', SYS); return { done: true }; }
      let bookingCtx = { bookingNo: b.booking_no };
      if (caps().needsBookingContext) {   // decrypted only in memory, only for the provider call; never logged or stored elsewhere
        const ps = await store.providerPassengers(c, b.id), snap = b.price_snapshot || {};
        const passengers = ps.filter(p => !p.cancelled_at).map(p => ({ id: p.id, firstName: p.first_name, lastName: p.last_name, birthDate: p.birth_date, documentExpiry: p.document_expiry,
          documentNumber: cipher.decrypt(p.document_enc, p.id), profile: p.provider_profile_enc ? JSON.parse(cipher.decrypt(p.provider_profile_enc, p.id + ':profile')) : {} }));
        bookingCtx = { bookingNo: b.booking_no, offerId: snap.offerId, passengers, quotedPayableToman: snap.supplier ? snap.supplier.payableToman : null,
          contact: { phoneNumber: (passengers[0] && passengers[0].profile.phoneNumber) || null, email: await store.customerEmail(c, b.customer_id) } };
      }
      await store.setStatus(c, id, 'submitting', { submit_started_at: now() }); await ev(c, b, 'submit_started', 'funds_held', 'submitting', SYS, {});
      return { b, bookingCtx };
    });
    if (!st.b) return st.expired ? { status: 'expired', expired: true } : st;
    const res = await callProvider(() => provider.reserve(st.b.provider_request_key, st.bookingCtx), providerTimeoutMs);   // NO transaction is open here
    return finishSubmit(id, res, ctx);
  }
  async function markUnknown(c, b, to, ctx, detail) {
    if (b.reservation_id) await store.extendReservation(c, b.reservation_id, HOLD_UNKNOWN_MS);      // same transaction as the status change: funds never become available
    await store.setStatus(c, b.id, to, { hold_expires_at: new Date(now().getTime() + HOLD_UNKNOWN_MS) });
    await ev(c, b, to, b.status, to, SYS, detail || {}); await audit(c, ctx, SYS, 'booking_' + to, b, detail || {});
  }
  const release = (c, b, ctx, why) => ledgerIn(c).release({ actor: SYS, ctx, idemKey: 'bk:' + b.booking_no + ':release', reservationId: b.reservation_id, amount: null, description: why });
  async function finishSubmit(id, res, ctx) {
    return db.tx(async c => {
      const b = await store.lock(c, id); if (!b || b.status !== 'submitting') return { skipped: true, status: b && b.status };
      if (res.outcome === 'success') { /* the provider holds a seat for us: the money stays held while the ticket is issued */ if (b.reservation_id) await store.extendReservation(c, b.reservation_id, RESERVED_HOLD_MS); await store.setStatus(c, id, 'reserved', { provider_ref: res.providerRef || null, hold_expires_at: new Date(now().getTime() + RESERVED_HOLD_MS) });  await ev(c, b, 'provider_reserved', 'submitting', 'reserved', SYS, { providerRef: res.providerRef || null }); await audit(c, ctx, SYS, 'booking_reserved', b, {}); return { status: 'reserved' }; }
      if (res.outcome === 'failure') { await release(c, b, ctx, 'Booking ' + b.booking_no + ' rejected by the provider'); await store.setStatus(c, id, 'failed'); await ev(c, b, 'provider_rejected', 'submitting', 'failed', SYS, { code: res.code || null }); await audit(c, ctx, SYS, 'booking_failed', b, { code: res.code || null }); return { status: 'failed', released: true }; }
      await markUnknown(c, b, 'provider_unknown', ctx, { reason: res.reason || null }); return { status: 'provider_unknown', unknown: true };
    });
  }
  // ---------- ticket issuance: money is captured ONLY when the ticket is confirmed ----------
  async function issueTicket(id, ctx = {}) {
    const st = await db.tx(async c => { const b = await store.lock(c, id); if (!b || b.status !== 'reserved') return { skipped: true, status: b && b.status }; await store.setStatus(c, id, 'ticketing'); await ev(c, b, 'ticketing_started', 'reserved', 'ticketing', SYS); return { b }; });
    if (!st.b) return st;
    const res = await callProvider(() => provider.ticket(st.b.provider_request_key, { providerRef: st.b.provider_ref || null }), providerTimeoutMs);
    return db.tx(async c => {
      const b = await store.lock(c, id); if (!b || b.status !== 'ticketing') return { skipped: true, status: b && b.status };
      if (res.outcome === 'success') return ticketedIn(c, b, ctx, 'ticketing', { ticketNo: res.ticketNo || null });
      if (res.outcome === 'failure') { await release(c, b, ctx, 'Ticketing refused for ' + b.booking_no); await store.setStatus(c, id, 'failed'); await ev(c, b, 'ticketing_refused', 'ticketing', 'failed', SYS, { code: res.code || null, needsProviderCancel: true }); await audit(c, ctx, SYS, 'booking_failed', b, { code: res.code || null, needsProviderCancel: true }); return { status: 'failed', released: true, needsProviderCancel: true }; }
      await markUnknown(c, b, 'ticket_unknown', ctx, { reason: res.reason || null }); return { status: 'ticket_unknown', unknown: true };
    });
  }
  async function ticketedIn(c, b, ctx, from, detail) {   // capture + status in the caller's transaction
    const cap = await ledgerIn(c).capture({ actor: SYS, ctx, idemKey: 'bk:' + b.booking_no + ':capture', reservationId: b.reservation_id, amount: null, description: 'Ticket issued ' + b.booking_no });
    await store.setStatus(c, b.id, 'ticketed', { capture_tx_id: cap.transaction.id }); await ev(c, b, 'ticketed', from, 'ticketed', SYS, { ...detail, captureTxId: cap.transaction.id }); await audit(c, ctx, SYS, 'booking_ticketed', b, { totalToman: Number(b.total_toman) });
    return { status: 'ticketed', captured: true };
  }
  async function process(id, ctx = {}) { const s = await submit(id, ctx); if (s && s.status === 'reserved') return issueTicket(id, ctx); return s; }

  // ---------- cancel (full or partial), refund only the cancelled passengers ----------
  async function cancel({ customerId, bookingNo: no, idemKey, body, ctx = {} }) {
    M.idempotencyKey(idemKey); const { passengerIds } = V.cancelBody(body || {}); const rkey = 'bkc-' + sha(customerId + '|' + idemKey + '|' + no).slice(0, 40);
    const pre = await db.tx(async c => {
      const own = await owned(c, customerId, no), b = await store.lock(c, own.id), ps = await store.passengers(c, b.id), done = await store.refundByKey(c, rkey);   // row lock: concurrent cancellations are checked one after another
      if (done) return { replay: true, view: view(b, ps) };
      if (S.isUncertain(b.status)) throw new AppError(409, 'BOOKING_BUSY', 'This booking is waiting for the provider. It cannot be changed until that is resolved.');
      if (!['reserved', 'ticketed', 'partially_cancelled'].includes(b.status)) throw new AppError(409, 'BOOKING_NOT_CANCELLABLE', 'This booking cannot be cancelled in its current state.');
      const byId = new Map(ps.map(p => [p.id, p])); for (const pid of passengerIds) { const p = byId.get(pid); if (!p) throw new AppError(404, 'NOT_FOUND', 'Passenger not found.'); if (p.cancelled_at) throw new AppError(409, 'ALREADY_CANCELLED', 'This passenger is already cancelled.'); }
      const preTicket = !b.capture_tx_id;
      if (preTicket && passengerIds.length !== ps.filter(p => !p.cancelled_at).length) throw new AppError(422, 'PARTIAL_NOT_ALLOWED_BEFORE_TICKET', 'Before the ticket is issued the whole booking must be cancelled.');
      let calc = null;
      if (!preTicket && !caps().providerPenalty) { calc = F.computeRefund({ passengers: ps.map(p => ({ id: p.id, fareToman: Number(p.fare_toman), cancelledAt: p.cancelled_at })), cancelIds: passengerIds, platformFeeToman: Number(b.platform_fee_toman), refundablePlatformFee: refundPolicyOf(b) === 'platform_fee_refundable', rules: (b.price_snapshot || {}).cancellationRules, hoursBefore: ((b.price_snapshot || {}).departureAt ? (Date.parse(b.price_snapshot.departureAt) - now().getTime()) / 3600000 : NaN) });
        if (calc.needsOperator) throw new AppError(409, 'NEEDS_OPERATOR', 'The cancellation fee cannot be calculated automatically. An operator must handle this cancellation.'); }
      const from = b.status; await store.setStatus(c, b.id, 'cancel_requested'); await ev(c, b, 'cancel_requested', from, 'cancel_requested', { type: 'customer', id: customerId }, { passengers: passengerIds.length });
      return { b, from, preTicket, active: ps.filter(p => !p.cancelled_at).map(p => p.id) };
    });
    if (pre.replay) return { ...pre.view, idempotentReplay: true };
    const res = await callProvider(() => provider.cancel(pre.b.provider_request_key, passengerIds, { providerRef: pre.b.provider_ref || null, ticketed: !pre.preTicket, activePassengerIds: pre.active }), providerTimeoutMs);   // NO transaction is open here
    const out = await finishCancel({ id: pre.b.id, customerId, passengerIds, res, rkey, from: pre.from, preTicket: pre.preTicket, ctx });
    if (out && out.refused) throw new AppError(409, 'CANCEL_REFUSED', 'The provider refused the cancellation. Nothing was changed.');
    if (out && out.needsOperator) throw new AppError(409, 'NEEDS_OPERATOR', 'The cancellation was accepted by the provider but needs an operator to finish the refund. Your money is safe.');
    return out;
  }
  async function finishCancel({ id, customerId, passengerIds, res, rkey, from, preTicket, ctx }) {
    return db.tx(async c => {
      const b = await store.lock(c, id); if (!b || !['cancel_requested', 'cancel_unknown'].includes(b.status)) return b ? fullView(c, b) : null;
      const ps = await store.passengers(c, id);
      if (res.outcome === 'failure') { await store.setStatus(c, id, from === 'reserved' ? 'reserved' : 'ticketed'); await ev(c, b, 'cancel_rejected', b.status, from === 'reserved' ? 'reserved' : 'ticketed', SYS, { code: res.code || null }); return { refused: true, code: 'CANCEL_REFUSED' }; }
      if (res.outcome !== 'success') { await store.setStatus(c, id, 'cancel_unknown'); await ev(c, b, 'cancel_unknown', 'cancel_requested', 'cancel_unknown', SYS, { reason: res.reason || null }); await audit(c, ctx, SYS, 'booking_cancel_unknown', b, {}); return { ...(await fullView(c, { ...b, status: 'cancel_unknown' })), unknown: true }; }
      const fresh = (res.cancelledPassengerIds || passengerIds).filter(p => passengerIds.includes(p));
      if (preTicket) {
        await release(c, b, ctx, 'Booking ' + b.booking_no + ' cancelled before ticketing'); await store.cancelPassengers(c, id, fresh, null); await store.setStatus(c, id, 'cancelled'); await ev(c, b, 'cancelled', 'cancel_requested', 'cancelled', { type: 'customer', id: customerId }, { refundToman: 0, released: true }); await audit(c, ctx, { type: 'customer', id: customerId }, 'booking_cancelled', b, { released: true });
        return fullView(c, { ...b, status: 'cancelled' });
      }
      const calc = F.computeRefund({ passengers: ps.map(p => ({ id: p.id, fareToman: Number(p.fare_toman), cancelledAt: p.cancelled_at })), cancelIds: fresh, platformFeeToman: Number(b.platform_fee_toman), refundablePlatformFee: refundPolicyOf(b) === 'platform_fee_refundable', rules: (b.price_snapshot || {}).cancellationRules,
        hoursBefore: (b.price_snapshot || {}).departureAt ? (Date.parse(b.price_snapshot.departureAt) - now().getTime()) / 3600000 : NaN, airlineFeeOverrideToman: Number.isSafeInteger(res.providerFeeToman) && res.providerFeeToman > 0 ? res.providerFeeToman : undefined });
      if (calc.needsOperator) { await ev(c, b, 'needs_operator', b.status, b.status, SYS, { why: 'fee not computable after the provider cancelled' }); return { needsOperator: true }; }   // the provider already cancelled: commit what we know, never roll the status back
      const agg = await store.refundsAgg(c, id); if (agg.sum + calc.refundToman > Number(b.total_toman)) { await ev(c, b, 'needs_operator', b.status, b.status, SYS, { why: 'refund would exceed the charge' }); return { needsOperator: true }; }   // row lock held: concurrent cancellations are checked one after another
      const refundId = crypto.randomUUID(); let refundTx = null;
      const row = await store.insertRefund(c, { id: refundId, bookingId: id, sequence: agg.max + 1, kind: 'cancellation', passengerIds: calc.passengerIds, grossToman: calc.grossToman, airlineFeeToman: calc.airlineFeeToman, platformFeeToman: calc.platformFeeToman, refundToman: calc.refundToman, refundTxId: null, idempotencyKey: rkey });
      if (calc.refundToman > 0) { const r = await ledgerIn(c).refund({ actor: SYS, ctx, idemKey: 'bk:' + b.booking_no + ':refund:' + rkey.slice(-16), transactionId: b.capture_tx_id, amount: calc.refundToman, description: 'Refund ' + b.booking_no }); refundTx = r.transaction.id; }
      await store.cancelPassengers(c, id, calc.passengerIds, row.id);
      const left = ps.filter(p => !p.cancelled_at && !calc.passengerIds.includes(p.id)).length, to = left === 0 ? 'cancelled' : 'partially_cancelled';
      await store.setStatus(c, id, to); await ev(c, b, to, 'cancel_requested', to, { type: 'customer', id: customerId }, { refundToman: calc.refundToman, airlineFeeToman: calc.airlineFeeToman, platformFeeKeptToman: calc.platformFeeToman, refundTxId: refundTx, passengers: calc.passengerIds.length });
      await audit(c, ctx, { type: 'customer', id: customerId }, 'booking_refunded', b, { refundToman: calc.refundToman, airlineFeeToman: calc.airlineFeeToman });
      return { ...(await fullView(c, { ...b, status: to })), refund: { refundToman: calc.refundToman, airlineFeeToman: calc.airlineFeeToman, platformFeeKeptToman: calc.platformFeeToman, policy: calc.policy } };
    });
  }
  // ---------- recovery after crashes and unknown answers (never resubmits, never releases by guessing) ----------
  async function recover({ ctx = {}, limit = 100 } = {}) {
    const out = [], staleMs = cfg.staleMs;
    const stale = await db.tx(c => store.listByStatus(c, ['submitting', 'ticketing', 'cancel_requested'], staleMs, limit)), TO = { submitting: 'provider_unknown', ticketing: 'ticket_unknown', cancel_requested: 'cancel_unknown' };
    for (const s of stale) await db.tx(async c => { const b = await store.lock(c, s.id); if (!b || b.status !== s.status) return; await markUnknown(c, b, TO[b.status], ctx, { recovered: true }); out.push({ id: b.id, action: 'marked_unknown' }); });
    const unknown = await db.tx(c => store.listByStatus(c, ['provider_unknown', 'ticket_unknown', 'cancel_unknown'], 0, limit));
    for (const u of unknown) {
      if (!provider.capabilities.lookup) { out.push({ id: u.id, action: 'needs_operator' }); continue; }
      const r = await callProvider(() => provider.lookup(u.provider_request_key, { providerRef: u.provider_ref || null }), providerTimeoutMs);
      if (r.outcome !== 'success') { out.push({ id: u.id, action: 'still_unknown' }); continue; }
      const result = await db.tx(async c => {
        const b = await store.lock(c, u.id); if (!b || b.status !== u.status) return 'moved';
        if (b.status === 'provider_unknown') {
          if (r.status === 'reserved') { await store.setStatus(c, b.id, 'reserved', { provider_ref: r.providerRef || null }); await ev(c, b, 'resolved_reserved', b.status, 'reserved', SYS, { by: 'lookup' }); return 'reserved'; }
          if (r.status === 'ticketed') { await ticketedIn(c, b, ctx, 'provider_unknown', { by: 'lookup' }); return 'ticketed'; }
          if (r.status === 'not_found' && provider.capabilities.lookupAuthoritative) { await release(c, b, ctx, 'Booking ' + b.booking_no + ' not found at the provider'); await store.setStatus(c, b.id, 'failed'); await ev(c, b, 'resolved_failed', 'provider_unknown', 'failed', SYS, { by: 'authoritative lookup' }); await audit(c, ctx, SYS, 'booking_failed', b, { by: 'lookup' }); return 'failed'; }
          if (r.status === 'failed' && caps().lookupAuthoritativeByRef && b.provider_ref) { await release(c, b, ctx, 'Booking ' + b.booking_no + ' failed at the provider'); await store.setStatus(c, b.id, 'failed'); await ev(c, b, 'resolved_failed', b.status, 'failed', SYS, { by: 'lookup' }); await audit(c, ctx, SYS, 'booking_failed', b, { by: 'lookup' }); return 'failed'; }
        } else if (b.status === 'ticket_unknown') {
          if (r.status === 'ticketed') { await ticketedIn(c, b, ctx, 'ticket_unknown', { by: 'lookup' }); return 'ticketed'; }
          if (r.status === 'reserved') { await store.setStatus(c, b.id, 'reserved'); await ev(c, b, 'resolved_not_ticketed', 'ticket_unknown', 'reserved', SYS, { by: 'lookup' }); return 'reserved'; }
          if (r.status === 'failed' && caps().lookupAuthoritativeByRef && b.provider_ref) { await release(c, b, ctx, 'Ticketing failed at the provider for ' + b.booking_no); await store.setStatus(c, b.id, 'failed'); await ev(c, b, 'resolved_failed', 'ticket_unknown', 'failed', SYS, { by: 'lookup' }); await audit(c, ctx, SYS, 'booking_failed', b, { by: 'lookup' }); return 'failed'; }
        } else if (b.status === 'cancel_unknown') {
          const cancelled = (r.cancelledPassengerIds || []); if (cancelled.length) return { cancelled };
        }
        return 'needs_operator';
      });
      if (result && result.cancelled) { const ps = await db.tx(c => store.passengers(c, u.id)), ids = result.cancelled.filter(x => ps.some(p => p.id === x && !p.cancelled_at)); if (ids.length) { const fin = await finishCancel({ id: u.id, customerId: u.customer_id, passengerIds: ids, res: { outcome: 'success', cancelledPassengerIds: ids }, rkey: 'bkc-recover-' + sha(u.id + ids.join()).slice(0, 30), from: 'ticketed', preTicket: !u.capture_tx_id, ctx }); out.push({ id: u.id, action: fin && fin.needsOperator ? 'needs_operator' : 'cancel_resolved' }); continue; } }
      out.push({ id: u.id, action: typeof result === 'string' ? result : 'needs_operator' });
    }
    return out;
  }
  const get = (customerId, no) => db.tx(async c => fullView(c, await owned(c, customerId, no)));
  const list = (customerId, limit = 50) => db.tx(async c => { const rows = await store.listForCustomer(c, customerId, Math.min(Math.max(limit, 1), 100)); return Promise.all(rows.map(b => fullView(c, b))); });
  return { quote, reprice, createBooking, createAndProcess, submit, issueTicket, process, cancel, recover, get, list, view, HOLD_UNKNOWN_MS };
}
module.exports = { createBookingService, bookingNo, HOLD_UNKNOWN_MS };
