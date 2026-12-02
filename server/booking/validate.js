'use strict';
// Input validation for the booking API. Unknown fields are rejected; every message is generic (never echoes personal data).
const { AppError } = require('../errors');
const bad = fields => { throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid.', fields); };
const NAME_RE = /^[\p{L}][\p{L}\p{M} '’-]{0,59}$/u, DOC_RE = /^[A-Za-z0-9]{5,20}$/, OFFER_RE = /^[A-Za-z0-9_.:-]{3,64}$/, DATE_RE = /^(\d{4})-(\d\d)-(\d\d)$/;
function parseDate(s) { const m = DATE_RE.exec(String(s)); if (!m) return null; const y = +m[1], mo = +m[2], d = +m[3], t = Date.UTC(y, mo - 1, d); const dt = new Date(t); return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? t : null; }
const addMonths = (t, n) => { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + n); return d.getTime(); };
const pick = (o, keys, errs, path) => { for (const k of Object.keys(o)) if (!keys.includes(k)) errs[path + k] = 'unknown field'; };
function passenger(p, i, { nowMs, departureMs, minMonths, international }, errs) {
  const at = 'passengers[' + i + '].';
  if (!p || typeof p !== 'object' || Array.isArray(p)) { errs[at.slice(0, -1)] = 'invalid'; return null; }
  pick(p, ['firstName', 'lastName', 'birthDate', 'documentNumber', 'documentExpiry'], errs, at);
  if (typeof p.firstName !== 'string' || !NAME_RE.test(p.firstName.trim())) errs[at + 'firstName'] = 'invalid';
  if (typeof p.lastName !== 'string' || !NAME_RE.test(p.lastName.trim())) errs[at + 'lastName'] = 'invalid';
  const b = parseDate(p.birthDate); if (b === null || b > nowMs || b < Date.UTC(1900, 0, 1)) errs[at + 'birthDate'] = 'invalid';
  if (typeof p.documentNumber !== 'string' || !DOC_RE.test(p.documentNumber)) errs[at + 'documentNumber'] = 'invalid';
  const e = parseDate(p.documentExpiry); if (e === null) errs[at + 'documentExpiry'] = 'invalid';
  else if (e <= nowMs) errs[at + 'documentExpiry'] = 'expired';
  else if (international && departureMs && e < addMonths(departureMs, minMonths)) errs[at + 'documentExpiry'] = 'PASSPORT_EXPIRES_TOO_SOON';   // international flights: valid for N months after departure
  return errs[at + 'firstName'] || errs[at + 'lastName'] || errs[at + 'birthDate'] || errs[at + 'documentNumber'] || errs[at + 'documentExpiry'] ? null : { firstName: p.firstName.trim(), lastName: p.lastName.trim(), birthDate: p.birthDate, documentNumber: p.documentNumber.toUpperCase(), documentExpiry: p.documentExpiry };
}
function createBody(b, { cfg, quote, nowMs }) {
  const errs = {}; pick(b, ['offerId', 'expectedFareToman', 'confirmedFareToman', 'refundPolicy', 'acceptedRefundPolicy', 'passengers', 'idempotencyKey'], errs, '');
  if (typeof b.offerId !== 'string' || !OFFER_RE.test(b.offerId)) errs.offerId = 'invalid';
  const isInt = n => Number.isSafeInteger(n) && n >= 0;
  if (!isInt(b.expectedFareToman) || b.expectedFareToman < 1) errs.expectedFareToman = 'invalid';
  if (b.confirmedFareToman !== undefined && !isInt(b.confirmedFareToman)) errs.confirmedFareToman = 'invalid';
  if (b.acceptedRefundPolicy !== true) errs.acceptedRefundPolicy = 'must be true: the customer has to accept the refund policy before booking';
  if (typeof b.refundPolicy !== 'string') errs.refundPolicy = 'required';
  if (!Array.isArray(b.passengers) || b.passengers.length < 1 || b.passengers.length > cfg.maxPassengers) errs.passengers = 'between 1 and ' + cfg.maxPassengers;
  const dep = quote && quote.departureAt ? Date.parse(quote.departureAt) : NaN;
  const ps = Array.isArray(b.passengers) ? b.passengers.slice(0, cfg.maxPassengers).map((p, i) => passenger(p, i, { nowMs, departureMs: Number.isFinite(dep) ? dep : null, minMonths: cfg.passportMinMonths, international: !quote || quote.international !== false }, errs)) : [];
  if (Object.keys(errs).length) bad(errs);
  return { offerId: b.offerId, expectedFareToman: b.expectedFareToman, confirmedFareToman: b.confirmedFareToman, refundPolicy: b.refundPolicy, passengers: ps };
}
function quoteBody(b) { const errs = {}; pick(b, ['offerId', 'passengerCount'], errs, ''); if (typeof b.offerId !== 'string' || !OFFER_RE.test(b.offerId)) errs.offerId = 'invalid'; if (!Number.isInteger(b.passengerCount) || b.passengerCount < 1 || b.passengerCount > 9) errs.passengerCount = '1..9'; if (Object.keys(errs).length) bad(errs); return b; }
function cancelBody(b, no) { const errs = {}; pick(b, ['passengerIds', 'idempotencyKey'], errs, ''); if (!Array.isArray(b.passengerIds) || !b.passengerIds.length || b.passengerIds.length > 9 || b.passengerIds.some(x => typeof x !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(x))) errs.passengerIds = 'a list of 1 to 9 passenger ids'; if (Object.keys(errs).length) bad(errs); return { passengerIds: Array.from(new Set(b.passengerIds.map(x => x.toLowerCase()))) }; }
module.exports = { createBody, quoteBody, cancelBody, parseDate, addMonths };
