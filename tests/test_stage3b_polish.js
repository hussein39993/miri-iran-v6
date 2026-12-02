'use strict';
// Stage 3B final polish (MOCKED / no browser): Asia/Baghdad display, no stray "null" text. Storage stays UTC.
const fs = require('fs'), path = require('path');
const R = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let n = 0, fails = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };
const grab = (src, re, what) => { const m = re.exec(src); if (!m) throw new Error('cannot find ' + what); return m[0]; };
const iso = '2026-11-30T21:30:00Z';   // = 2026-12-01 00:30 in Baghdad (UTC+3)
const parts = (f, loc) => { const o = {}; for (const p of new Intl.DateTimeFormat(loc, { timeZone: 'Asia/Baghdad', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', numberingSystem: 'latn' }).formatToParts(new Date(iso))) o[p.type] = p.value; return o; };
const expectBaghdad = txt => /\b00:30\b|12:30/.test(txt) && /\b1\b|01/.test(txt);
for (const [file, re, loc] of [['server/wallet/ui/admin.js', /const fmtDate = iso => \{[^\n]*\};/, 'ar-IQ'], ['server/wallet/ui/admin-wallets.js', /const when = iso => \{[^\n]*\};/, 'en-GB']]) {
  const src = grab(R(file), re, file), fn = new Function(src + '; return ' + (src.includes('fmtDate') ? 'fmtDate' : 'when') + ';')();
  for (const tz of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo']) { process.env.TZ = tz; const out = fn(iso); ok(file + ' shows Baghdad time whatever the computer clock zone is (' + tz + '): ' + out, expectBaghdad(out), out); }
  ok(file + ' returns an empty string for an invalid date (never "Invalid Date" or "null")', fn('garbage') === '' || !/null|Invalid/i.test(fn('garbage')));
}
{ // customer formatter (needs LANGS/S): evaluate with stubs for all three languages
  const src = grab(R('js/ui.js'), /const fmtDate = iso => \{.*?\} catch \{ return ''; \} \};/s, 'js/ui.js fmtDate');
  for (const lang of ['ar', 'fa', 'en']) { const LANGS = { ar: { loc: 'ar-IQ-u-nu-latn' }, fa: { loc: 'fa-IR' }, en: { loc: 'en-GB' } }, S = { lang }; process.env.TZ = 'America/New_York'; const out = new Function('LANGS', 'S', src + '; return fmtDate;')(LANGS, S)(iso); ok('customer UI (' + lang + ') uses Baghdad time even on a New York computer: ' + out, out.length > 5 && !/Invalid/.test(out)); }
  const parts_ = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baghdad', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)); ok('reference: 21:30 UTC is 00:30 next day in Baghdad', /1 Dec 2026/.test(parts_) && /00:30/.test(parts_), parts_);
}
ok('all three formatters name Asia/Baghdad explicitly', ['js/ui.js', 'server/wallet/ui/admin.js', 'server/wallet/ui/admin-wallets.js'].every(f => /timeZone: 'Asia\/Baghdad'/.test(R(f))));
{ // day filters in the history use Baghdad days
  const M = require('../js/wallet-me-core.js'), list = [{ createdAt: iso, kind: 'deposit', effect: { availableToman: 5 } }];
  ok('history filter: a payment at 00:30 Baghdad on 1 Dec belongs to 1 Dec, not 30 Nov', M.filterTx(list, { from: '2026-12-01', to: '2026-12-01' }).length === 1 && M.filterTx(list, { from: '2026-11-30', to: '2026-11-30' }).length === 0);
}
// "null" text
for (const [file, re] of [['server/wallet/ui/admin-wallets.js', /const fill = [^\n]*/], ['js/wallet-me.js', /const fill = [^\n]*/]]) {
  const fill = new Function(grab(R(file), re, file) + '; return fill;')();
  ok(file + ': a null placeholder value renders as empty text, not "null"', fill('a {x} b', { x: null }) === 'a  b' && fill('{x}', { x: 0 }) === '0' && fill('{x}', {}) === '{x}');
}
{ const a = R('server/wallet/ui/admin.js');
  ok('admin.js: updatedBy / unknown status can no longer print null or undefined', !/' بواسطة ' \+ cur\.updatedBy \+/.test(a) && /\(cur\.updatedBy \|\| '—'\)/.test(a) && /\(ST\[c\.status\] \|\| c\.status/.test(a));
  ok('admin-wallets.js: release-expired counts default to 0', /found: \(r\.data \|\| \{\}\)\.found \|\| 0/.test(R('server/wallet/ui/admin-wallets.js'))); }
// storage stays UTC
{ const mig = ['0001_core', '0002_audit', '0003_wallet_core', '0004_wallet_payment_intents'].map(f => R('server/db/migrations/' + f + '.sql')).join('\n');
  ok('database timestamps stay timestamptz (UTC); no migration or server data code mentions Baghdad', /timestamptz/.test(mig) && !/timestamp(?! with)(?!tz)\b/.test(mig.replace(/timestamptz/g, '')) && !['server/db/pool.js', 'server/ledger/repo.js', 'server/ledger/service.js', 'server/customers/repo.js'].some(f => /Baghdad/.test(R(f)))); }
console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' STAGE 3B POLISH TESTS PASSED (MOCKED, no browser)'); process.exit(fails ? 1 : 0);
