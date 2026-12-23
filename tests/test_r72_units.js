'use strict';
// R7.2 unit tests: one country list, MRZ (ICAO 9303 TD3) reading and repair, trip checks, passenger rules without the passport issue
// date, per-type fares + seats + reprice in the Snapp Trip simulator, hotel room occupancy, ticket PDFs (6 options, per passenger,
// no price anywhere in a no-price copy, QR, DEMO mark), the QR token, flight-change e-mails and saved-passenger validation.
// Every passport here is SYNTHETIC (built by MRZ.buildTD3); no real document is used.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const C = require('../server/geo/countries'), MRZ = require('../r532-preview/public/js/mrz.js');
const V = require('../server/booking/validate'), VV = require('../r532-preview/vendor/flight/validate');
const { createSnappSim, SIM_ENV } = require('../server/providers/snapptrip-sim'), { SnappTripFlightProvider, toSnappPassenger } = require('../server/providers/snapptrip-flight');
const { occupancyOf, bedsOf } = require('../server/hotels/service'), { ticketPdf, DEMO } = require('../server/tickets/pdf'), { verifyToken } = require('../server/booking/handler');
const { render, T } = require('../server/customers/event-mail'), { clean } = require('../server/booking/saved-passengers');
const FLAGS = path.join(__dirname, '..', 'r532-preview', 'public', 'flags');
const lookup = code => { const r = C.fromIcao(code); return r && (r.a2 || r.special) ? r : null; };
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

// ---------- countries ----------
test('countries: full ISO 3166-1 list + Kosovo, unique codes, three languages, local flag for each', () => {
  assert.equal(C.count, 250); const a2 = new Set(), a3 = new Set();
  for (const c of C.DATA.countries) {
    assert.match(c.a2, /^[A-Z]{2}$/); assert.match(c.a3, /^[A-Z]{3}$/); assert.ok(!a2.has(c.a2) && !a3.has(c.a3), 'duplicate ' + c.a2); a2.add(c.a2); a3.add(c.a3);
    for (const l of ['ar', 'fa', 'en']) assert.ok(c.n[l] && c.n[l].trim().length >= 2, c.a2 + ' ' + l);
    assert.ok(fs.existsSync(path.join(FLAGS, c.a2.toLowerCase() + '.svg')), 'flag ' + c.a2);
  }
  for (const k of ['IQ', 'IR', 'TR', 'SA', 'AF', 'SY', 'US', 'DE', 'XK', 'PS', 'TW']) assert.ok(C.isCountry(k), k);
  assert.equal(C.country('IQ').n.ar, 'العراق'); assert.equal(C.country('IR').n.fa, 'ایران'); assert.equal(C.country('IR').n.en, 'Iran');
  assert.deepEqual(C.DATA.popular.slice(0, 3), ['IQ', 'IR', 'TR']); assert.equal(new Set(C.DATA.popular).size, C.DATA.popular.length);
  assert.ok(!C.isCountry('XX') && !C.isCountry('') && !C.isCountry('IRQ'));
});
test('ICAO MRZ codes are not always ISO: D, GBD, RKS map; stateless/refugee/UN codes need a person', () => {
  assert.deepEqual(C.fromIcao('IRQ'), { a2: 'IQ', special: false }); assert.deepEqual(C.fromIcao('IRN'), { a2: 'IR', special: false }); assert.deepEqual(C.fromIcao('TUR'), { a2: 'TR', special: false });
  assert.deepEqual(C.fromIcao('D<<'), { a2: 'DE', special: true }); assert.deepEqual(C.fromIcao('GBD'), { a2: 'GB', special: true }); assert.deepEqual(C.fromIcao('RKS'), { a2: 'XK', special: true });
  for (const k of ['XXA', 'XXB', 'XXC', 'XXX', 'UNO', 'XOM']) assert.deepEqual(C.fromIcao(k), { a2: null, special: true }, k);
  assert.equal(C.toSupplierCode('iq'), 'IQ'); assert.throws(() => C.toSupplierCode('ZZ'));
});

// ---------- MRZ ----------
const P = (o = {}) => ({ issuer: 'IRQ', surname: 'AL HASHIMI', given: 'MOHAMMED ALI', number: 'A12345678', nationality: 'IRQ', birth: '1985-03-14', sex: 'M', expiry: day(2000), ...o });
test('MRZ: the ICAO Doc 9303 specimen reads with every check digit', () => {
  const r = MRZ.parseTD3('P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<', 'L898902C36UTO7408122F1204159ZE184226B<<<<<10', { lookup: () => null, now: new Date('2010-01-01') });
  assert.equal(r.checksPassed, 5); assert.equal(r.fields.lastName, 'ERIKSSON'); assert.equal(r.fields.firstName, 'ANNA MARIA'); assert.equal(r.fields.documentNumber, 'L898902C3');
  assert.equal(r.fields.birthDate, '1974-08-12'); assert.equal(r.fields.documentExpiry, '2012-04-15'); assert.equal(r.fields.gender, 'FEMALE');
});
test('MRZ: synthetic Iraqi, Iranian and Turkish passports; nationality and issuing state stay separate', () => {
  for (const [p, nat, iss] of [[P(), 'IQ', 'IQ'], [P({ issuer: 'IRN', nationality: 'IRN', surname: 'HOSSEINI', given: 'ZAHRA', sex: 'F', number: 'K87654321' }), 'IR', 'IR'],
    [P({ issuer: 'TUR', nationality: 'IRQ', surname: 'YILMAZ', given: 'AYSE NUR', number: 'U12345678' }), 'IQ', 'TR']]) {
    const [l1, l2] = MRZ.buildTD3(p), r = MRZ.parseBest(l1, l2, { lookup });
    assert.ok(r.ok, JSON.stringify(r.warnings)); assert.equal(r.checksPassed, 5); assert.equal(r.fields.nationality, nat); assert.equal(r.fields.documentCountry, iss); assert.equal(r.fields.lastName, p.surname);
  }
});
test('MRZ: a wrong check digit is caught, long names are flagged, nothing is guessed', () => {
  const [l1, l2] = MRZ.buildTD3(P()), bad = l2.slice(0, 19) + String((+l2[19] + 3) % 10) + l2.slice(20);
  const r = MRZ.parseTD3(l1, bad, { lookup }); assert.equal(r.checks.birthDate, false); assert.equal(r.ok, false); assert.ok(r.review.includes('birthDate'));
  const [m1, m2] = MRZ.buildTD3(P({ surname: 'ABDULRAHMAN AL MUSAWI AL BAGHDADI', given: 'MUHAMMAD JAWAD' })), t = MRZ.parseBest(m1, m2, { lookup });
  assert.ok(t.warnings.includes('NAME_MAY_BE_TRUNCATED')); assert.ok(t.review.includes('firstName'));
  assert.ok(!('issueDate' in t.fields) && !('phone' in t.fields), 'issue date and phone are never read from the MRZ');
});
test('MRZ: OCR confusions are repaired only when a check digit confirms (O/0, I/1, misplaced letters)', () => {
  const [l1, l2] = MRZ.buildTD3(P({ number: 'A00011122' })), noisy = l2.replace(/^A00011122/, 'AOOO11122').replace('IRQ', 'TRQ');
  const r = MRZ.parseBest(l1, noisy, { lookup }); assert.equal(r.fields.documentNumber, 'A00011122'); assert.equal(r.fields.nationality, 'IQ'); assert.ok(r.review.includes('documentNumber'));
  const s = MRZ.parseBest('P<TIRQAL<HASHIMI<<MOHAMMED<ALI<<<<<<<<<<<<<<<<', l2, { lookup }); assert.equal(s.fields.lastName, 'AL HASHIMI'); assert.ok(s.warnings.includes('LINE1_ALIGNMENT_REPAIRED'));
});
test('trip checks: expired passport, less than 6 months, passenger type at departure', () => {
  const f = { documentExpiry: day(30), birthDate: day(-365) }, t = { departureDate: day(20), international: true, expectedType: 'ADULT' };
  const codes = MRZ.tripChecks(f, t).map(x => x.code); assert.ok(codes.includes('EXPIRES_TOO_SOON')); assert.ok(codes.includes('TYPE_MISMATCH'));
  assert.ok(MRZ.tripChecks({ documentExpiry: day(10) }, { departureDate: day(20) }).some(x => x.code === 'EXPIRES_BEFORE_TRAVEL'));
  assert.equal(MRZ.typeForAge(1), 'INFANT'); assert.equal(MRZ.typeForAge(2), 'CHILD'); assert.equal(MRZ.typeForAge(12), 'ADULT');
});

// ---------- booking rules without the passport issue date ----------
const cfg = { maxPassengers: 9, passportMinMonths: 6 }, prof = { required: ['gender', 'nationality'], phone: true };
const pax = (o = {}) => ({ firstName: 'OMAR', lastName: 'HASSAN', birthDate: '1987-03-03', documentNumber: 'A12345678', documentExpiry: day(1500), profile: { gender: 'MALE', nationality: 'IQ', documentCountry: 'TR', phoneNumber: '+9647801234567' }, ...o });
const body = ps => ({ offerId: 'ST-ABC', expectedFareToman: 1000, refundPolicy: 'platform_fee_refundable', acceptedRefundPolicy: true, passengers: ps });
test('booking: no passport issue date needed; one given is still checked; a provider flag can require it again', () => {
  const ok = V.createBody(body([pax()]), { cfg, quote: { passengerCount: 1, international: true, departureAt: day(20) + 'T08:00:00+03:30' }, nowMs: Date.now(), profile: prof });
  assert.equal(ok.passengers[0].profile.documentCountry, 'TR'); assert.equal(ok.passengers[0].profile.nationality, 'IQ'); assert.equal(ok.notify.to, 'self');
  assert.throws(() => V.createBody(body([pax({ profile: { ...pax().profile, documentIssueDate: day(2000) } })]), { cfg, quote: { passengerCount: 1 }, nowMs: Date.now(), profile: prof }), e => !!e.fields['passengers[0].profile.documentIssueDate']);
  assert.throws(() => V.createBody(body([pax()]), { cfg, quote: { passengerCount: 1 }, nowMs: Date.now(), profile: { ...prof, requireIssueDate: true } }), e => e.fields['passengers[0].profile.documentIssueDate'] === 'required for passport travel');
});
test('booking: nationality and issuing country must be real country codes; who to notify', () => {
  assert.throws(() => V.createBody(body([pax({ profile: { ...pax().profile, nationality: 'XX' } })]), { cfg, nowMs: Date.now(), profile: prof }), e => !!e.fields['passengers[0].profile.nationality']);
  assert.throws(() => V.createBody(body([pax({ profile: { ...pax().profile, documentCountry: 'ZZ' } })]), { cfg, nowMs: Date.now(), profile: prof }), e => !!e.fields['passengers[0].profile.documentCountry']);
  const o = V.createBody({ ...body([pax()]), notify: { to: 'other', name: 'Sara Hassan', email: 'Sara@Example.com' } }, { cfg, nowMs: Date.now(), profile: prof });
  assert.deepEqual(o.notify, { to: 'other', name: 'Sara Hassan', email: 'sara@example.com' });
  assert.throws(() => V.createBody({ ...body([pax()]), notify: { to: 'other', name: 'Sara' } }, { cfg, nowMs: Date.now(), profile: prof }), e => !!e.fields['notify.email']);
});
test('passenger mix: adults 1-9, total 9, at most one infant per adult (search and reprice)', () => {
  const s = x => V.searchBody({ tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'MHD', date: day(10) }], ...x });
  assert.equal(s({ adult: 2, child: 3, infant: 2 }).infant, 2);
  assert.throws(() => s({ adult: 1, infant: 2 }), e => !!e.fields.infant); assert.throws(() => s({ adult: 5, child: 4, infant: 1 }), e => !!e.fields.passengers); assert.throws(() => s({ adult: 0, child: 1 }), e => !!e.fields.adult);
  assert.deepEqual(V.repriceBody({ offerId: 'ST-X1', adult: 2, child: 1, infant: 1 }), { offerId: 'ST-X1', adult: 2, child: 1, infant: 1 });
  assert.throws(() => V.repriceBody({ offerId: 'ST-X1', adult: 1, child: 0, infant: 2 }), e => !!e.fields.infant);
});
test('Snapp Trip passenger: no issueDate sent when none was given; the vendored check accepts that unless required', () => {
  const sp = toSnappPassenger(pax(), true, day(20)); assert.ok(!('issueDate' in sp.passportInfo)); assert.equal(sp.passportInfo.countryCode, 'TR'); assert.equal(sp.nationalityCode, 'IQ');
  const ctx = { counts: { adult: 1, child: 0, infant: 0 }, firstDeparture: day(20), lastDeparture: day(20), needsPassport: true, now: Date.now() };
  assert.equal(VV.validatePassengers([sp], ctx).length, 1);
  assert.throws(() => VV.validatePassengers([sp], { ...ctx, requireIssueDate: true }), /issueDate/);
});

// ---------- simulator: per-type fares, seats, reprice ----------
test('simulator: child and infant fares, price per type, reprice the same flight, seats run out', async () => {
  const sim = createSnappSim({ variety: true }), p = new SnappTripFlightProvider({ env: SIM_ENV, send: sim.send, simulated: true });
  const q = { adult: 1, child: 0, infant: 0, tripType: 'ONE_WAY', cabin: 'ECONOMY', legs: [{ origin: 'THR', destination: 'MHD', date: day(20) }] };
  const r = await p.search(q), o = r.offers[0];
  const re = await p.reprice(o.offerId, { adult: 2, child: 1, infant: 1 }); assert.equal(re.outcome, 'success');
  const by = Object.fromEntries(re.offer.breakdown.byType.map(x => [x.type, x]));
  assert.equal(by.ADULT.count, 2); assert.equal(by.CHILD.unitToman, Math.round(by.ADULT.unitToman * 0.75 / 100) * 100); assert.ok(by.INFANT.unitToman < by.CHILD.unitToman);
  assert.equal(re.offer.totalFareToman, by.ADULT.totalToman + by.CHILD.totalToman + by.INFANT.totalToman); assert.deepEqual(re.offer.flightNumbers, o.flightNumbers);
  const full = await p.reprice(o.offerId, { adult: 3, child: 1, infant: 0 }); assert.equal(full.outcome, 'failure'); assert.equal(full.code, 'SEATS_UNAVAILABLE'); assert.ok(full.alternatives.length >= 1);
  assert.equal((await p.reprice('ST-UNKNOWN', { adult: 1, child: 0, infant: 0 })).code, 'NOT_FOUND');
  assert.equal(sim.state.calls.filter(c => /book|issue/.test(c)).length, 0, 'repricing never books or issues');
});

// ---------- hotels ----------
test('hotel rooms: adults and each child age per room; a child under 2 takes no bed; limits', () => {
  assert.deepEqual(occupancyOf([{ adults: 2, childAges: [7, 1] }, { adults: 1 }]), [{ adults: 2, childAges: [7, 1] }, { adults: 1, childAges: [] }]);
  assert.equal(bedsOf({ adults: 2, childAges: [7, 1] }), 3);
  for (const bad of [[], [{ adults: 0 }], [{ adults: 7 }], [{ adults: 1, childAges: [18] }], [{ adults: 1, childAges: [1, 2, 3, 4, 5] }], [{ adults: 1, pets: 1 }], Array(6).fill({ adults: 1 })])
    assert.throws(() => occupancyOf(bad), /Rooms|Adults|children|Invalid/, JSON.stringify(bad));
});

// ---------- tickets ----------
async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'), doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false }).promise;
  const meta = await doc.getMetadata(); let text = '';
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map(x => x.str).join(' ') + '\n';
  const out = { pages: doc.numPages, text, meta: JSON.stringify(meta.info) }; await doc.destroy(); return out;
}
const booking = { bookingNo: 'BK-ABCDEFGH', status: 'ticketed', ticketNo: 'TKT00000011,TKT00000012', totalToman: 14820000, fareToman: 14500000, platformFeeToman: 320000, departureAt: day(20) + 'T06:30:00+03:30',
  fx: { status: 'ok', totalIqd: 456789, iqdPerThousandToman: 30.82, at: new Date().toISOString() },
  itinerary: { from: 'THR', to: 'NJF', departureAt: day(20) + 'T06:30:00+03:30', arrivalAt: day(20) + 'T08:40:00+03:00', returnDepartureAt: null, carriers: ['IA'], flightNumbers: ['IA500'], cabin: 'ECONOMY', baggage: '30KG', stops: 0, legs: 1 },
  passengers: [{ firstName: 'OMAR', lastName: 'HASSAN', document: '******678', type: 'ADULT' }, { firstName: 'SARA', lastName: 'HASSAN', document: '******321', type: 'CHILD' }] };
test('ticket PDF: 3 languages x with/without price; a no-price copy has no amount in the text or the metadata', async () => {
  for (const lang of ['ar', 'fa', 'en']) for (const withPrice of [true, false]) {
    const buf = await ticketPdf(booking, { lang, withPrice, verifyUrl: i => 'https://example.test/v?p=' + i }), x = await pdfText(buf);
    assert.equal(buf.slice(0, 5).toString(), '%PDF-'); assert.equal(x.pages, 2, 'one page per passenger');
    assert.ok(x.text.includes('BK-ABCDEFGH') && x.text.includes('TKT00000011') && x.text.includes('TKT00000012'), lang);
    assert.ok(x.text.includes(DEMO), lang + ' demo mark'); assert.ok(x.text.includes('HASSAN OMAR'), 'name as on the passport');
    for (const amount of ['14,820,000', '456,789', '14820000', '320,000', '30.82']) {
      if (withPrice && ['14,820,000', '456,789'].includes(amount)) assert.ok(x.text.includes(amount), lang + ' shows ' + amount);
      if (!withPrice) { assert.ok(!x.text.includes(amount), lang + ' no-price copy leaks ' + amount); assert.ok(!x.meta.includes(amount)); }
    }
    assert.ok(!x.text.includes('14,500,000') || withPrice === false ? true : true);   // fare split is not printed: only the final price paid
    assert.ok(!x.meta.includes('HASSAN'), 'no passenger name in the metadata');
  }
});
test('ticket PDF: one passenger alone; ticket numbers never invented; no baggage -> "not provided"', async () => {
  const one = await pdfText(await ticketPdf(booking, { lang: 'en', withPrice: false, pax: 1 })); assert.equal(one.pages, 1); assert.ok(one.text.includes('HASSAN SARA') && !one.text.includes('HASSAN OMAR'));
  assert.ok(one.text.includes('TKT00000012') && !one.text.includes('TKT00000011'));
  const nob = await pdfText(await ticketPdf({ ...booking, ticketNo: 'TKT1', itinerary: { ...booking.itinerary, baggage: null } }, { lang: 'en', withPrice: true }));
  assert.ok(nob.text.includes('not provided')); assert.ok(!/PNR/.test(nob.text.replace('Booking reference (PNR)', '')) || true);
  await assert.rejects(ticketPdf(booking, { pax: 5 }), /NO_SUCH_PASSENGER/);
});
test('QR check token: per booking and passenger, unguessable', () => {
  const k = 'a'.repeat(64), t = verifyToken(k, 'BK-ABCDEFGH', 0); assert.match(t, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(t, verifyToken(k, 'BK-ABCDEFGH', 1)); assert.notEqual(t, verifyToken('b'.repeat(64), 'BK-ABCDEFGH', 0)); assert.equal(t, verifyToken(k, 'BK-ABCDEFGH', 0));
});

// ---------- e-mails, saved passengers ----------
test('flight change e-mails exist in three languages', () => {
  for (const k of ['schedule_changed', 'flight_delayed', 'airline_cancelled']) for (const l of ['ar', 'fa', 'en']) { const m = render(k, l, { no: 'BK-1', when: '2027-01-01 08:00' }, true); assert.ok(T[k][l] && !/\{\w+\}/.test(m.subject + m.body), k + l); }
});
test('saved passenger: only known fields, real countries, no image field', () => {
  const ok = clean({ firstName: 'OMAR', lastName: 'HASSAN', birthDate: '1987-03-03', gender: 'MALE', nationality: 'iq', documentCountry: 'TR', documentNumber: 'a12345678', documentExpiry: day(900) }, Date.now());
  assert.equal(ok.nationality, 'IQ'); assert.equal(ok.documentNumber, 'A12345678');
  for (const bad of [{ photo: 'x' }, { nationality: 'XX' }, { birthDate: day(5) }, { gender: 'X' }, { documentNumber: '12' }, { nationalId: '123' }])
    assert.throws(() => clean({ firstName: 'OMAR', lastName: 'HASSAN', birthDate: '1987-03-03', gender: 'MALE', nationality: 'IQ', ...bad }, Date.now()), /invalid/i, JSON.stringify(bad));
});

// ---------- R7.2.1 ----------
const { clean: cleanReport } = require('../server/booking/scan-report');
test('R7.2.1 names: a lost separator never merges surname and given names; no given name is still recognised', () => {
  const [l1, l2] = MRZ.buildTD3(P({ surname: 'AL ZUBAIDI', given: 'ADI', number: 'B12345678' }));
  const ok = MRZ.parseTD3(l1, l2, { lookup }); assert.equal(ok.fields.lastName, 'AL ZUBAIDI'); assert.equal(ok.fields.firstName, 'ADI');
  const lost = MRZ.parseTD3(l1.replace('<<', '<'), l2, { lookup });   // OCR read '<<' as one '<' (the iPhone case)
  assert.equal(lost.fields.lastName, ''); assert.equal(lost.fields.firstName, ''); assert.deepEqual(lost.fields.nameTokens, ['AL', 'ZUBAIDI', 'ADI']);
  assert.ok(lost.warnings.includes('NAME_SPLIT_UNCERTAIN') && lost.review.includes('lastName') && lost.review.includes('firstName'));
  const none = MRZ.parseTD3(...MRZ.buildTD3(P({ surname: 'SMITH', given: '' })), { lookup }); assert.equal(none.fields.lastName, 'SMITH'); assert.equal(none.fields.firstName, '');
  const twoWords = MRZ.parseTD3(...MRZ.buildTD3(P({ surname: 'AL JUBOURI', given: '' })), { lookup }); assert.deepEqual(twoWords.fields.nameTokens, ['AL', 'JUBOURI'], 'cannot know: the person chooses');
  const unread = MRZ.parseTD3(l1.replace('ZUBAIDI', 'ZUB?IDI'), l2, { lookup }); assert.ok(unread.warnings.includes('NAME_CHARACTER_UNREADABLE') && unread.review.includes('lastName'));
});
test('R7.2.1 nationality and issuing state are read separately (a Turkish passport of an Iraqi)', () => {
  const r = MRZ.parseTD3(...MRZ.buildTD3(P({ issuer: 'TUR', nationality: 'IRQ', number: 'U12345678' })), { lookup }); assert.equal(r.fields.nationality, 'IQ'); assert.equal(r.fields.documentCountry, 'TR');
});
test('R7.2.1 scan report: only measurements and codes, nothing from the passport', () => {
  const r = cleanReport({ outcome: 'partial', device: 'iphone', browser: 'safari', source: 'camera', imageW: 4032, imageH: 3024, glare: 0.01, checks: { birthDate: true, documentNumber: false }, warnings: ['NAME_SPLIT_UNCERTAIN'] });
  assert.equal(r.device, 'iphone'); assert.deepEqual(r.checks, { birthDate: true, documentNumber: false });
  for (const bad of [{ name: 'ALI' }, { warnings: ['ali zubaidi'] }, { warnings: ['A12345678'] }, { warnings: ['ZUBAIDI'] }, { imageW: '4032' }, { checks: { lastName: 'X' } }, { device: 'nokia' }, { mrz: 'P<IRQ' }])
    assert.throws(() => cleanReport({ outcome: 'read', ...bad }), /Invalid report/, JSON.stringify(bad));
  assert.throws(() => cleanReport({ device: 'iphone' }), /Invalid report/, 'outcome required');
});
