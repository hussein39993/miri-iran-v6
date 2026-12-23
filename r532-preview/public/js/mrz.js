'use strict';
// R7.2 MRZ reader for passports (ICAO Doc 9303 Part 4, TD3: two lines of 44 characters). Pure functions, no I/O: runs in the browser
// (window.MiriMRZ) and in Node tests (module.exports). It never stores anything.
//  - check digits (weights 7-3-1, '<' = 0, A-Z = 10..35) for document number, birth date, expiry, personal number and the composite
//  - OCR repair: in digit-only positions letters that look like digits are mapped (O->0, I->1, B->8 ...); in letter-only positions the
//    reverse; in the alphanumeric document number every ambiguous combination is tried and kept ONLY when the check digit confirms it
//  - names: SURNAME<<GIVEN<NAMES, '<' between parts = space; a name that fills the whole field is flagged as possibly truncated
//  - a passing check digit proves a CONSISTENT reading, not that the passport is genuine or belongs to the traveller
(function (root, factory) { const api = factory(); if (typeof module === 'object' && module.exports) module.exports = api; else root.MiriMRZ = api; })(typeof self !== 'undefined' ? self : this, function () {
  const VAL = ch => ch === '<' ? 0 : /[0-9]/.test(ch) ? ch.charCodeAt(0) - 48 : /[A-Z]/.test(ch) ? ch.charCodeAt(0) - 55 : -1;
  function checkDigit(s) { let sum = 0; for (let i = 0; i < s.length; i++) { const v = VAL(s[i]); if (v < 0) return -1; sum += v * [7, 3, 1][i % 3]; } return sum % 10; }
  const TO_DIGIT = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', Z: '2', S: '5', G: '6', B: '8', A: '4' };
  const TO_ALPHA = { 0: 'O', 1: 'I', 2: 'Z', 4: 'A', 5: 'S', 6: 'G', 8: 'B' };
  const digits = s => s.replace(/[A-Z]/g, c => TO_DIGIT[c] || c);
  const letters = s => s.replace(/[0-9]/g, c => TO_ALPHA[c] || c);
  // OCR text -> candidate MRZ lines (upper case, only A-Z 0-9 <, common glyph confusions for '<' repaired)
  function clean(line) {
    return String(line).toUpperCase().replace(/[«‹]/g, '<<').replace(/[\s]/g, '').replace(/[|]/g, 'I').replace(/[^A-Z0-9<?]/g, '<');
  }
  // find the two TD3 lines in free OCR text: line 2 has digits at fixed places; line 1 starts with P
  function findTD3(text, raw) {
    const lines = String(text || '').split(/\r?\n/).map(clean).filter(l => l.length >= 30);
    let best = null;
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
      const a = fit(lines[i]), b = fit(lines[j]), s = score(a, b); if (!best || s > best.s) best = { a, b, s, ra: lines[i], rb: lines[j] };
    }
    if (!best && lines.length === 1 && lines[0].length >= 80) { const l = lines[0]; best = { a: fit(l.slice(0, 44)), b: fit(l.slice(44)), s: 0 }; }
    return best && best.s > 2 ? (raw ? [best.ra || best.a, best.rb || best.b] : [best.a, best.b]) : null;
  }
  // filler '<' is often read as K, L, C, E or I when ink is thin or there is glare: a run of such letters that ends the line is filler
  // The run must start right after a real '<' so that the last letters of a name (ALI, ELI ...) are never taken for filler.
  function fill(l) { return l.replace(/<([<KLCEI(]{2,})$/, (m, run) => '<' + '<'.repeat(run.length)).replace(/<[KLCI]<<</g, '<<<<<').replace(/<[KLCI]<</g, '<<<<'); }
  function fit(l) { l = fill(l); return l.length >= 44 ? l.slice(0, 44) : l + '<'.repeat(44 - l.length); }
  function score(a, b) { let s = 0; if (/^P[A-Z<]/.test(a)) s += 3; if (a.includes('<<')) s += 1; if (/^[0-9]{6}$/.test(digits(b.slice(13, 19)))) s += 1; if (/^[0-9]{6}$/.test(digits(b.slice(21, 27)))) s += 1;
    if (/[MF<X]/.test(b[20])) s += 1; return s; }
  function date(yymmdd, kind, now) {
    if (!/^[0-9]{6}$/.test(yymmdd)) return null; const yy = +yymmdd.slice(0, 2), mm = +yymmdd.slice(2, 4), dd = +yymmdd.slice(4, 6);
    const cy = now.getUTCFullYear() % 100; let y = kind === 'birth' ? (yy > cy ? 1900 + yy : 2000 + yy) : (yy >= 70 ? 1900 + yy : 2000 + yy);
    const t = Date.UTC(y, mm - 1, dd), d = new Date(t); if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mm - 1 || d.getUTCDate() !== dd) return null;
    if (kind === 'birth' && t > now.getTime()) { y -= 100; }
    return y + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
  }
  // try ambiguous characters of an alphanumeric field until its check digit agrees (at most 2^8 combinations)
  const PAIRS = { O: '0', 0: 'O', I: '1', 1: 'I', B: '8', 8: 'B', S: '5', 5: 'S', Z: '2', 2: 'Z', G: '6', 6: 'G', D: '0', Q: '0' };
  function repairAlnum(field, cd) {
    if (checkDigit(field) === cd) return { value: field, ok: true, repaired: false };
    const pos = []; for (let i = 0; i < field.length; i++) if (PAIRS[field[i]] !== undefined) pos.push(i);
    const p = pos.slice(0, 8), hits = [];
    for (let m = 1; m < (1 << p.length); m++) { const a = field.split(''); p.forEach((ix, k) => { if (m & (1 << k)) a[ix] = PAIRS[a[ix]]; }); const v = a.join(''); if (checkDigit(v) === cd) hits.push(v); }
    return hits.length === 1 ? { value: hits[0], ok: true, repaired: true } : { value: field, ok: false, repaired: false, ambiguous: hits.length > 1, hits };
  }
  // SURNAME<<GIVEN<NAMES. The separator is found on the RAW field: "SMITH<<<<<<" (no given name) still has it, right before the fillers.
  function names(field) {
    const f = field.replace(/<+$/, ''), sep = field.indexOf('<<'), parts = f.split('<<'), surname = (parts[0] || '').replace(/</g, ' ').trim(), given = parts.slice(1).join(' ').replace(/</g, ' ').replace(/\s+/g, ' ').trim();
    // the only '<<' is where the fillers start: either a passport without given names, or OCR lost the real separator. With one word
    // that is surely a surname alone; with several words we cannot know where the surname ends, so the person decides.
    const onlyFiller = sep >= 0 && sep >= f.length, tokens = f.split(/<+/).filter(Boolean);
    return { surname, givenNames: given, possiblyTruncated: !field.endsWith('<') && field.length === 39, spaceOnly: (sep < 0 && f.length > 0) || (onlyFiller && tokens.length > 1), tokens };
  }
  // parse two TD3 lines. lookup(code) -> { a2, special } (country table); now = reference date
  function parseTD3(l1, l2, opts) {
    const o = opts || {}, now = o.now || new Date(), lookup = o.lookup || (() => ({ a2: null })), warn = [], review = new Set();
    l1 = fit(clean(l1)); l2 = fit(clean(l2));
    if (l1[0] !== 'P') warn.push('NOT_A_PASSPORT_MRZ');
    const issuerCode = letters(l1.slice(2, 5)).replace(/<+$/, ''), nm = names(letters(l1.slice(5, 44)));
    let doc = repairAlnum(l2.slice(0, 9), +digits(l2[9]));
    if (doc.ambiguous) {
      // several repairs fit the check digit (the composite digit cannot separate them: the number has the same weights in both).
      // most passport numbers are a short letter prefix followed by digits only: a letter after a digit costs more than a change;
      // then the fewest changes, then the fewest letters after the first character. A guessed number is ALWAYS sent for human review
      const raw = l2.slice(0, 9), shape = h => (h.replace(/<+$/, '').match(/[0-9][A-Z]/g) || []).length;
      const cost = h => shape(h) * 25 + [...h].filter((c, i) => c !== raw[i]).length * 10 + [...h.slice(1)].filter(c => /[A-Z]/.test(c)).length;
      const r = doc.hits.slice().sort((x, y) => cost(x) - cost(y)); if (cost(r[0]) < cost(r[1])) doc = { value: r[0], ok: true, repaired: true, guessed: true };
    }
    const natCode = letters(l2.slice(10, 13)).replace(/<+$/, '');
    const bRaw = digits(l2.slice(13, 19)), bCd = +digits(l2[19]), sex = ({ M: 'MALE', F: 'FEMALE' })[letters(l2[20])] || null;
    const eRaw = digits(l2.slice(21, 27)), eCd = +digits(l2[27]), opt = l2.slice(28, 42), optCd = digits(l2[42]), compCd = +digits(l2[43]);
    const checks = { documentNumber: doc.ok, birthDate: checkDigit(bRaw) === bCd, expiryDate: checkDigit(eRaw) === eCd,
      personalNumber: optCd === '<' ? opt.replace(/</g, '') === '' : checkDigit(opt) === +optCd };
    const fixedL2 = doc.value + l2[9] + l2.slice(10, 13) + bRaw + l2[19] + l2[20] + eRaw + l2[27] + opt + l2[42];
    checks.composite = checkDigit(fixedL2.slice(0, 10) + fixedL2.slice(13, 20) + fixedL2.slice(21, 43)) === compCd;
    const birthDate = checks.birthDate ? date(bRaw, 'birth', now) : null, expiryDate = checks.expiryDate ? date(eRaw, 'expiry', now) : null;
    // a code that is not in the table but is ONE confusable letter away from exactly one known code (TRQ->IRQ) is proposed and flagged
    const CONF = { T: 'I', I: 'T', L: 'I', Q: 'O', O: 'Q', D: 'O', V: 'U', U: 'V', N: 'M', M: 'N', H: 'N', E: 'F', F: 'E', R: 'B', B: 'R', K: 'X', X: 'K' };
    const near = code => { const L = lookup(code); if (L && (L.a2 || L.special)) return L; const hits = new Map();
      for (let i = 0; i < code.length; i++) { const r = CONF[code[i]]; if (!r) continue; const c2 = code.slice(0, i) + r + code.slice(i + 1), x = lookup(c2); if (x && x.a2) hits.set(c2, x); }
      if (hits.size === 1) { const [c2, x] = hits.entries().next().value; warn.push('COUNTRY_CODE_REPAIRED'); return { ...x, repairedFrom: code, code: c2 }; } return L; };
    const nat = near(natCode), iss = near(issuerCode);
    if (nat && nat.repairedFrom) review.add('nationality'); if (iss && iss.repairedFrom) review.add('documentCountry');
    if (!checks.documentNumber || doc.repaired) review.add('documentNumber'); if (!birthDate) review.add('birthDate'); if (!expiryDate) review.add('documentExpiry');
    if (!sex) { review.add('gender'); warn.push('SEX_NOT_SPECIFIED'); }
    if (!nat || !nat.a2) { review.add('nationality'); warn.push(nat && nat.special ? 'NATIONALITY_SPECIAL_CODE' : 'NATIONALITY_UNKNOWN'); }
    if (!iss || !iss.a2) { review.add('documentCountry'); warn.push(iss && iss.special ? 'ISSUER_SPECIAL_CODE' : 'ISSUER_UNKNOWN'); }
    // R7.2.1 no separator found (OCR lost it): never put every name in one field. Both stay empty for the person, who gets the words
    // of the name to choose where the surname ends (fields.nameTokens).
    let split = null; if (nm.spaceOnly && nm.tokens.length > 1) { split = nm.tokens; nm.surname = ''; nm.givenNames = ''; review.add('lastName'); review.add('firstName'); warn.push('NAME_SPLIT_UNCERTAIN'); }
    if (!split && !nm.surname) review.add('lastName'); if (!split && !nm.givenNames) { review.add('firstName'); warn.push('NO_GIVEN_NAMES'); }
    if (/\?/.test(l1.slice(5, 44))) { review.add('lastName'); review.add('firstName'); warn.push('NAME_CHARACTER_UNREADABLE'); }
    // filler read as letters (LLL, KKK ...) or a "word" longer than any real name: the name cannot be trusted
    if (/([KLCE])\1\1/.test(l1.slice(5, 44).replace(/</g, ' ')) || (nm.surname + ' ' + nm.givenNames).split(' ').some(t => t.length > 24)) { review.add('lastName'); review.add('firstName'); warn.push('NAME_FILLER_SUSPECT'); }
    if (nm.possiblyTruncated) { review.add('firstName'); review.add('lastName'); warn.push('NAME_MAY_BE_TRUNCATED'); }
    if (/[0-9]/.test(l1.slice(5, 44))) warn.push('DIGITS_IN_NAME_REPAIRED');
    if (!checks.composite) warn.push('COMPOSITE_CHECK_FAILED');
    if (doc.repaired) warn.push('DOCUMENT_NUMBER_REPAIRED'); if (doc.ambiguous) warn.push('DOCUMENT_NUMBER_AMBIGUOUS');
    if (expiryDate && Date.parse(expiryDate) <= now.getTime()) { warn.push('PASSPORT_EXPIRED'); review.add('documentExpiry'); }
    const passed = Object.values(checks).filter(Boolean).length;
    return { ok: passed >= 4 && checks.documentNumber && checks.birthDate && checks.expiryDate, format: 'TD3', checksPassed: passed, checks,
      fields: { lastName: nm.surname, firstName: nm.givenNames, documentNumber: doc.value.replace(/<+$/, ''), nationalityCode: nat && nat.code || natCode, nationality: nat && nat.a2 || null,
        issuerCode: iss && iss.code || issuerCode, documentCountry: iss && iss.a2 || null, birthDate, documentExpiry: expiryDate, gender: sex, ...(split ? { nameTokens: split } : {}) },
      review: Array.from(review), warnings: warn };
  }
  // OCR may drop or duplicate one character: when a raw line is not 44 long, try every single deletion / insertion of '<'
  // and keep the reading with the most passing check digits (the result still goes through human review)
  function parseBest(r1, r2, opts) {
    const c1 = clean(r1), c2 = clean(r2), cands2 = [c2];
    const t2 = c2.replace(/<+$/, m => m.length > 1 ? m : m);
    const same = (a, b) => a === b || (/[O0QD]/.test(a) && /[O0QD]/.test(b)) || (/[I1L]/.test(a) && /[I1L]/.test(b));
    const bonus = new Map([[c2, 0]]);   // a duplicated glyph (OCR read one character twice) is the usual cause of a too-long line
    if (t2.length > 44) for (let i = 0; i < Math.min(t2.length, 44); i++) { const x = t2.slice(0, i) + t2.slice(i + 1); cands2.push(x); bonus.set(x, i > 0 && same(t2[i], t2[i - 1]) ? 3 : 0); }
    if (t2.length < 44 && t2.length >= 40) for (let i = 0; i <= t2.length; i++) { const x = t2.slice(0, i) + '<' + t2.slice(i); cands2.push(x); bonus.set(x, 0); }
    // line 1: an extra glyph inside 'P<' + issuer (e.g. 'P<TIRN') shifts the name; a candidate without it is kept only when its issuer
    // code is a real country code, or the same code as the nationality on line 2 (a check digit cannot confirm line 1)
    const cands1 = [c1], natRaw = letters(c2.slice(10, 13));
    if (opts && opts.lookup && !opts.lookup(letters(c1.slice(2, 5)).replace(/<+$/, ''))) for (let i = 1; i < 5; i++) {
      const y = c1.slice(0, i) + c1.slice(i + 1), code = letters(y.slice(2, 5)).replace(/<+$/, '');
      if (y[0] === 'P' && (code === natRaw || opts.lookup(code))) cands1.push(y);
    }
    let best = null;
    for (const y of cands1) for (const x of cands2) { const r = parseTD3(y, x, opts); if (y !== c1) { r.warnings.push('LINE1_ALIGNMENT_REPAIRED'); r.review = Array.from(new Set(r.review.concat(['lastName', 'firstName']))); } const sc = r.checksPassed * 10 + (r.ok ? 5 : 0) - (x === c2 ? 0 : 1) + (bonus.get(x) || 0) - (r.warnings.includes('DOCUMENT_NUMBER_REPAIRED') ? 1 : 0) + (y !== c1 && !r.warnings.includes('ISSUER_UNKNOWN') ? 6 : 0);
      if (!best || sc > best.sc) best = { r, sc, shifted: x !== c2 }; }
    if (best.shifted) { best.r.warnings.push('LINE_ALIGNMENT_REPAIRED'); best.r.review = Array.from(new Set(best.r.review.concat(['documentNumber']))); }
    return best.r;
  }
  // age (whole years) on a date, and the passenger type the airline uses at that date
  function ageOn(birth, on) { const b = new Date(birth + 'T00:00:00Z'), d = new Date(on + 'T00:00:00Z'); let a = d.getUTCFullYear() - b.getUTCFullYear(); if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) a--; return a; }
  const typeForAge = a => a < 2 ? 'INFANT' : a < 12 ? 'CHILD' : 'ADULT';
  // checks against the trip: expired / too short for international travel / passenger type at departure
  function tripChecks(f, trip) {
    const out = []; if (!trip) return out;
    if (f.documentExpiry && trip.departureDate) {
      if (f.documentExpiry <= trip.departureDate) out.push({ field: 'documentExpiry', code: 'EXPIRES_BEFORE_TRAVEL' });
      else if (trip.international) { const d = new Date(trip.departureDate + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + (trip.minMonths || 6)); if (f.documentExpiry < d.toISOString().slice(0, 10)) out.push({ field: 'documentExpiry', code: 'EXPIRES_TOO_SOON' }); }
    }
    if (f.birthDate && (trip.lastDate || trip.departureDate) && trip.expectedType) { const t = typeForAge(ageOn(f.birthDate, trip.lastDate || trip.departureDate)); if (t !== trip.expectedType) out.push({ field: 'birthDate', code: 'TYPE_MISMATCH', type: t }); }
    return out;
  }
  // printed (visual) text vs MRZ: the document number and surname should appear in the printed page too
  function visualCrossCheck(visualText, f) {
    const up = String(visualText || '').toUpperCase(), v = up.replace(/[^A-Z0-9]/g, ''), lines = up.split(/\n+/).map(l => l.replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean), res = {};
    const has = s => v.includes(String(s || '').replace(/[^A-Z0-9]/g, ''));
    if (f.documentNumber) res.documentNumber = has(f.documentNumber) ? 'match' : 'not_found';
    if (f.lastName) res.lastName = has(f.lastName) ? 'match' : 'not_found';
    if (f.firstName) res.firstName = has(f.firstName) ? 'match' : 'not_found';
    const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], dateSeen = iso => { if (!iso) return null; const [y, m, d] = iso.split('-');
      return [d + MON[+m - 1] + y, d + m + y, d + '/' + m + '/' + y, d + '.' + m + '.' + y, (+d) + MON[+m - 1] + y].some(x => v.includes(x.replace(/[^A-Z0-9]/g, ''))) ? 'match' : 'not_found'; };
    if (f.birthDate) res.birthDate = dateSeen(f.birthDate); if (f.documentExpiry) res.documentExpiry = dateSeen(f.documentExpiry);
    // the separator was not read: the printed page usually shows the surname alone on its own line
    if (f.nameTokens && f.nameTokens.length > 1) { const hits = []; for (let k = 0; k < f.nameTokens.length; k++) { const sur = f.nameTokens.slice(0, k + 1).join(' '); if (lines.includes(sur)) hits.push(k); }
      if (hits.length === 1) res.suggestedSplit = hits[0]; }
    return res;
  }
  // test helper (synthetic passports only): build a valid TD3 MRZ
  function buildTD3(p) {
    const pad = (s, n) => (s + '<'.repeat(n)).slice(0, n), nm = (p.surname.toUpperCase().replace(/[^A-Z]+/g, '<') + '<<' + p.given.toUpperCase().replace(/[^A-Z]+/g, '<'));
    const l1 = pad('P<' + pad(p.issuer, 3) + nm, 44), doc = pad(p.number, 9), b = p.birth.replace(/-/g, '').slice(2), e = p.expiry.replace(/-/g, '').slice(2), opt = pad(p.personal || '', 14);
    const optCd = (p.personal ? String(checkDigit(opt)) : '<');
    const part = doc + checkDigit(doc) + pad(p.nationality, 3) + b + checkDigit(b) + (p.sex || '<') + e + checkDigit(e) + opt + optCd;
    return [l1, part + checkDigit(part.slice(0, 10) + part.slice(13, 20) + part.slice(21, 43))];
  }
  return { checkDigit, clean, findTD3, parseTD3, parseBest, ageOn, typeForAge, tripChecks, visualCrossCheck, buildTD3, digits, letters };
});
