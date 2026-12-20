'use strict';
// Strict response mapping for the six documented flight operations. Anything malformed => { ok:false, code:'MALFORMED' } (fail closed).
const { money, sha256, canonical, CUR } = require('../core');

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const isInt = v => Number.isSafeInteger(v);
const isStr = (v, max = 512) => typeof v === 'string' && v.length > 0 && v.length <= max;
const M = code => ({ ok: false, code: 'MALFORMED', detail: code });

function mapFare(f) {
  if (!isObj(f) || !Object.hasOwn(CUR, f.currency)) return null;
  // Official Swagger declares baseFare optional; keep omitted value unknown rather than zero.
  if (f.baseFare !== undefined && (!isInt(f.baseFare) || f.baseFare < 0)) return null;
  for (const k of ['totalFare', 'totalTax', 'totalCommission', 'totalChargeable']) if (!isInt(f[k]) || f[k] < 0) return null;
  if (f.serviceTax !== undefined && (!isInt(f.serviceTax) || f.serviceTax < 0)) return null;
  const cur = f.currency;
  const consistent = f.totalChargeable === f.totalFare - f.totalCommission; // documented: totalChargeable = totalFare - totalCommission
  return { currency: cur, baseFare: f.baseFare === undefined ? null : money(f.baseFare, cur), totalFare: money(f.totalFare, cur), totalTax: money(f.totalTax, cur), totalCommission: money(f.totalCommission, cur), serviceTax: money(f.serviceTax || 0, cur),
    supplierPayable: money(f.totalChargeable, cur), consistent };
}
function mapSegment(s) {
  if (!isObj(s)) return null;
  for (const k of ['departureAirportLocationCode', 'arrivalAirportLocationCode', 'departureDateTime', 'arrivalDateTime', 'flightNumber', 'marketingAirlineCode']) if (!isStr(s[k], 64)) return null;
  const oa = s.operatingAirline; if (!isObj(oa) || !isStr(oa.code, 8)) return null; // operating carrier must stay visible
  return { from: s.departureAirportLocationCode, to: s.arrivalAirportLocationCode, departs: s.departureDateTime, arrives: s.arrivalDateTime, flightNumber: s.flightNumber,
    marketingCarrier: s.marketingAirlineCode, operatingCarrier: { code: oa.code, flightNumber: oa.flightNumber || null, equipment: oa.equipment || null },
    cabin: s.cabinClassCode || null, bookingClass: s.resBookDesigCode || null, durationMin: isInt(s.journeyDurationPerMinute) ? s.journeyDurationPerMinute : null,
    connectionMin: isInt(s.connectionTimePerMinute) ? s.connectionTimePerMinute : null, seatsRemaining: isInt(s.seatsRemaining) ? s.seatsRemaining : null,
    stopQuantity: isInt(s.stopQuantity) ? s.stopQuantity : 0, baggage: s.baggage ?? null, charter: s.isCharter === true, isReturn: s.isReturn === true };
}
function mapSearch(json, { currencyExpected } = {}) {
  if (!isObj(json) || json.success !== true || !isInt(json.searchId)) return M('envelope');
  if (!['FOUND', 'NO_RESULTS'].includes(json.resultStatus)) return M('resultStatus');
  if (!Array.isArray(json.pricedItineraries)) return M('pricedItineraries');
  if (json.resultStatus === 'NO_RESULTS') return json.pricedItineraries.length === 0 ? { ok: true, status: 'NO_RESULTS', searchId: json.searchId, offers: [] } : M('no_results_with_items');
  if (json.pricedItineraries.length === 0) return M('found_empty');
  const offers = [];
  for (const it of json.pricedItineraries) {
    if (!isObj(it) || !isStr(it.fareSourceCode, 2048) || !Array.isArray(it.originDestinationOptions) || it.originDestinationOptions.length === 0) return M('itinerary');
    const info = it.airItineraryPricingInfo; if (!isObj(info)) return M('pricing');
    const fare = mapFare(info.itinTotalFare); if (!fare) return M('fare');
    if (currencyExpected && fare.currency !== currencyExpected) return M('currency_unexpected');
    const legs = [];
    for (const opt of it.originDestinationOptions) { if (!isObj(opt) || !Array.isArray(opt.flightSegments) || opt.flightSegments.length === 0) return M('option'); const segs = opt.flightSegments.map(mapSegment); if (segs.includes(null)) return M('segment'); legs.push({ segments: segs, stops: segs.length - 1 + segs.reduce((n, s) => n + s.stopQuantity, 0) }); }
    const ptc = [];
    for (const b of (info.ptcFareBreakdowns || info.ptcFareBreakdown || [])) {
      if (!isObj(b) || !isObj(b.passengerTypeQuantity) || !isObj(b.passengerFare)) return M('ptc');
      const q = b.passengerTypeQuantity; if (!['SENIOR_ADT', 'ADT', 'CHD', 'INF'].includes(q.passengerType) || !isInt(q.quantity) || q.quantity < 0) return M('ptc');
      // Supplier can include unused passenger categories at quantity zero. Do not count them as purchased.
      if (q.quantity === 0) continue;
      const pf = b.passengerFare; if (!Object.hasOwn(CUR, pf.currency) || pf.currency !== fare.currency || !isInt(pf.totalFare) || pf.totalFare < 0 || (pf.baseFare !== undefined && (!isInt(pf.baseFare) || pf.baseFare < 0)) || (pf.commission !== undefined && (!isInt(pf.commission) || pf.commission < 0))) return M('ptc_fare');
      ptc.push({ passengerType: q.passengerType, quantity: q.quantity, totalFare: money(pf.totalFare, pf.currency), baseFare: pf.baseFare === undefined ? null : money(pf.baseFare, pf.currency), commission: money(pf.commission || 0, pf.currency), priceCitizenRaw: pf.priceCitizen ?? null });
    }
    const policyList = info.cancellationPolicies ?? it.cancellationPolicies; // documented nesting, legacy mock compatibility
    const pol = Array.isArray(policyList) ? policyList.filter(isObj).map(p => ({ origin: p.origin, destination: p.destination, description: String(p.description || '').slice(0, 300), adultPct: p.adultPenaltyPercentage ?? null, childPct: p.childPenaltyPercentage ?? null, infantPct: p.infantPenaltyPercentage ?? null })) : [];
    const core = { fareSourceCode: it.fareSourceCode, legs: legs.map(l => l.segments.map(s => [s.from, s.to, s.departs, s.flightNumber, s.bookingClass])) };
    offers.push({ fareSourceCode: it.fareSourceCode, itineraryDigest: sha256(canonical(core)), validatingCarrier: it.validatingAirlineCode || null, direction: it.directionInd || null, legs, fare, ptc, cancellationSummary: pol,
      cancellationSummaryIsFinal: false, priceInconsistent: !fare.consistent });
  }
  return { ok: true, status: 'FOUND', searchId: json.searchId, offers };
}
function mapBook(json) {
  if (!isObj(json) || !isStr(json.bookId, 512) || !isStr(json.trackingCode, 128) || !CUR[json.paymentCurrency] || !isInt(json.paymentAmount) || json.paymentAmount < 0) return M('book');
  return { ok: true, bookId: json.bookId, trackingCode: json.trackingCode, payment: money(json.paymentAmount, json.paymentCurrency), hasCheckoutUrl: json.checkoutUrl !== undefined };
}
const ISSUE_STATUSES = ['BOOK_SUCCEED', 'IN_PROGRESS', 'UNKNOWN', 'SUCCEED', 'BOOK_FAILED', 'FAILED', 'CANCELED', 'REFUNDING', 'REFUNDED'];
function mapInquiry(json) {
  if (!isObj(json) || !isStr(json.status, 40) || !isStr(json.trackingCode, 128) || !isObj(json.buyer) || !Array.isArray(json.tickets)) return M('inquiry');
  const tickets = [];
  for (const t of json.tickets) {
    if (!isObj(t) || !isStr(t.serial, 64) || !/^[A-Za-z0-9-]{5,40}$/.test(t.serial)) return M('ticket_serial');
    const routes = Array.isArray(t.cancellationRoutes) ? t.cancellationRoutes : [];
    for (const r of routes) if (!isObj(r) || !isStr(r.routeId, 128)) return M('route');
    tickets.push({ serial: t.serial, pnr: t.pnr || null, passengerType: t.passengerType || null, direction: t.direction || null, documentType: t.documentType || null, routes: routes.map(r => ({ routeId: r.routeId, direction: r.direction || null, origin: r.origin || null, destination: r.destination || null })) });
  }
  return { ok: true, status: json.status, statusKnown: ISSUE_STATUSES.includes(json.status), trackingCode: json.trackingCode, tickets, pnr: json.pnr || null };
}
function mapPenalty(json, req) {
  if (!isObj(json) || !['with_penalty', 'without_penalty', 'unknown_penalty'].includes(json.penaltyStatus) || typeof json.isEligibleForCancellation !== 'boolean' || typeof json.isValid !== 'boolean' || !isStr(json.routeId, 128) || !Array.isArray(json.tickets)) return M('penalty');
  if (req && json.routeId !== req.routeId) return M('route_mismatch');
  const cur = json.currency; if (json.penaltyStatus !== 'unknown_penalty' && !CUR[cur]) return M('currency');
  const out = { ok: true, penaltyStatus: json.penaltyStatus, eligible: json.isEligibleForCancellation, valid: json.isValid, routeId: json.routeId, currency: cur || null, tickets: [], amounts: null };
  if (json.penaltyStatus === 'unknown_penalty') return out;           // never treated as zero
  for (const k of ['totalAmount', 'totalPenaltyAmount', 'totalRefundAmount']) if (!isInt(json[k]) || json[k] < 0) return M('amount');
  let sp = 0, sr = 0;
  for (const t of json.tickets) {
    if (!isObj(t) || !isStr(t.ticketSerial, 64) || !isInt(t.penaltyAmount) || !isInt(t.refundAmount) || !isInt(t.ticketPrice) || t.penaltyAmount < 0 || t.refundAmount < 0) return M('ticket_amount');
    if (t.currency !== undefined && t.currency !== cur) return M('ticket_currency');
    if (t.penaltyAmount + t.refundAmount !== t.ticketPrice) return M('ticket_sum');
    if (req && !req.ticketSerials.includes(t.ticketSerial)) return M('ticket_not_requested');
    sp += t.penaltyAmount; sr += t.refundAmount; out.tickets.push({ serial: t.ticketSerial, penalty: money(t.penaltyAmount, cur), refund: money(t.refundAmount, cur), price: money(t.ticketPrice, cur), noShow: t.noShow === true, valid: t.isValid !== false });
  }
  if (req && out.tickets.length !== req.ticketSerials.length) return M('ticket_count');
  if (sp !== json.totalPenaltyAmount || sr !== json.totalRefundAmount) return M('totals');
  out.amounts = { penalty: money(sp, cur), refund: money(sr, cur) };
  return out;
}
function mapCancel(json) { if (!isObj(json) || !isStr(json.message, 500)) return M('cancel'); return { ok: true, acceptedOnly: true, statusOk: json.status === 'OK' }; }
module.exports = { mapSearch, mapBook, mapInquiry, mapPenalty, mapCancel, ISSUE_STATUSES };
