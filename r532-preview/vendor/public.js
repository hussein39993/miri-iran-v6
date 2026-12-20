'use strict';
// Public/admin DTOs + search facade. Public payloads never contain fareSourceCode, bookId, trackingCode, checkout URL, supplier refs or PII.
// Required disclosures stay visible: validating + operating carrier, fare conditions summary (labelled non-final), baggage, taxes, currency.
const { redact, money, convert } = require('./core');

function flightOfferDto(offerId, o, { evidence, mode }) {
  return {
    offerId, evidence, testMode: mode !== 'production' || evidence === 'MOCK',
    legs: o.legs.map(l => ({ stops: l.stops, segments: l.segments.map(s => ({ from: s.from, to: s.to, departs: s.departs, arrives: s.arrives, flightNumber: s.flightNumber, marketingCarrier: s.marketingCarrier, operatingCarrier: s.operatingCarrier.code, operatingFlightNumber: s.operatingCarrier.flightNumber, cabin: s.cabin, baggage: s.baggage, charter: s.charter, seatsRemaining: s.seatsRemaining })) })),
    validatingCarrier: o.validatingCarrier,
    price: { currency: o.fare.currency, total: o.fare.totalFare.amount, taxes: o.fare.totalTax.amount, baseFare: o.fare.baseFare?.amount ?? null, note: 'supplier fare; customer total is set by policy after consent' },
    cancellationSummary: { final: false, items: o.cancellationSummary },
    priceBlocked: !!o.priceInconsistent,
  };
}
async function flightSearchPublic({ client, vault, owner, tenant, request, mode, needsPassportFor = r => !r.isDomestic }) {
  const r = await client.search(request);
  if (r.outcome === 'no_results') return { status: 'NO_RESULTS', offers: [] };
  if (r.outcome !== 'success') return { status: r.outcome === 'unknown' ? 'UNAVAILABLE' : 'ERROR', code: r.code || 'UNAVAILABLE', retryable: !!r.retryable, offers: [] };
  const offers = [];
  for (const o of r.offers) {
    const id = await vault.issue({ owner, tenant, query: request, scope: client.scope, mode, priceTotal: o.fare.totalFare,
      internal: { offer: o, searchRequest: request, counts: r.query.counts, firstDeparture: r.query.firstDeparture, lastDeparture: r.query.lastDeparture, needsPassport: needsPassportFor(r.query) } });
    offers.push(flightOfferDto(id, o, { evidence: r.evidence, mode }));
  }
  return { status: 'FOUND', offers };
}
const adminProviderView = ({ registry, config, breakers = {}, mode }) => ({
  mode: config.mode, productionEnabled: false, productionToggleAvailable: false, keyConfigured: config.toJSON().keyConfigured,
  capabilities: registry.list(), breakers, note: 'read-only; credentials are never shown or changed here',
});
const maskOrderForAdmin = o => ({ id: o.id, service: o.service, state: o.state, scope: o.scope, total: o.total, captured: o.captured, refunded: o.refunded, holdRetained: !!o.holdKey && !o.releasedAt && !o.capturedAt, refs: redact(o.refs) });
module.exports = { flightSearchPublic, flightOfferDto, adminProviderView, maskOrderForAdmin };
