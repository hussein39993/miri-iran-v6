'use strict';
// Input validation for the booking API. Unknown fields are rejected; every message is generic (never echoes personal data).
const { AppError } = require('../errors');
const { isCountry } = require('../geo/countries');   // R7.2: one ISO 3166-1 country list for the whole project
const bad = fields => { throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid.', fields); };
const NAME_RE = /^[\p{L}][\p{L}\p{M} '’-]{0,59}$/u, DOC_RE = /^[A-Za-z0-9]{5,20}$/, OFFER_RE = /^[A-Za-z0-9_.:-]{3,64}$/, DATE_RE = /^(\d{4})-(\d\d)-(\d\d)$/;
function parseDate(s) { const m = DATE_RE.exec(String(s)); if (!m) return null; const y = +m[1], mo = +m[2], d = +m[3], t = Date.UTC(y, mo - 1, d); const dt = new Date(t); return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? t : null; }
const addMonths = (t, n) => { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + n); return d.getTime(); };
const pick = (o, keys, errs, path) => { for (const k of Object.keys(o)) if (!keys.includes(k)) errs[path + k] = 'unknown field'; };
// Extra passenger data some providers need (R6.7 Snapp Trip). Only accepted when the provider asks for it; stored encrypted.
const ISO2 = /^[A-Z]{2}$/, PHONE_RE = /^\+?[0-9]{8,15}$/;
function profileOf(pr, at, required, needPhone, nowMs, errs) {
  if (!pr || typeof pr !== 'object' || Array.isArray(pr)) { errs[at + 'profile'] = 'required'; return null; }
  pick(pr, ['gender', 'nationality', 'nationalId', 'documentCountry', 'documentIssueDate', 'phoneNumber'], errs, at + 'profile.');
  const o = {}, e = k => { errs[at + 'profile.' + k] = 'invalid'; };
  if (pr.gender !== undefined || required.includes('gender')) { if (!['MALE', 'FEMALE'].includes(pr.gender)) e('gender'); else o.gender = pr.gender; }
  if (pr.nationality !== undefined || required.includes('nationality')) { const n = String(pr.nationality || '').toUpperCase(); if (!ISO2.test(n) || !isCountry(n)) e('nationality'); else o.nationality = n; }
  if (pr.nationalId !== undefined && pr.nationalId !== null && pr.nationalId !== '') { if (!/^[0-9]{10}$/.test(String(pr.nationalId))) e('nationalId'); else o.nationalId = String(pr.nationalId); }
  if (o.nationality === 'IR' && !o.nationalId) errs[at + 'profile.nationalId'] = 'required for Iranian passengers';
  if (pr.documentCountry !== undefined && pr.documentCountry !== null && pr.documentCountry !== '') { const c = String(pr.documentCountry).toUpperCase(); if (!ISO2.test(c) || !isCountry(c)) e('documentCountry'); else o.documentCountry = c; }
  if (pr.documentIssueDate !== undefined && pr.documentIssueDate !== null && pr.documentIssueDate !== '') { const t = parseDate(pr.documentIssueDate); if (t === null || t > nowMs) e('documentIssueDate'); else o.documentIssueDate = pr.documentIssueDate; }
  if (pr.phoneNumber !== undefined && pr.phoneNumber !== null && pr.phoneNumber !== '') { if (!PHONE_RE.test(String(pr.phoneNumber))) e('phoneNumber'); else o.phoneNumber = String(pr.phoneNumber); }
  if (needPhone && !o.phoneNumber) errs[at + 'profile.phoneNumber'] = 'required (contact phone for the provider)';
  return o;
}
function passenger(p, i, { nowMs, departureMs, minMonths, international, profile }, errs) {
  const at = 'passengers[' + i + '].';
  if (!p || typeof p !== 'object' || Array.isArray(p)) { errs[at.slice(0, -1)] = 'invalid'; return null; }
  pick(p, ['firstName', 'lastName', 'birthDate', 'documentNumber', 'documentExpiry'].concat(profile ? ['profile'] : []), errs, at);
  const pr = profile ? profileOf(p.profile, at, profile.required || [], i === 0 && profile.phone, nowMs, errs) : null;
  // R7.2 (owner decision): the passport issue date is NOT collected. Only a provider that really needs it turns the rule back on
  // (BOOKING_REQUIRE_PASSPORT_ISSUE_DATE=true). A date that is sent anyway (old clients, saved data) is still checked, never invented.
  if (pr && profile.requireIssueDate && (international || pr.nationality !== 'IR') && !pr.documentIssueDate) errs[at + 'profile.documentIssueDate'] = 'required for passport travel';
  if (pr && pr.documentIssueDate && parseDate(p.documentExpiry) !== null && parseDate(pr.documentIssueDate) >= parseDate(p.documentExpiry)) errs[at + 'profile.documentIssueDate'] = 'after expiry';
  if (typeof p.firstName !== 'string' || !NAME_RE.test(p.firstName.trim())) errs[at + 'firstName'] = 'invalid';
  if (typeof p.lastName !== 'string' || !NAME_RE.test(p.lastName.trim())) errs[at + 'lastName'] = 'invalid';
  const b = parseDate(p.birthDate); if (b === null || b > nowMs || b < Date.UTC(1900, 0, 1)) errs[at + 'birthDate'] = 'invalid';
  if (typeof p.documentNumber !== 'string' || !DOC_RE.test(p.documentNumber)) errs[at + 'documentNumber'] = 'invalid';
  const e = parseDate(p.documentExpiry); if (e === null) errs[at + 'documentExpiry'] = 'invalid';
  else if (e <= nowMs) errs[at + 'documentExpiry'] = 'expired';
  else if (international && departureMs && e < addMonths(departureMs, minMonths)) errs[at + 'documentExpiry'] = 'PASSPORT_EXPIRES_TOO_SOON';   // international flights: valid for N months after departure
  if (Object.keys(errs).some(k => k.startsWith(at))) return null;
  const out = { firstName: p.firstName.trim(), lastName: p.lastName.trim(), birthDate: p.birthDate, documentNumber: p.documentNumber.toUpperCase(), documentExpiry: p.documentExpiry };
  if (pr) out.profile = pr;
  return out;
}
// R7.2 who is told about flight changes: the account holder (default) or another person (name + e-mail and/or phone). Stored encrypted.
const EMAIL_RE = /^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[^\s@<>]{2,24}$/;
function notifyOf(n, errs) {
  if (n === undefined || n === null) return { to: 'self' };
  if (typeof n !== 'object' || Array.isArray(n)) { errs.notify = 'invalid'; return null; }
  pick(n, ['to', 'name', 'email', 'phone'], errs, 'notify.');
  if (n.to === 'self') return { to: 'self' };
  if (n.to !== 'other') { errs['notify.to'] = 'self or other'; return null; }
  const o = { to: 'other' };
  if (typeof n.name !== 'string' || !NAME_RE.test(n.name.trim())) errs['notify.name'] = 'invalid'; else o.name = n.name.trim();
  if (n.email) { const e = String(n.email).trim().toLowerCase(); if (!EMAIL_RE.test(e)) errs['notify.email'] = 'invalid'; else o.email = e; }
  if (n.phone) { const ph = String(n.phone).trim(); if (!PHONE_RE.test(ph)) errs['notify.phone'] = 'invalid'; else o.phone = ph; }
  if (!o.email && !o.phone && !errs['notify.email'] && !errs['notify.phone']) errs['notify.email'] = 'an e-mail or a phone is required';
  return o;
}
function createBody(b, { cfg, quote, nowMs, profile }) {
  const errs = {}; pick(b, ['offerId', 'expectedFareToman', 'confirmedFareToman', 'refundPolicy', 'acceptedRefundPolicy', 'passengers', 'idempotencyKey', 'notify'], errs, '');
  const notify = notifyOf(b.notify, errs);
  if (typeof b.offerId !== 'string' || !OFFER_RE.test(b.offerId)) errs.offerId = 'invalid';
  const isInt = n => Number.isSafeInteger(n) && n >= 0;
  if (!isInt(b.expectedFareToman) || b.expectedFareToman < 1) errs.expectedFareToman = 'invalid';
  if (b.confirmedFareToman !== undefined && !isInt(b.confirmedFareToman)) errs.confirmedFareToman = 'invalid';
  if (b.acceptedRefundPolicy !== true) errs.acceptedRefundPolicy = 'must be true: the customer has to accept the refund policy before booking';
  if (typeof b.refundPolicy !== 'string') errs.refundPolicy = 'required';
  if (!Array.isArray(b.passengers) || b.passengers.length < 1 || b.passengers.length > cfg.maxPassengers) errs.passengers = 'between 1 and ' + cfg.maxPassengers;
  const dep = quote && quote.departureAt ? Date.parse(quote.departureAt) : NaN;
  const ps = Array.isArray(b.passengers) ? b.passengers.slice(0, cfg.maxPassengers).map((p, i) => passenger(p, i, { nowMs, departureMs: Number.isFinite(dep) ? dep : null, minMonths: cfg.passportMinMonths, international: !quote || quote.international !== false, profile }, errs)) : [];
  // R7.3: the same passport (number + issuing country) may appear only once in one booking; other bookings are not affected
  const docKey = p => (p && typeof p.documentNumber === 'string' ? p.documentNumber.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');
  const issuer = p => (p && p.profile && typeof p.profile === 'object' ? String(p.profile.documentCountry || '').toUpperCase() : '');
  if (Array.isArray(b.passengers)) b.passengers.slice(0, cfg.maxPassengers).forEach((p, j, all) => {
    const k = docKey(p); if (!k) return;
    for (let i = 0; i < j; i++) if (docKey(all[i]) === k && (!issuer(all[i]) || !issuer(p) || issuer(all[i]) === issuer(p))) { errs['passengers[' + j + '].documentNumber'] = 'duplicate'; break; }
  });
  if (quote && Number.isInteger(quote.passengerCount) && Array.isArray(b.passengers) && b.passengers.length !== quote.passengerCount) errs.passengers = 'this offer was priced for ' + quote.passengerCount + ' passenger(s)';
  if (Object.keys(errs).length) bad(errs);
  return { offerId: b.offerId, expectedFareToman: b.expectedFareToman, confirmedFareToman: b.confirmedFareToman, refundPolicy: b.refundPolicy, passengers: ps, notify };
}
// R6.7 search body: the fields the Snapp Trip contract supports (the vendored validator re-checks dates, routes and the passenger mix).
function searchBody(b) {
  const errs = {}; pick(b, ['adult', 'child', 'infant', 'tripType', 'legs', 'cabin'], errs, '');
  for (const k of ['adult', 'child', 'infant']) if (b[k] !== undefined && (!Number.isInteger(b[k]) || b[k] < 0 || b[k] > 9)) errs[k] = '0..9';
  if (!Number.isInteger(b.adult) || b.adult < 1) errs.adult = 'at least 1';
  // R7.2 passenger mix: at most 9 travellers, an infant (under 2, no seat) sits on an adult's lap so infants <= adults
  else if (!errs.child && !errs.infant) { if (b.adult + (b.child || 0) + (b.infant || 0) > 9) errs.passengers = 'at most 9 passengers'; if ((b.infant || 0) > b.adult) errs.infant = 'at most one infant per adult'; }
  if (!['ONE_WAY', 'RETURN'].includes(b.tripType)) errs.tripType = 'ONE_WAY or RETURN';
  if (b.cabin !== undefined && !['ECONOMY', 'BUSINESS'].includes(b.cabin)) errs.cabin = 'ECONOMY or BUSINESS';
  if (!Array.isArray(b.legs) || b.legs.length < 1 || b.legs.length > 2) errs.legs = 'one or two legs';
  else b.legs.forEach((l, i) => { if (!l || typeof l !== 'object') { errs['legs[' + i + ']'] = 'invalid'; return; } pick(l, ['origin', 'destination', 'date'], errs, 'legs[' + i + '].');
    if (!/^[A-Z]{3}$/.test(l.origin || '')) errs['legs[' + i + '].origin'] = 'IATA'; if (!/^[A-Z]{3}$/.test(l.destination || '')) errs['legs[' + i + '].destination'] = 'IATA'; if (parseDate(l.date) === null) errs['legs[' + i + '].date'] = 'YYYY-MM-DD'; });
  if (Object.keys(errs).length) bad(errs);
  return { adult: b.adult, child: b.child || 0, infant: b.infant || 0, tripType: b.tripType, cabin: b.cabin || 'ECONOMY', legs: b.legs.map(l => ({ origin: l.origin, destination: l.destination, date: l.date })) };
}
function quoteBody(b) { const errs = {}; pick(b, ['offerId', 'passengerCount'], errs, ''); if (typeof b.offerId !== 'string' || !OFFER_RE.test(b.offerId)) errs.offerId = 'invalid'; if (!Number.isInteger(b.passengerCount) || b.passengerCount < 1 || b.passengerCount > 9) errs.passengerCount = '1..9'; if (Object.keys(errs).length) bad(errs); return b; }
// R7.2 add/remove a passenger after choosing a flight: the same flight is priced again for the new mix (no booking, no money moves)
function repriceBody(b) {
  const errs = {}; pick(b, ['offerId', 'adult', 'child', 'infant'], errs, ''); if (typeof b.offerId !== 'string' || !OFFER_RE.test(b.offerId)) errs.offerId = 'invalid';
  for (const k of ['adult', 'child', 'infant']) if (!Number.isInteger(b[k]) || b[k] < 0 || b[k] > 9) errs[k] = '0..9';
  if (!errs.adult && b.adult < 1) errs.adult = 'at least 1';
  if (!Object.keys(errs).length) { if (b.adult + b.child + b.infant > 9) errs.passengers = 'at most 9 passengers'; if (b.infant > b.adult) errs.infant = 'at most one infant per adult'; }
  if (Object.keys(errs).length) bad(errs); return { offerId: b.offerId, adult: b.adult, child: b.child, infant: b.infant };
}
function cancelBody(b, no) { const errs = {}; pick(b, ['passengerIds', 'idempotencyKey'], errs, ''); if (!Array.isArray(b.passengerIds) || !b.passengerIds.length || b.passengerIds.length > 9 || b.passengerIds.some(x => typeof x !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(x))) errs.passengerIds = 'a list of 1 to 9 passenger ids'; if (Object.keys(errs).length) bad(errs); return { passengerIds: Array.from(new Set(b.passengerIds.map(x => x.toLowerCase()))) }; }
module.exports = { createBody, quoteBody, cancelBody, searchBody, repriceBody, parseDate, addMonths };
