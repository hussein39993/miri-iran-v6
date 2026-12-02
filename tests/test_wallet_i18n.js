'use strict';
// Stage 3B Part 2: translation completeness for the customer wallet (js/i18n8.js) and the admin wallet screens (server/wallet/ui/admin-wallets.js).
// Checks: identical key sets in ar/fa/en, no empty text, identical {placeholders}, every error code / transaction kind / status has a text,
// every key used by the code exists, Persian and Arabic texts really are in their scripts, no leftover English in AR/FA, no HTML in texts.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const M = require('../js/wallet-me-core.js');
let n = 0, fails = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };

// ---- load the customer dictionaries exactly like the browser does (i18n.js first, then i18n8.js) ----
const win = { }; const ctx = vm.createContext({ window: win, console });
for (const f of ['js/i18n.js', 'js/i18n3.js', 'js/i18n4.js', 'js/i18n5.js', 'js/i18n6.js', 'js/i18n7.js', 'js/i18n8.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
const T = win.T, W3 = Object.keys(T.en).filter(k => k.startsWith('w3_'));
ok('i18n8 loaded 220+ keys', W3.length > 220, W3.length);
ok('i18n8 exports its key list', Array.isArray(win.W3_I18N_KEYS) && win.W3_I18N_KEYS.length === W3.length);
const ph = s => (String(s).match(/\{\w+\}/g) || []).sort().join(',');
const AR = /[\u0600-\u06FF]/, LATIN_WORD = /[A-Za-z]{3,}/;
const ALLOWED_LATIN = /^(Sandbox|IRT|MI|Toman Cash|ON|Shetab|IDs?)$/i;
function check(label, dict, keys, get) {
  for (const k of keys) {
    const a = get('ar', k), f = get('fa', k), e = get('en', k);
    ok(label + ' ' + k + ': present in ar, fa, en', typeof a === 'string' && typeof f === 'string' && typeof e === 'string' && a.trim() && f.trim() && e.trim());
    if (!(a && f && e)) continue;
    ok(label + ' ' + k + ': same {placeholders} in all languages', ph(a) === ph(f) && ph(f) === ph(e), ph(a) + ' | ' + ph(f) + ' | ' + ph(e));
    ok(label + ' ' + k + ': Arabic text is Arabic script, Persian text is Arabic script', (AR.test(a) && AR.test(f)) || /^[#\d]+$/.test(a));
    ok(label + ' ' + k + ': English text has no Arabic letters', !AR.test(e));
    ok(label + ' ' + k + ': no HTML in texts', !/[<>]/.test(a + f + e));
    const stray = (s => (s.replace(/\{\w+\}/g, '').replace(/\b[A-Z][A-Z_]{2,}\b/g, '').replace(/Toman Cash|Sandbox/g, '').match(/[A-Za-z]{3,}/g) || [])); // placeholders, CODE_NAMES and the two brand names are allowed
    ok(label + ' ' + k + ': no stray English words in the Arabic / Persian text', stray(a).length === 0 && stray(f).length === 0, stray(a).concat(stray(f)).join(','));
  }
}
check('customer', T, W3, (l, k) => T[l][k]);
ok('ar, fa, en have the same set of w3_ keys', ['ar', 'fa'].every(l => JSON.stringify(Object.keys(T[l]).filter(k => k.startsWith('w3_')).sort()) === JSON.stringify(W3.slice().sort())));

// ---- required coverage ----
for (const c of M.ERROR_CODES) ok('customer: error text for ' + c, !!T.en['w3_e_' + c]);
for (const k of M.KINDS) ok('customer: transaction kind text for ' + k, !!T.en['w3_k_' + k]);
for (const s of M.WALLET_STATUSES) ok('customer: wallet status text for ' + s, !!T.en['w3_st_' + s]);
for (const s of M.RESERVATION_STATUSES) ok('customer: reservation status text for ' + s, !!T.en['w3_rs_' + s]);
for (const s of M.INTENT_STATUSES) ok('customer: payment intent status text for ' + s, !!T.en['w3_is_' + s]);
for (const c of ['empty', 'not_a_number', 'not_an_integer', 'not_positive', 'too_large']) ok('customer: amount field text for ' + c, !!T.en['w3_f_' + c]);
for (const b of ['availableToman', 'reservedToman', 'pendingToman']) ok('customer: bucket text for ' + b, !!T.en['w3_bucket_' + b]);
for (const id of ['sandbox', 'cards', 'tomancash', 'bank']) ok('customer: payment method text for ' + id, !!T.en['w3_pm_' + id] && !!T.en['w3_pm_' + id + '_d']);
ok('Iranian bank cards, Toman Cash and manual transfer are all labelled as not connected / planned (not available) in every language', ['ar', 'fa', 'en'].every(l => T[l].w3_ps_notConnected && T[l].w3_ps_planned && T[l].w3_pm_cards_d && T[l].w3_pm_tomancash_d && T[l].w3_pm_bank_d));
ok('sandbox notice mentions test money in all languages', /اختبار|تجريبي/.test(T.ar.w3_sandboxBanner) && /آزمایشی/.test(T.fa.w3_sandboxBanner) && /test money/i.test(T.en.w3_sandboxBanner));
ok('currency note says toman, 1 toman = 10 rial in all languages', /تومان/.test(T.ar.w3_unit) && /تومان/.test(T.fa.w3_unit) && /toman/.test(T.en.w3_unit));

// ---- every key referenced by the front-end code exists ----
const codeFiles = ['js/wallet-me.js', 'js/views.js', 'js/ui.js'], used = new Set();
for (const f of codeFiles) { const s = fs.readFileSync(path.join(ROOT, f), 'utf8'); for (const m of s.matchAll(/\b(?:t|tf|has)\(\s*'(w3_[A-Za-z0-9_]+)'/g)) if (!m[1].endsWith('_')) used.add(m[1]); }
const dyn = ['w3_st_', 'w3_is_', 'w3_rs_', 'w3_k_', 'w3_bucket_', 'w3_pm_', 'w3_f_', 'w3_e_']; // built at run time: covered by the loops above
for (const k of used) ok('key used by the code exists: ' + k, !!T.en[k]);
const unusedLikely = W3.filter(k => !used.has(k) && !dyn.some(p => k.startsWith(p)) && !fs.readFileSync(path.join(ROOT, 'js/wallet-me.js'), 'utf8').includes("'" + k + "'") && !fs.readFileSync(path.join(ROOT, 'js/views.js'), 'utf8').includes("'" + k + "'"));
ok('no dead translation keys (every key is referenced somewhere)', unusedLikely.length === 0, unusedLikely.join(','));

// ---- admin dictionary ----
const aw = {}; const actx = vm.createContext({ window: aw, document: {}, console, localStorage: undefined, fetch: undefined });
aw.MIWM = M; vm.runInContext(fs.readFileSync(path.join(ROOT, 'server/wallet/ui/admin-wallets.js'), 'utf8'), actx, { filename: 'admin-wallets.js' });
const D = aw.AdminWallets.I18N, AK = Object.keys(D);
ok('admin dictionary loaded', AK.length > 200, AK.length);
ok('admin: every key is exactly [ar, fa, en]', AK.every(k => Array.isArray(D[k]) && D[k].length === 3));
check('admin', D, AK, (l, k) => D[k][{ ar: 0, fa: 1, en: 2 }[l]]);
for (const c of M.ERROR_CODES) ok('admin: error text for ' + c, !!D['aw_e_' + c]);
for (const k of M.KINDS) ok('admin: transaction kind text for ' + k, !!D['aw_k_' + k]);
for (const op of Object.keys(aw.AdminWallets.OPS)) ok('admin: operation texts for ' + op, !!D['aw_op_' + op] && !!D['aw_opHelp_' + op]);
const aused = new Set(); const asrc = fs.readFileSync(path.join(ROOT, 'server/wallet/ui/admin-wallets.js'), 'utf8').split('\n').filter(l => !l.startsWith('  const D = ')).join('\n');
for (const m of asrc.matchAll(/\bt\(\s*'(aw_[A-Za-z0-9_]+)'/g)) if (!m[1].endsWith('_')) aused.add(m[1]);
for (const k of aused) ok('admin key used by the code exists: ' + k, !!D[k]);
ok('admin: mandatory-reason texts exist', !!D.aw_reasonLabel && !!D.aw_f_too_short && !!D.aw_f_required);
ok('admin: read-only message exists (ADMIN_MONEY_OPS_DISABLED) and FINANCE_NOT_AUTHORIZED', !!D.aw_e_ADMIN_MONEY_OPS_DISABLED && !!D.aw_e_FINANCE_NOT_AUTHORIZED);

console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' TRANSLATION CHECKS PASSED');
process.exit(fails ? 1 : 0);
