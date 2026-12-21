'use strict';
// Booking money rules (Stage 3C, SANDBOX). Pure functions, integer toman only, no floating point on money.
// Provider-neutral. Snapp Trip (R6.7, primary provider) returns the real airline penalty from its cancellation-penalty API, which replaces
// these rules (providerFeeToman). For providers without such an API everything provider-specific
// is therefore a parameter (rules, rounding) and anything that cannot be decided from documented data returns needsOperator instead of a guess.
const isInt = n => Number.isSafeInteger(n);
const MAX = 100000000000;
const fail = (code, msg) => { const e = new Error(msg || code); e.code = code; return e; };
const need = (n, what) => { if (!isInt(n) || n < 0 || n > MAX) throw fail('BAD_AMOUNT', what + ' must be a non-negative integer'); return n; };

// Rounding of a computed fraction to a whole `unit` of toman. mode: 'up' (default, in the airline's favour) | 'down' | 'nearest'. unit: 1, 10, 100, 1000 ...
function roundToUnit(valueNumerator, denominator, { mode = 'up', unit = 1 } = {}) {
  if (!isInt(valueNumerator) || !isInt(denominator) || denominator <= 0 || !isInt(unit) || unit <= 0) throw fail('BAD_ROUNDING');
  const per = denominator * unit;                       // work in units of `unit`: value / per
  const q = Math.floor(valueNumerator / per), r = valueNumerator - q * per;
  let u = q; if (r > 0) { if (mode === 'up') u = q + 1; else if (mode === 'nearest') u = (r * 2 >= per) ? q + 1 : q; else if (mode !== 'down') throw fail('BAD_ROUNDING'); }
  return u * unit;
}
// Platform service fee: { type: 'none' } | { type: 'fixed', toman } | { type: 'percent', bps } (basis points, 100 bps = 1 %). Default (and sandbox default): none = 0.
function platformFee(policy, fareToman) {
  need(fareToman, 'fare'); const p = policy || { type: 'none' };
  if (p.type === 'none') return 0;
  if (p.type === 'fixed') return need(p.toman, 'fixed fee');
  if (p.type === 'percent') { if (!isInt(p.bps) || p.bps < 0 || p.bps > 10000) throw fail('BAD_POLICY', 'bps must be 0..10000'); return roundToUnit(fareToman * p.bps, 10000, { mode: 'up' }); }
  throw fail('BAD_POLICY', 'unknown fee type');
}
// Customer-visible refund policy that must be shown and confirmed BEFORE the booking: whether the platform fee is refundable.
const REFUND_POLICIES = ['platform_fee_refundable', 'platform_fee_non_refundable'];
const policyCode = refundablePlatformFee => refundablePlatformFee ? 'platform_fee_refundable' : 'platform_fee_non_refundable';

// Price change between quote and booking. An INCREASE needs explicit confirmation of the exact new amount. A decrease is applied automatically.
function priceCheck(quotedToman, currentToman, confirmedToman) {
  need(quotedToman, 'quoted'); need(currentToman, 'current');
  if (currentToman <= quotedToman) return { ok: true, changed: currentToman < quotedToman, chargeToman: currentToman, needsConfirmation: false };
  if (confirmedToman === currentToman) return { ok: true, changed: true, chargeToman: currentToman, needsConfirmation: false, confirmed: true };
  return { ok: false, changed: true, chargeToman: null, needsConfirmation: true, increaseToman: currentToman - quotedToman, code: 'PRICE_INCREASED' };
}
// Airline cancellation fee from normalised rules: [{ minHoursBefore, percentBps }] (largest minHoursBefore that is <= hoursBefore wins; the fee applies to the amount of the cancelled passengers).
// Rules that only carry a percent without a time threshold (the shape the search adapter returns today) cannot be applied safely -> needsOperator.
function airlineFee(rules, attributableToman, hoursBefore, rounding) {
  need(attributableToman, 'attributable amount');
  if (!Array.isArray(rules) || !rules.length || rules.some(r => !r || !isInt(r.minHoursBefore) || !isInt(r.percentBps) || r.percentBps < 0 || r.percentBps > 10000)) return { needsOperator: true, reason: 'cancellation rules are missing or have no time thresholds' };
  if (!Number.isFinite(hoursBefore)) return { needsOperator: true, reason: 'departure time unknown' };
  const sorted = rules.slice().sort((a, b) => b.minHoursBefore - a.minHoursBefore), rule = sorted.find(r => hoursBefore >= r.minHoursBefore) || sorted[sorted.length - 1];
  const fee = Math.min(attributableToman, roundToUnit(attributableToman * rule.percentBps, 10000, rounding || { mode: 'up', unit: 1 }));
  return { needsOperator: false, feeToman: fee, rule };
}
// Split an amount over items with no loss: largest-remainder method (the parts always add up to the total exactly).
function allocate(total, weights) {
  need(total, 'total'); const sum = weights.reduce((a, b) => a + b, 0); if (!weights.length || sum <= 0) return weights.map(() => 0);
  const parts = weights.map((w, i) => { const num = total * w; return { i, base: Math.floor(num / sum), rem: num % sum }; });
  let left = total - parts.reduce((a, p) => a + p.base, 0);
  parts.slice().sort((a, b) => b.rem - a.rem || a.i - b.i).forEach(p => { if (left > 0) { p.base += 1; left -= 1; } });
  return parts.map(p => p.base);
}
// Refund for cancelled passengers ONLY: passengers = [{ id, fareToman, cancelledAt? }], cancelIds = ids to cancel now.
// refund = (fare + platform-fee share of the cancelled passengers) - airline fee (on the fare) - platform fee share kept when the policy says non-refundable. Never negative, never for a passenger twice.
function computeRefund({ passengers, cancelIds, platformFeeToman = 0, refundablePlatformFee = true, platformFeeAlreadyRefunded = 0, rules, hoursBefore, rounding, airlineFeeOverrideToman }) {
  if (!Array.isArray(passengers) || !passengers.length) throw fail('NO_PASSENGERS');
  const byId = new Map(passengers.map(p => [p.id, p])), ids = Array.from(new Set(cancelIds || []));
  if (!ids.length) throw fail('NOTHING_TO_CANCEL');
  for (const id of ids) { const p = byId.get(id); if (!p) throw fail('UNKNOWN_PASSENGER', String(id)); if (p.cancelledAt) throw fail('ALREADY_CANCELLED', String(id)); }
  const fareGross = ids.reduce((a, id) => a + need(byId.get(id).fareToman, 'passenger fare'), 0), allFare = passengers.reduce((a, p) => a + need(p.fareToman, 'passenger fare'), 0);
  const share = allFare > 0 ? allocate(platformFeeToman, passengers.map(p => p.fareToman)) : passengers.map(() => 0), feeOf = id => share[passengers.findIndex(p => p.id === id)];
  const platformShare = ids.reduce((a, id) => a + feeOf(id), 0);
  let airline = 0;
  if (isInt(airlineFeeOverrideToman)) airline = Math.min(need(airlineFeeOverrideToman, 'airline fee'), fareGross);   // operator-entered from evidence (assisted mode)
  else { const f = airlineFee(rules, fareGross, hoursBefore, rounding); if (f.needsOperator) return { needsOperator: true, reason: f.reason }; airline = f.feeToman; }
  // The customer paid fare + platform fee. The airline fee applies to the fare only. The platform-fee share of the cancelled passengers goes back
  // only when the policy the customer confirmed says so; otherwise we keep it. gross = everything those passengers paid.
  const gross = fareGross + platformShare, keep = refundablePlatformFee ? 0 : platformShare;
  return { needsOperator: false, passengerIds: ids, fareGrossToman: fareGross, grossToman: gross, airlineFeeToman: airline, platformFeeToman: keep, refundToman: gross - airline - keep, platformShareToman: platformShare, policy: policyCode(refundablePlatformFee) };
}
module.exports = { roundToUnit, platformFee, priceCheck, airlineFee, allocate, computeRefund, policyCode, REFUND_POLICIES, MAX };
