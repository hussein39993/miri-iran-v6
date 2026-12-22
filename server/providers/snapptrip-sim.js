'use strict';
// Local Snapp Trip FLIGHT simulator (tests + staging demo, R6.8). No network: it is passed as the transport "send" function.
// Everything it returns is FICTIONAL. Staging uses it only with SNAPPTRIP_TRANSPORT=simulator on a sandbox wallet; offers are labelled simulated.
// Response shapes follow the vendored mappers (official Swagger): search, book, issue, inquiry, cancellations/penalty, cancellations/submit.
// Scripts make it behave badly on purpose: price rises at book, issue refused / pending / lost, unknown penalty, failures after a route.
const BASE = 'https://b2bapiv2.st-beta.dev/flight';
const ENV = Object.freeze({ SNAPPTRIP_MODE: 'sandbox', SNAPPTRIP_FLIGHT_ENABLED: 'true', SNAPPTRIP_SANDBOX_READ_APPROVED: 'true', SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED: 'true',
  SNAPPTRIP_FLIGHT_SANDBOX_API_KEY: 'sim-key-not-a-secret-0001', SNAPPTRIP_FLIGHT_SANDBOX_BASE_URL: BASE });

function createSnappSim(o = {}) {
  const st = { seq: 0, books: new Map(), calls: [], script: Object.assign({ bookPriceDeltaIrr: 0, issue: 'succeed', penalty: 'with_penalty', penaltyIrr: 4000000, cancel: 'ok', searchStatus: 'FOUND' }, o.script || {}) };
  const fareIrr = o.fareIrr || 52000000, commissionIrr = o.commissionIrr || 1500000;
  const json = (status, body) => ({ status, body: JSON.stringify(body) });
  // R7.1 variety mode (o.variety): 4 offers per search with different airlines, one connecting flight (1 stop), business class priced
  // 2.5x economy, international routes priced higher. Fare is encoded in the fareSourceCode so book/penalty stay consistent. FICTIONAL data.
  const IR_AIR = ['IR', 'W5', 'EP', 'QB'], INT_AIR = ['IA', 'W5', 'IR', 'QR'], IRAN = new Set(['THR', 'IKA', 'MHD', 'SYZ', 'IFN', 'TBZ', 'KIH', 'AWZ', 'KSH']);
  const pad = n => String(n).padStart(2, '0');
  const at = (date, min) => { const d = new Date(Date.parse(date + 'T00:00:00+03:30') + min * 60000), x = new Date(d.getTime() + 210 * 60000);
    return x.toISOString().slice(0, 10) + 'T' + pad(x.getUTCHours()) + ':' + pad(x.getUTCMinutes()) + ':00+03:30'; };
  const typeFare = (u, PT) => PT === 'CHD' ? Math.round(u * 0.75 / 1000) * 1000 : PT === 'INF' ? Math.round(u * 0.1 / 1000) * 1000 : u;
  const seatsOf = i => Number.isInteger(st.script.seats) ? st.script.seats : 3 + i;   // tests set script.seats to run out of seats
  function unitFare(i, biz, intl) { return Math.round(((intl ? 140000000 : fareIrr) + i * (intl ? 9000000 : 3000000) - (i === 2 ? (intl ? 20000000 : 6000000) : 0)) * (biz ? 2.5 : 1) / 1000) * 1000; }
  function variety(q, i) {
    const biz = q.travelPreference && q.travelPreference.cabinType === 'BUSINESS', ods = q.originDestinationInformations;
    const intl = !ods.every(l => IRAN.has(l.originLocationCode) && IRAN.has(l.destinationLocationCode)), air = (intl ? INT_AIR : IR_AIR)[i];
    const legs = ods.map((l, n) => {
      const dep = 6 * 60 + 30 + i * 150, dur = intl ? 130 : 85, seg = (from, to, d0, k) => ({ departureAirportLocationCode: from, arrivalAirportLocationCode: to,
        departureDateTime: at(l.departureDate, d0), arrivalDateTime: at(l.departureDate, d0 + dur), flightNumber: air + (500 + i * 20 + n * 2 + k),
        marketingAirlineCode: air, operatingAirline: { code: air, flightNumber: String(500 + i * 20 + n * 2 + k) }, cabinClassCode: biz ? 'BUSINESS' : 'ECONOMY', resBookDesigCode: biz ? 'C' : 'Y',
        journeyDurationPerMinute: dur, seatsRemaining: seatsOf(i), stopQuantity: 0, baggage: biz ? '40KG' : (intl ? '30KG' : '20KG') });
      if (i !== 2) return { flightSegments: [seg(l.originLocationCode, l.destinationLocationCode, dep, 0)] };
      const hub = ['IKA', 'SYZ', 'MHD', 'IFN'].find(h => h !== l.originLocationCode && h !== l.destinationLocationCode);
      return { flightSegments: [seg(l.originLocationCode, hub, dep, 0), seg(hub, l.destinationLocationCode, dep + dur + 75, 1)] };
    });
    // R7.2: fares per passenger type (child 75 %, infant 10 % of the adult fare; tax per seat, infants pay 10 % of it)
    const u = unitFare(i, biz, intl), fu = PT => typeFare(u, PT), tu = intl ? 9000000 : 3000000, taxOf = PT => PT === 'INF' ? tu / 10 : tu;
    const pax = q.adult + q.child + q.infant, total = fu('ADT') * q.adult + fu('CHD') * q.child + fu('INF') * q.infant, com = commissionIrr * pax, tax = taxOf('ADT') * (q.adult + q.child) + taxOf('INF') * q.infant;
    const ptc = [['ADT', q.adult], ['CHD', q.child], ['INF', q.infant]].map(([t, n]) => ({ passengerTypeQuantity: { passengerType: t, quantity: n }, passengerFare: { currency: 'IRR', totalFare: n ? fu(t) * n : 0, baseFare: n ? (fu(t) - taxOf(t)) * n : 0 } }));
    return { fareSourceCode: 'FSC-' + Math.random().toString(36).slice(2) + '-u' + u + '-' + i, validatingAirlineCode: air, directionInd: ods.length > 1 ? 'Return' : 'OneWay', originDestinationOptions: legs,
      airItineraryPricingInfo: { itinTotalFare: { currency: 'IRR', totalFare: total, totalTax: tax, totalCommission: com, totalChargeable: total - com, baseFare: total - tax },
        ptcFareBreakdowns: ptc, cancellationPolicies: [{ origin: ods[0].originLocationCode, destination: ods[0].destinationLocationCode, description: 'Up to 72h before departure: 10%; after: 30%', adultPenaltyPercentage: 10 }] } };
  }
  function itinerary(q, i) {
    if (o.variety) return variety(q, i);
    const legs = q.originDestinationInformations.map((l, n) => ({ flightSegments: [{ departureAirportLocationCode: l.originLocationCode, arrivalAirportLocationCode: l.destinationLocationCode,
      departureDateTime: l.departureDate + 'T0' + (6 + i) + ':30:00+03:30', arrivalDateTime: l.departureDate + 'T0' + (8 + i) + ':05:00+03:30', flightNumber: 'IR' + (700 + i * 10 + n),
      marketingAirlineCode: i % 2 ? 'W5' : 'IR', operatingAirline: { code: i % 2 ? 'W5' : 'IR', flightNumber: String(700 + i) }, cabinClassCode: 'ECONOMY', resBookDesigCode: 'Y', journeyDurationPerMinute: 95, seatsRemaining: 7, stopQuantity: 0, baggage: '20KG' }] }));
    const pax = q.adult + q.child + q.infant, total = (fareIrr + i * 3000000) * pax, com = commissionIrr * pax;
    const ptc = [['ADT', q.adult], ['CHD', q.child], ['INF', q.infant]].map(([t, n]) => ({ passengerTypeQuantity: { passengerType: t, quantity: n }, passengerFare: { currency: 'IRR', totalFare: n ? (fareIrr + i * 3000000) * n : 0, baseFare: n ? (fareIrr + i * 3000000 - 2000000) * n : 0 } }));
    return { fareSourceCode: 'FSC-' + Math.random().toString(36).slice(2) + '-' + i, validatingAirlineCode: 'IR', directionInd: q.originDestinationInformations.length > 1 ? 'Return' : 'OneWay', originDestinationOptions: legs,
      airItineraryPricingInfo: { itinTotalFare: { currency: 'IRR', totalFare: total, totalTax: 3000000 * pax, totalCommission: com, totalChargeable: total - com, baseFare: total - 3000000 * pax },
        ptcFareBreakdowns: ptc, cancellationPolicies: [{ origin: q.originDestinationInformations[0].originLocationCode, destination: q.originDestinationInformations[0].destinationLocationCode, description: 'Up to 72h before departure: 10%; after: 30%', adultPenaltyPercentage: 10 }] } };
  }
  async function send(req) {
    const u = new URL(req.url); if (u.origin + '/flight' !== BASE) throw Error('simulator: wrong host');
    if (req.headers['api-key'] !== ENV.SNAPPTRIP_FLIGHT_SANDBOX_API_KEY) return json(401, { message: 'unauthorized' });
    const path = u.pathname.replace('/flight', ''), body = req.body ? JSON.parse(req.body) : null; st.calls.push(req.method + ' ' + path.replace(/inquiry\/.+$/, 'inquiry/:id'));
    const s = st.script;
    if (path === '/api/v1/search') {
      if (s.searchStatus === 'NO_RESULTS') return json(200, { success: true, searchId: 1, resultStatus: 'NO_RESULTS', pricedItineraries: [] });
      // an airline only sells what it has: offers with fewer free seats than adults + children (infants sit on a lap) are not returned
      const its = (o.variety ? [0, 1, 2, 3] : [0, 1]).filter(i => !o.variety || seatsOf(i) >= body.adult + body.child).map(i => itinerary(body, i));
      if (!its.length) return json(200, { success: true, searchId: ++st.seq, resultStatus: 'NO_RESULTS', pricedItineraries: [] });
      return json(200, { success: true, searchId: ++st.seq, resultStatus: 'FOUND', pricedItineraries: its });
    }
    if (path === '/api/v1/book') {
      if (s.book === 'timeout') return new Promise(() => {});                     // never answers: the transport times out (unknown)
      if (s.book === 'reject') return json(410, { message: 'fare expired' });
      if (!body || !body.fareSourceCode || !Array.isArray(body.passengers) || !body.phoneNumber || !body.email) return json(400, { message: 'bad request' });
      const id = 'BK' + (++st.seq).toString().padStart(8, '0'), m = /-(\d)$/.exec(body.fareSourceCode), i = m ? +m[1] : 0, pax = body.passengers.length;
      const uf = /-u(\d+)-\d$/.exec(body.fareSourceCode), unit = uf ? Number(uf[1]) : fareIrr + i * 3000000;
      const T3 = { ADULT: 'ADT', CHILD: 'CHD', INFANT: 'INF' }, payable = (uf ? body.passengers.reduce((a, p) => a + typeFare(unit, T3[p.passengerType] || 'ADT'), 0) : unit * pax) - commissionIrr * pax + s.bookPriceDeltaIrr;
      st.books.set(id, { id, tracking: 'TRK' + st.seq, status: 'BOOK_SUCCEED', pax, passengers: body.passengers, issueCalls: 0, unit });
      return json(200, { bookId: id, trackingCode: 'TRK' + st.seq, paymentCurrency: 'IRR', paymentAmount: payable });
    }
    if (path === '/api/v1/issue') {
      const b = st.books.get(body && body.bookId); if (!b) return json(404, { message: 'not found' }); b.issueCalls++;
      if (s.issue === 'wallet') return json(402, { message: 'insufficient agency balance' });
      if (s.issue === 'fail') { b.status = 'FAILED'; return json(200, { status: 'FAILED' }); }
      if (s.issue === 'pending') { b.status = 'IN_PROGRESS'; return json(200, { status: 'IN_PROGRESS' }); }
      if (s.issue === 'lost') { b.status = 'SUCCEED'; return new Promise(() => {}); }   // issued at the provider, answer never arrives
      b.status = 'SUCCEED'; return json(200, { status: 'SUCCEED' });
    }
    const inq = /^\/api\/v1\/inquiry\/(.+)$/.exec(path);
    if (inq) {
      const b = st.books.get(decodeURIComponent(inq[1])); if (!b) return json(404, { message: 'not found' });
      const tickets = b.status === 'SUCCEED' || b.status === 'CANCELED' ? Array.from({ length: b.pax }, (_, k) => ({ serial: 'TKT' + b.id.slice(2) + k, pnr: 'PNR' + b.id.slice(-4), passengerType: 'ADULT', direction: 'OUTBOUND', cancellationRoutes: [{ routeId: 'R-' + b.id + '-1', direction: 'OUTBOUND' }] })) : [];
      return json(200, { status: b.status, trackingCode: b.tracking, buyer: { email: 'hidden' }, tickets, pnr: tickets.length ? 'PNR' + b.id.slice(-4) : undefined });
    }
    if (path === '/api/v1/cancellations/penalty') {
      const b = [...st.books.values()].find(x => x.tracking === body.trackingCode); if (!b) return json(404, { message: 'not found' });
      if (s.penalty === 'unknown') return json(200, { penaltyStatus: 'unknown_penalty', isEligibleForCancellation: true, isValid: true, routeId: body.routeId, tickets: [] });
      if (s.penalty === 'not_eligible') return json(200, { penaltyStatus: 'with_penalty', isEligibleForCancellation: false, isValid: true, routeId: body.routeId, currency: 'IRR', totalAmount: 0, totalPenaltyAmount: 0, totalRefundAmount: 0, tickets: body.ticketSerials.map(t => ({ ticketSerial: t, penaltyAmount: 0, refundAmount: 0, ticketPrice: 0, currency: 'IRR' })) });
      const price = b.unit || fareIrr, pen = s.penaltyIrr, tickets = body.ticketSerials.map(t => ({ ticketSerial: t, penaltyAmount: pen, refundAmount: price - pen, ticketPrice: price, currency: 'IRR' }));
      return json(200, { penaltyStatus: 'with_penalty', isEligibleForCancellation: true, isValid: true, routeId: body.routeId, currency: 'IRR', totalAmount: price * tickets.length, totalPenaltyAmount: pen * tickets.length, totalRefundAmount: (price - pen) * tickets.length, tickets });
    }
    if (path === '/api/v1/cancellations/submit') {
      const b = [...st.books.values()].find(x => x.tracking === body.trackingCode); if (!b) return json(404, { message: 'not found' });
      if (s.cancel === 'refuse') return json(409, { message: 'cannot cancel' });
      b.status = 'CANCELED'; return json(200, { message: 'cancellation request accepted', status: 'OK' });
    }
    return json(404, { message: 'unknown route' });
  }
  return { send, state: st, ENV };
}
module.exports = { createSnappSim, SIM_ENV: ENV, SIM_BASE: BASE };
