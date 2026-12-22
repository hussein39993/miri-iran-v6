'use strict';
// Flight request validation (search + passengers). Contract basis: CONTRACT-EVIDENCE.md (flight). No invented fields.
const { fail } = require('../core');

const IATA = /^[A-Z]{3}$/, LOC_TYPES = ['NONE', 'CITY', 'AIRPORT', 'RAIL_STATION', 'HOTEL', 'COUNTRY'];
const CABINS = ['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST_CLASS', 'ALL'];
const SUPPORTED_TRIP = ['ONE_WAY', 'RETURN']; // CIRCLE/OPEN_JAW exist in schema but no verified UI/contract => refused
const IR_AIRPORTS = new Set(['THR', 'IKA', 'MHD', 'SYZ', 'IFN', 'TBZ', 'AWZ', 'KIH', 'BND', 'RAS', 'KER', 'ABD', 'AZD', 'BUZ', 'GBT', 'HDM', 'JWN', 'KSH', 'OMH', 'PGU', 'RZR', 'SRY', 'SDG', 'ZAH', 'ZBR']);
// Consistency check only (not a coverage claim): both ends Iranian => domestic; exactly one => international.

const pad = n => String(n).padStart(2, '0');
function parseDate(s) {
  if (typeof s !== 'string') return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) { const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? { ms: d.getTime(), day: s, hasTime: false } : null; }
  m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(s);
  if (m) { const ms = Date.parse(s); if (Number.isNaN(ms)) return null; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCDate() === +m[3] ? { ms, day: `${m[1]}-${m[2]}-${m[3]}`, hasTime: true } : null; }
  return null;
}
const dayMs = s => parseDate(s).ms;

function validateSearch(req, { now = Date.now(), maxDaysAhead = 360, iranAirports = IR_AIRPORTS } = {}) {
  const bad = (f, why) => fail('SEARCH_INVALID', `${f}: ${why}`, { field: f });
  if (!req || typeof req !== 'object') bad('request', 'object required');
  const adult = req.adult, child = req.child ?? 0, infant = req.infant ?? 0;
  for (const [k, v] of [['adult', adult], ['child', child], ['infant', infant]]) if (!Number.isInteger(v) || v < 0 || v > 9) bad(k, 'integer 0..9');
  if (adult < 1) bad('adult', 'at least 1');
  if (infant > adult) bad('infant', 'infants cannot exceed adults');
  if (adult + child + infant > 9) bad('passengers', 'max 9');
  const trip = req.tripType;
  if (!SUPPORTED_TRIP.includes(trip)) fail('MODE_UNSUPPORTED', 'trip type not supported by verified contract/UI: ' + String(trip));
  const legs = req.legs;
  if (!Array.isArray(legs) || legs.length === 0 || legs.length > 2) bad('legs', 'one or two legs');
  if (trip === 'ONE_WAY' && legs.length !== 1) bad('legs', 'one-way needs exactly one leg');
  if (trip === 'RETURN' && legs.length !== 2) bad('legs', 'return needs exactly two legs');
  const today = Math.floor(now / 86400000) * 86400000;
  let prev = null; const out = [];
  legs.forEach((l, i) => {
    const o = l.origin, d = l.destination;
    if (!IATA.test(o || '') || !IATA.test(d || '')) bad(`legs[${i}]`, 'IATA codes required');
    if (o === d) bad(`legs[${i}]`, 'origin equals destination');
    const ot = l.originType || 'AIRPORT', dt = l.destinationType || 'AIRPORT';
    if (!LOC_TYPES.includes(ot) || !LOC_TYPES.includes(dt)) bad(`legs[${i}]`, 'location type');
    if (!['AIRPORT', 'CITY'].includes(ot) || !['AIRPORT', 'CITY'].includes(dt)) fail('MODE_UNSUPPORTED', 'only AIRPORT/CITY location types are enabled');
    const p = parseDate(l.date); if (!p) bad(`legs[${i}].date`, 'ISO date required');
    if (p.day < new Date(today).toISOString().slice(0, 10)) bad(`legs[${i}].date`, 'in the past');
    if (p.ms > now + maxDaysAhead * 86400000) bad(`legs[${i}].date`, 'too far ahead');
    if (prev && dayMs(p.day) < dayMs(prev.day)) bad(`legs[${i}].date`, 'legs out of order');
    if (prev && i === 1 && (l.origin !== legs[0].destination)) bad('legs', 'return leg must start where outbound ends');
    prev = p; out.push({ departureDate: l.date, originLocationCode: o, destinationLocationCode: d, originType: ot, destinationType: dt });
  });
  if (trip === 'RETURN' && legs[1].destination !== legs[0].origin) bad('legs', 'return must end at outbound origin');
  const irO = legs.map(l => iranAirports.has(l.origin) || iranAirports.has(l.destination));
  const allIr = legs.every(l => iranAirports.has(l.origin) && iranAirports.has(l.destination));
  const anyIr = irO.some(Boolean);
  if (!anyIr) fail('ROUTE_NOT_VERIFIED', 'route has no Iranian end; coverage not verified');
  const isDomestic = allIr;
  if (req.isDomestic !== undefined && req.isDomestic !== isDomestic) bad('isDomestic', 'inconsistent with route');
  const cabin = req.cabin ?? 'ECONOMY'; if (!CABINS.includes(cabin)) bad('cabin', 'enum');
  const direct = req.stops === 'DIRECT'; if (req.stops !== undefined && !['ALL', 'DIRECT'].includes(req.stops)) bad('stops', 'ALL|DIRECT');
  const body = { adult, child, infant, isDomestic, originDestinationInformations: out, travelPreference: { cabinType: cabin, airTripType: trip } };
  if (req.maxStopsQuantity !== undefined) { if (!['ALL', 'DIRECT'].includes(req.maxStopsQuantity)) bad('maxStopsQuantity', 'ALL|DIRECT per official Swagger'); body.travelPreference.maxStopsQuantity = req.maxStopsQuantity; }
  return { body, isDomestic, counts: { adult, child, infant }, tripType: trip, directOnly: direct, digest: null, firstDeparture: legs[0].date, lastDeparture: legs[legs.length - 1].date };
}

// ---- Iranian national ID checksum (10 digits) ----
function validIranianNationalId(id) {
  if (typeof id !== 'string' || !/^\d{10}$/.test(id) || /^(\d)\1{9}$/.test(id)) return false;
  let s = 0; for (let i = 0; i < 9; i++) s += (+id[i]) * (10 - i);
  const r = s % 11, c = +id[9]; return r < 2 ? c === r : c === 11 - r;
}
const NAME_RE = /^[\p{L}][\p{L}\p{M} '\-]{0,59}$/u;
function ageOn(birthday, onDate) {
  const b = parseDate(birthday), o = parseDate(onDate); if (!b || !o || b.hasTime) return null;
  const bd = new Date(b.ms), od = new Date(dayMs(o.day));
  let a = od.getUTCFullYear() - bd.getUTCFullYear();
  if (od.getUTCMonth() < bd.getUTCMonth() || (od.getUTCMonth() === bd.getUTCMonth() && od.getUTCDate() < bd.getUTCDate())) a--;
  return a;
}
const typeForAge = a => a < 2 ? 'INFANT' : a < 12 ? 'CHILD' : 'ADULT';
function addMonths(day, n) { const d = new Date(dayMs(day)); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); }
const PASSPORT_MIN_MONTHS = 6; // Miri policy (stricter than supplier doc, which states no value)

function validatePassengers(list, ctx) {
  // ctx: { counts:{adult,child,infant}, firstDeparture, lastDeparture, needsPassport, now }
  const bad = (i, f, why) => fail('PASSENGER_INVALID', `passengers[${i}].${f}: ${why}`, { index: i, field: f });
  if (!Array.isArray(list) || list.length === 0) fail('PASSENGER_INVALID', 'passengers required');
  const cnt = { ADULT: 0, CHILD: 0, INFANT: 0 }; const body = []; const seen = new Set();
  const nowDay = new Date(ctx.now ?? Date.now()).toISOString().slice(0, 10);
  list.forEach((p, i) => {
    if (!NAME_RE.test(p.firstName || '') || !NAME_RE.test(p.lastName || '')) bad(i, 'name', 'letters only, no digits');
    if (!['MALE', 'FEMALE'].includes(p.gender)) bad(i, 'gender', 'enum');
    if (!/^[A-Z]{2}$/.test(p.nationalityCode || '')) bad(i, 'nationalityCode', 'ISO alpha-2');
    const age = ageOn(p.birthday, ctx.firstDeparture); if (age === null || age < 0 || age > 120) bad(i, 'birthday', 'invalid');
    if (p.birthday > nowDay) bad(i, 'birthday', 'future');
    const t = typeForAge(age); if (p.passengerType !== t) bad(i, 'passengerType', `age ${age} on departure implies ${t}`);
    cnt[t]++;
    const iranian = p.nationalityCode === 'IR';
    const o = { nationalityCode: p.nationalityCode, firstName: p.firstName.trim(), lastName: p.lastName.trim(), gender: p.gender, birthday: p.birthday, passengerType: t };
    if (iranian) { if (!validIranianNationalId(p.nationalId)) bad(i, 'nationalId', 'valid 10-digit Iranian ID required'); o.nationalId = p.nationalId; }
    else if (p.nationalId !== undefined && p.nationalId !== null && p.nationalId !== '') bad(i, 'nationalId', 'must not be supplied for non-Iranian passengers');
    if (ctx.needsPassport || p.passportInfo) {
      const pp = p.passportInfo; if (!pp) bad(i, 'passportInfo', 'required');
      if (!/^[A-Z]{2}$/.test(pp.countryCode || '')) bad(i, 'passportInfo.countryCode', 'ISO alpha-2');
      // R7.2: issueDate is optional (the Miri owner removed it from the form); it is required only when ctx.requireIssueDate is set,
      // and checked whenever it is present. It is never defaulted or invented.
      if (!parseDate(pp.expireDate)) bad(i, 'passportInfo.dates', 'invalid expire date');
      if (pp.issueDate === undefined || pp.issueDate === null || pp.issueDate === '') { if (ctx.requireIssueDate) bad(i, 'passportInfo.issueDate', 'required'); }
      else { if (!parseDate(pp.issueDate) || pp.issueDate > nowDay) bad(i, 'passportInfo.dates', 'invalid issue date'); if (pp.issueDate >= pp.expireDate) bad(i, 'passportInfo.dates', 'issue after expiry'); }
      if (pp.expireDate < addMonths(ctx.lastDeparture, PASSPORT_MIN_MONTHS)) bad(i, 'passportInfo.expireDate', `must be valid ${PASSPORT_MIN_MONTHS} months beyond last departure`);
      const num = pp.number; if (typeof num !== 'string' || !/^[A-Z0-9]{5,20}$/.test(num)) bad(i, 'passportInfo.number', 'alphanumeric 5-20');
      if (p.nationalityCode === 'IR' && pp.countryCode === 'IR' && num.length !== 9) bad(i, 'passportInfo.number', 'Iranian passport number must be 9 characters');
      o.passportInfo = { countryCode: pp.countryCode, expireDate: pp.expireDate, number: num }; if (pp.issueDate) o.passportInfo.issueDate = pp.issueDate;
      const key = pp.countryCode + num; if (seen.has(key)) bad(i, 'passportInfo.number', 'duplicate'); seen.add(key);
    }
    body.push(o);
  });
  const c = ctx.counts; if (cnt.ADULT !== c.adult || cnt.CHILD !== c.child || cnt.INFANT !== c.infant) fail('PASSENGER_MIX_MISMATCH', 'passenger ages do not match searched counts');
  return body;
}
function validateContact(phone, email) {
  if (typeof phone !== 'string' || !/^\+?[0-9]{8,15}$/.test(phone)) fail('CONTACT_INVALID', 'phone');
  if (typeof email !== 'string' || email.length > 120 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) fail('CONTACT_INVALID', 'email');
  return { phoneNumber: phone, email };
}
module.exports = { validateSearch, validatePassengers, validateContact, validIranianNationalId, parseDate, ageOn, addMonths, IR_AIRPORTS, PASSPORT_MIN_MONTHS, CABINS, SUPPORTED_TRIP };
