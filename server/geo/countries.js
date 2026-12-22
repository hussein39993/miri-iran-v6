'use strict';
// R7.2 single source of country data on the server: the SAME file the browser uses (r532-preview/public/data/countries.json,
// built by tools/build-countries.js from ISO 3166-1 via i18n-iso-countries + ICAO Doc 9303 special codes).
const path = require('path');
const DATA = require(path.join(__dirname, '..', '..', 'r532-preview', 'public', 'data', 'countries.json'));
const BY2 = new Map(DATA.countries.map(c => [c.a2, c])), BY3 = new Map(DATA.countries.map(c => [c.a3, c])), BYICAO = new Map(DATA.countries.map(c => [c.icao, c]));
const isCountry = a2 => typeof a2 === 'string' && BY2.has(a2.toUpperCase());
const country = a2 => BY2.get(String(a2 || '').toUpperCase()) || null;
// ICAO MRZ code (nationality / issuing state) -> ISO alpha-2. Returns { a2, special } ; a2 null for codes that are not a country
// (stateless XXA, refugees XXB/XXC, unspecified XXX, UN, EU, Interpol, Order of Malta...): those must be chosen by a person.
function fromIcao(code) {
  const k = String(code || '').toUpperCase().replace(/<+$/, '');
  if (Object.prototype.hasOwnProperty.call(DATA.icaoSpecial, k)) return { a2: DATA.icaoSpecial[k], special: true };
  const c = BYICAO.get(k) || BY3.get(k); return c ? { a2: c.a2, special: false } : { a2: null, special: false, unknown: true };
}
// What Snapp Trip (Swagger: nationalityCode / passportInfo.countryCode) expects: ISO 3166-1 alpha-2, upper case.
const toSupplierCode = a2 => { const c = country(a2); if (!c) throw new Error('unknown country ' + a2); return c.a2; };
module.exports = { DATA, isCountry, country, fromIcao, toSupplierCode, count: DATA.countries.length };
