'use strict';
// R7.2: builds THE single countries dataset used by the server (validation, Snapp Trip codes) and the browser (pickers, MRZ).
// Sources (MIT): i18n-iso-countries 7.14.0 (ISO 3166-1 alpha-2/alpha-3/numeric + Arabic/Persian/English names), flag-icons 7.9.0 (SVG flags,
// served locally from /flags/). ICAO Doc 9303 Part 3 codes that are NOT the ISO alpha-3 of a country are listed in ICAO_SPECIAL.
// Run: node tools/build-countries.js <path-to-node_modules>   -> r532-preview/public/data/countries.json + r532-preview/public/flags/*.svg
const fs = require('fs'), path = require('path');
const NM = path.resolve(process.argv[2] || 'node_modules'), OUT = path.resolve(__dirname, '..', 'r532-preview', 'public');
const c = require(path.join(NM, 'i18n-iso-countries'));
for (const l of ['ar', 'fa', 'en']) c.registerLocale(require(path.join(NM, 'i18n-iso-countries', 'langs', l + '.json')));
// short everyday English names where the ISO short name is long or formal (the ISO name stays searchable as an alias)
const EN = { IR: 'Iran', SY: 'Syria', RU: 'Russia', KR: 'South Korea', KP: 'North Korea', VN: 'Vietnam', LA: 'Laos', MD: 'Moldova', BO: 'Bolivia', VE: 'Venezuela', TZ: 'Tanzania',
  GB: 'United Kingdom', US: 'United States', PS: 'Palestine', FM: 'Micronesia', CD: 'DR Congo', CG: 'Congo', TW: 'Taiwan', BN: 'Brunei', CV: 'Cabo Verde', SZ: 'Eswatini',
  MK: 'North Macedonia', VA: 'Vatican City', XK: 'Kosovo', BQ: 'Caribbean Netherlands', VI: 'U.S. Virgin Islands', VG: 'British Virgin Islands', UM: 'U.S. Outlying Islands' };
const AR = { XK: 'كوسوفو' }, FA = { XK: 'کوزوو' };
const POPULAR = ['IQ', 'IR', 'TR', 'SA', 'AE', 'KW', 'SY', 'LB', 'JO', 'AF', 'PK', 'AZ', 'BH', 'QA', 'OM'];
// ICAO 9303 codes in the MRZ that differ from ISO alpha-3 (null = not a country: the issuer/nationality must be chosen by hand)
const ICAO_SPECIAL = { D: 'DE', GBD: 'GB', GBN: 'GB', GBO: 'GB', GBP: 'GB', GBS: 'GB', RKS: 'XK', UNK: 'XK',
  UNO: null, UNA: null, XXA: null, XXB: null, XXC: null, XXX: null, XOM: null, XPO: null, EUE: null, XCC: null, XBA: null, XIM: null, XCE: null, XEC: null, XDC: null };
const flags = path.join(NM, 'flag-icons', 'flags', '4x3');
fs.mkdirSync(path.join(OUT, 'flags'), { recursive: true });
const list = Object.keys(c.getAlpha2Codes()).sort().map(a2 => {
  const a3 = a2 === 'XK' ? 'XKX' : c.alpha2ToAlpha3(a2);
  const en = EN[a2] || c.getName(a2, 'en'), iso = c.getNames('en', { select: 'all' })[a2] || [];
  const all = l => [].concat(c.getNames(l, { select: 'all' })[a2] || []);
  const src = path.join(flags, a2.toLowerCase() + '.svg'); if (!fs.existsSync(src)) throw new Error('missing flag ' + a2);
  fs.copyFileSync(src, path.join(OUT, 'flags', a2.toLowerCase() + '.svg'));
  return { a2, a3, icao: a2 === 'DE' ? 'D' : a2 === 'XK' ? 'RKS' : a3, iso: a2 !== 'XK', n: { ar: AR[a2] || c.getName(a2, 'ar'), fa: FA[a2] || c.getName(a2, 'fa'), en },
    aka: Array.from(new Set([...iso, ...all('ar'), ...all('fa')].filter(x => x && ![en, c.getName(a2, 'ar'), c.getName(a2, 'fa')].includes(x)))) };
});
for (const x of list) if (!x.n.ar || !x.n.fa || !x.n.en || !/^[A-Z]{3}$/.test(x.a3)) throw new Error('incomplete ' + x.a2);
const data = { version: 'R7.2-' + require(path.join(NM, 'i18n-iso-countries', 'package.json')).version, sources: ['i18n-iso-countries (MIT)', 'flag-icons (MIT)', 'ICAO Doc 9303 Part 3'],
  popular: POPULAR, icaoSpecial: ICAO_SPECIAL, countries: list };
fs.writeFileSync(path.join(OUT, 'data', 'countries.json'), JSON.stringify(data));
fs.copyFileSync(path.join(NM, 'flag-icons', 'LICENSE'), path.join(OUT, 'flags', 'LICENSE.txt'));
console.log('countries', list.length, 'iso', list.filter(x => x.iso).length, 'bytes', fs.statSync(path.join(OUT, 'data', 'countries.json')).size);
