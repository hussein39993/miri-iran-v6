'use strict';
// Stage 3B Part 2: unit tests of js/wallet-me-core.js (no browser, no network) + static safety scans of the new front-end sources.
const fs = require('fs'), path = require('path');
const M = require('../js/wallet-me-core.js');
const ROOT = path.resolve(__dirname, '..');
let n = 0, fails = 0;
const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };
const eq = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a) + ' !== ' + JSON.stringify(b));

(async () => {
  // ---------- digits and amounts ----------
  eq('Persian digits', M.normalizeDigits('۱۲۳۴۵۶۷۸۹۰'), '1234567890');
  eq('Arabic-Indic digits', M.normalizeDigits('١٢٣٤٥٦٧٨٩٠'), '1234567890');
  const good = [['150000', 150000], ['150,000', 150000], ['۱۵۰٬۰۰۰', 150000], ['١٥٠،٠٠٠', 150000], [' 25 000 ', 25000], ['1\u00A0000', 1000], ['0001', 1], ['100000000000', 100000000000], ['1_000', 1000]];
  good.forEach(([i, v]) => eq('parseAmount accepts ' + JSON.stringify(i), M.parseAmount(i), { ok: true, value: v }));
  const bad = [['', 'empty'], ['   ', 'empty'], ['abc', 'not_a_number'], ['12a', 'not_a_number'], ['1e5', 'not_a_number'], ['10.5', 'not_an_integer'], ['1.000.000', 'not_an_integer'], ['٫5', 'not_an_integer'], ['10/5', 'not_an_integer'],
    ['-5', 'not_positive'], ['\u22125', 'not_positive'], ['0', 'not_positive'], ['000', 'not_positive'], ['100000000001', 'too_large'], ['99999999999999999999', 'too_large'], ['9007199254740993', 'too_large'], ['+5', 'not_a_number']];
  bad.forEach(([i, c]) => { const r = M.parseAmount(i); ok('parseAmount refuses ' + JSON.stringify(i) + ' as ' + c, r.ok === false && r.code === c, JSON.stringify(r)); });
  ok('parseAmount honours a custom max', M.parseAmount('1000001', { max: 1000000 }).code === 'too_large' && M.parseAmount('1000000', { max: 1000000 }).ok === true);
  ok('parsed amounts are safe integers (JSON integers, never strings)', good.every(([i]) => { const r = M.parseAmount(i); return typeof r.value === 'number' && Number.isSafeInteger(r.value); }));
  eq('formatToman en', M.formatToman(1234567, 'en-US'), '1,234,567');
  eq('formatToman refuses non-integers / strings / NaN', [M.formatToman(1.5), M.formatToman('5'), M.formatToman(NaN), M.formatToman(undefined)], ['\u2014', '\u2014', '\u2014', '\u2014']);
  ok('formatToman survives a broken locale', typeof M.formatToman(5, 'zz-INVALID-@@') === 'string');

  // ---------- idempotency keys ----------
  const k1 = M.newKey(), k2 = M.newKey();
  ok('newKey: valid format (8-100 chars of A-Za-z0-9_.:-) and unique', M.isValidKey(k1) && k1 !== k2 && k1.length <= 100, k1);
  ok('newKey without crypto at all (old browser / insecure context)', M.isValidKey(M.newKey(null)) && M.newKey(null) !== M.newKey(null));
  ok('newKey when randomUUID is missing but getRandomValues exists', M.isValidKey(M.newKey({ getRandomValues: a => { for (let i = 0; i < a.length; i++) a[i] = (i * 7) & 255; return a; } })));
  ok('newKey when randomUUID throws', M.isValidKey(M.newKey({ randomUUID() { throw new Error('blocked'); }, getRandomValues: a => a })));
  ok('isValidKey refuses short / long / bad characters', !M.isValidKey('short') && !M.isValidKey('x'.repeat(101)) && !M.isValidKey('has space 12345') && !M.isValidKey(null) && M.isValidKey('abc12345'));
  eq('fingerprint ignores key order and the idempotencyKey', M.fingerprint('/p', { b: 1, a: 2, idempotencyKey: 'x' }), M.fingerprint('/p', { a: 2, b: 1, idempotencyKey: 'other' }));
  ok('fingerprint changes with the amount or the path', M.fingerprint('/p', { a: 1 }) !== M.fingerprint('/p', { a: 2 }) && M.fingerprint('/p', { a: 1 }) !== M.fingerprint('/q', { a: 1 }));

  // ---------- classify (WALLET-API-CONTRACT.md retry rule) ----------
  const E = (status, code, ok2 = false) => ({ ok: ok2, status, error: { code } });
  const cls = [[{ ok: true, status: 200 }, 'success'], [E(0, 'NETWORK'), 'retry'], [E(0, 'TIMEOUT'), 'retry'], [E(500, 'INTERNAL_ERROR'), 'retry'], [E(502, 'HTTP_502'), 'retry'], [E(503, 'WALLET_UNAVAILABLE'), 'retry'], [E(503, 'WALLET_BUSY'), 'retry'],
    [E(503, 'WALLET_STARTING'), 'retry'], [E(409, 'CONCURRENT_UPDATE'), 'retry'], [E(409, 'IDEMPOTENCY_IN_PROGRESS'), 'retry'], [E(429, 'RATE_LIMITED'), 'rate_limited'], [E(401, 'SESSION_INVALID'), 'session'], [E(422, 'IDEMPOTENCY_KEY_REUSED'), 'new_key'],
    [E(503, 'WALLET_DISABLED'), 'final'], [E(503, 'WALLET_NOT_CONFIGURED'), 'final'], [E(503, 'ACCOUNTS_NOT_CONFIGURED'), 'final'], [E(503, 'PROVIDER_DISABLED'), 'final'], [E(400, 'VALIDATION'), 'final'], [E(400, 'INVALID_AMOUNT'), 'final'], [E(403, 'WALLET_FROZEN'), 'final'],
    [E(403, 'ACCOUNT_RESTRICTED'), 'final'], [E(422, 'DAILY_LIMIT_EXCEEDED'), 'final'], [E(409, 'INSUFFICIENT_FUNDS'), 'final'], [E(404, 'NOT_FOUND'), 'final'], [E(409, 'LEDGER_INVARIANT'), 'final']];
  cls.forEach(([r, c]) => ok('classify ' + (r.error ? r.status + ' ' + r.error.code : 'ok') + ' => ' + c, M.classify(r) === c, M.classify(r)));
  ok('classify handles garbage input', M.classify(undefined) === 'retry' && M.classify(null) === 'retry' && M.classify({}) === 'retry');

  // ---------- sendIdempotent: the SAME key and body on every attempt ----------
  const slept = [], sleep = ms => { slept.push(ms); return Promise.resolve(); };
  const mk = answers => { const calls = []; return { calls, post: async (p, b) => { calls.push({ p, b: JSON.parse(JSON.stringify(b)) }); const a = answers[Math.min(calls.length - 1, answers.length - 1)]; return typeof a === 'function' ? a() : a; } }; };
  const OKR = { ok: true, status: 200, data: { wallet: {} } };
  let m = mk([E(0, 'NETWORK'), E(0, 'TIMEOUT'), OKR]); let r = await M.sendIdempotent(m.post, '/x', { amountToman: 500 }, 'key-aaaaaaaa', { sleep });
  ok('network, timeout, then success: outcome success after 3 attempts', r.outcome === 'success' && r.attempts === 3 && m.calls.length === 3);
  ok('every attempt used the same idempotency key and the same amount', m.calls.every(c => c.b.idempotencyKey === 'key-aaaaaaaa' && c.b.amountToman === 500 && c.p === '/x'));
  ok('back-off between attempts is bounded', slept.length === 2 && slept.every(x => x > 0 && x <= 3200), JSON.stringify(slept));
  m = mk([E(503, 'WALLET_BUSY')]); r = await M.sendIdempotent(m.post, '/x', { amountToman: 5 }, 'key-bbbbbbbb', { sleep });
  ok('retries exhausted => unresolved (never "failed")', r.outcome === 'unresolved' && r.attempts === 4 && m.calls.length === 4);
  m = mk([E(400, 'INVALID_AMOUNT')]); r = await M.sendIdempotent(m.post, '/x', { amountToman: 5 }, 'key-cccccccc', { sleep });
  ok('a 4xx is final at once (no retry)', r.outcome === 'final' && m.calls.length === 1);
  m = mk([E(429, 'RATE_LIMITED')]); r = await M.sendIdempotent(m.post, '/x', { amountToman: 5 }, 'key-dddddddd', { sleep });
  ok('429 is reported as rate_limited without hammering the server', r.outcome === 'rate_limited' && m.calls.length === 1);
  m = mk([E(401, 'SESSION_INVALID')]); r = await M.sendIdempotent(m.post, '/x', {}, 'key-eeeeeeee', { sleep });
  ok('401 SESSION_INVALID => session', r.outcome === 'session' && m.calls.length === 1);
  m = mk([E(422, 'IDEMPOTENCY_KEY_REUSED')]); r = await M.sendIdempotent(m.post, '/x', {}, 'key-ffffffff', { sleep });
  ok('IDEMPOTENCY_KEY_REUSED => new_key', r.outcome === 'new_key' && m.calls.length === 1);
  m = mk([() => { throw new Error('boom'); }, OKR]); r = await M.sendIdempotent(m.post, '/x', {}, 'key-gggggggg', { sleep });
  ok('a throwing post() is treated as a network error, then retried', r.outcome === 'success' && m.calls.length === 2);
  const seen = []; m = mk([E(0, 'NETWORK'), OKR]); await M.sendIdempotent(m.post, '/x', {}, 'key-hhhhhhhh', { sleep, onAttempt: a => seen.push(a) });
  ok('onAttempt is reported', JSON.stringify(seen) === '[1,2]');
  m = mk([E(0, 'NETWORK')]); const caller = { amountToman: 7 }; await M.sendIdempotent(m.post, '/x', caller, 'key-iiiiiiii', { sleep, maxAttempts: 2 });
  ok('the caller object is not modified (no key injected into it)', !('idempotencyKey' in caller) && m.calls.length === 2);

  // ---------- pending store ----------
  const mkStorage = () => { const d = new Map(); return { getItem: k => (d.has(k) ? d.get(k) : null), setItem: (k, v) => d.set(k, String(v)), removeItem: k => d.delete(k), key: i => [...d.keys()][i], get length() { return d.size; }, d }; };
  let st = mkStorage(), clock = { t: 1000 }; let ps = M.createPendingStore(st, () => clock.t);
  ps.save('MI-1', 'deposit', { key: 'key-pppppppp', fp: 'fp', path: '/x', body: { amountToman: 9 } });
  eq('pending store round trip', (({ key, body }) => ({ key, body }))(ps.load('MI-1', 'deposit')), { key: 'key-pppppppp', body: { amountToman: 9 } });
  ok('pending records are per customer and per form', ps.load('MI-2', 'deposit') === null && ps.load('MI-1', 'intent') === null);
  clock.t += M.PENDING_TTL_MS + 1; ok('a record older than 24 h is forgotten', ps.load('MI-1', 'deposit') === null && st.length === 0);
  st.setItem('mi_w3_pending:MI-1:deposit', '{not json'); ok('a corrupt record is ignored and removed', ps.load('MI-1', 'deposit') === null && st.length === 0);
  st.setItem('mi_w3_pending:MI-1:deposit', JSON.stringify({ key: 'bad key', fp: 'f', at: clock.t, body: {} })); ok('a record with an invalid key is ignored', ps.load('MI-1', 'deposit') === null);
  const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); }, removeItem() { throw new Error('SecurityError'); }, key() { throw new Error('x'); }, get length() { throw new Error('x'); } };
  ps = M.createPendingStore(blocked, () => clock.t); let threw = false; try { ps.save('MI-1', 'deposit', { key: 'key-qqqqqqqq', fp: 'f', path: '/x', body: { a: 1 } }); ps.clearAll('MI-1'); } catch (_) { threw = true; }
  ok('blocked storage (private mode) never throws', !threw);
  ps.save('MI-1', 'deposit', { key: 'key-qqqqqqqq', fp: 'f', path: '/x', body: { a: 1 } }); ok('blocked storage falls back to memory for the tab', ps.load('MI-1', 'deposit') && ps.load('MI-1', 'deposit').key === 'key-qqqqqqqq');
  ps = M.createPendingStore(null, () => clock.t); ps.save('MI-1', 'deposit', { key: 'key-rrrrrrrr', fp: 'f', path: '/x', body: { a: 1 } }); ok('no storage at all works too', ps.load('MI-1', 'deposit').key === 'key-rrrrrrrr'); ps.clearAll('MI-1'); ok('clearAll empties the memory copy', ps.load('MI-1', 'deposit') === null);

  // ---------- intent controller ----------
  st = mkStorage(); clock = { t: 5000 }; ps = M.createPendingStore(st, () => clock.t); let g = 0; const gen = () => 'gen-key-' + (++g) + '-xxxxxxxx';
  let it = M.createIntent(ps, 'MI-1', 'deposit', gen);
  const b100 = { amountToman: 100, currency: 'IRT' };
  const kA = it.keyFor('/d', b100); ok('first submission creates a key', kA === 'gen-key-1-xxxxxxxx' && !it.unresolved);
  ok('the same unchanged request keeps the key (double click, retry after a definite failure)', it.keyFor('/d', { ...b100 }) === kA);
  const kB = it.keyFor('/d', { amountToman: 200, currency: 'IRT' }); ok('a changed amount after a definite failure gets a NEW key', kB !== kA);
  it.markUnresolved('/d', { amountToman: 200, currency: 'IRT' }); ok('markUnresolved stores the request', it.unresolved && ps.load('MI-1', 'deposit').key === kB);
  ok('while unresolved a CHANGED request still returns the locked key (the form must repeat the same request)', it.keyFor('/d', { amountToman: 999, currency: 'IRT' }) === kB && it.current.body.amountToman === 200);
  const it2 = M.createIntent(ps, 'MI-1', 'deposit', gen); ok('after a reload the unresolved request is resumed with the same key and amount', it2.unresolved && it2.current.key === kB && it2.current.body.amountToman === 200);
  ok('another customer does not see it', !M.createIntent(ps, 'MI-2', 'deposit', gen).unresolved);
  it2.settle(); ok('settle(): definitely not processed => nothing pending, key reusable for the same request', !it2.unresolved && ps.load('MI-1', 'deposit') === null && it2.keyFor('/d', { amountToman: 200, currency: 'IRT' }) === kB);
  it2.markUnresolved('/d', { amountToman: 200, currency: 'IRT' }); it2.done(); ok('done(): success forgets the key; the next submission is a new intention', ps.load('MI-1', 'deposit') === null && it2.keyFor('/d', { amountToman: 200, currency: 'IRT' }) !== kB);
  it2.markUnresolved('/d', { amountToman: 1 }); it2.renewKey(); ok('renewKey() (IDEMPOTENCY_KEY_REUSED) clears the record', !it2.unresolved && ps.load('MI-1', 'deposit') === null);

  // ---------- transactions ----------
  const tx = (kind, eff, extra) => ({ id: 'id-' + kind + (extra && extra.seq), seq: 1, kind, createdAt: '2026-11-28T10:00:00Z', effect: { availableToman: 0, reservedToman: 0, pendingToman: 0, ...eff }, ...(extra || {}) });
  eq('headline: deposit => available +', M.headline(tx('deposit', { availableToman: 500 })), { bucket: 'availableToman', value: 500 });
  eq('headline: deposit_pending => pending +', M.headline(tx('deposit_pending', { pendingToman: 400 })), { bucket: 'pendingToman', value: 400 });
  eq('headline: capture => reserved -', M.headline(tx('capture', { reservedToman: -300 })), { bucket: 'reservedToman', value: -300 });
  eq('headline: reserve => available - (first non-zero bucket)', M.headline(tx('reserve', { availableToman: -300, reservedToman: 300 })), { bucket: 'availableToman', value: -300 });
  ok('direction in / out / none', M.direction(tx('deposit', { availableToman: 5 })) === 'in' && M.direction(tx('debit', { availableToman: -5 })) === 'out' && M.direction(tx('x', {})) === 'none' && M.direction(null) === 'none');
  const list = [tx('deposit', { availableToman: 5 }, { seq: 1, createdAt: '2026-11-20T12:00:00Z' }), tx('debit', { availableToman: -2 }, { seq: 2, createdAt: '2026-11-25T12:00:00Z' }), tx('refund', { availableToman: 1 }, { seq: 3, createdAt: '2026-11-28T12:00:00Z' })];
  ok('filter by kind', M.filterTx(list, { kind: 'debit' }).length === 1 && M.filterTx(list, { kind: '' }).length === 3);
  ok('filter by direction', M.filterTx(list, { dir: 'in' }).length === 2 && M.filterTx(list, { dir: 'out' }).length === 1);
  ok('filter by date range (inclusive days)', M.filterTx(list, { from: '2026-11-25', to: '2026-11-25' }).length === 1 && M.filterTx(list, { from: '2026-11-26' }).length === 1 && M.filterTx(list, { to: '2026-11-24' }).length === 1);
  ok('filters combine and never throw on junk', M.filterTx(list, { kind: 'deposit', dir: 'out' }).length === 0 && M.filterTx(null, null).length === 0 && M.filterTx(list, { from: 'garbage' }).length === 3);
  const merged = M.mergePage([{ id: 'a', seq: 3 }, { id: 'b', seq: 2 }], [{ id: 'b', seq: 2 }, { id: 'c', seq: 1 }, null, {}]);
  eq('mergePage: no duplicates, newest first, junk ignored', merged.map(x => x.id), ['a', 'b', 'c']);
  ok('validBefore accepts only positive safe integers', M.validBefore(5) && !M.validBefore(0) && !M.validBefore(null) && !M.validBefore('5') && !M.validBefore(1.5));
  ok('readWallet accepts a complete server wallet and rejects malformed ones', !!M.readWallet({ wallet: { availableToman: 1, reservedToman: 0, pendingToman: 0, totalToman: 1 } }) && M.readWallet({ wallet: { availableToman: '1', reservedToman: 0, pendingToman: 0, totalToman: 1 } }) === null && M.readWallet({}) === null && M.readWallet(null) === null && M.readWallet({ wallet: { availableToman: 1.5, reservedToman: 0, pendingToman: 0, totalToman: 1 } }) === null);
  ok('every error code of the contract list is covered by ERROR_CODES', ['VALIDATION', 'DAILY_LIMIT_EXCEEDED', 'WALLET_FROZEN', 'PROVIDER_DISABLED', 'IDEMPOTENCY_KEY_REUSED', 'LEDGER_INVARIANT', 'ADMIN_MONEY_OPS_DISABLED'].every(c => M.ERROR_CODES.includes(c)));
  const contract = fs.readFileSync(path.join(ROOT, 'WALLET-API-CONTRACT.md'), 'utf8'), sec6 = contract.slice(contract.indexOf('## 6. Error codes'));
  const codes = new Set(); for (const mm of sec6.matchAll(/`([A-Z][A-Z_]{3,})`/g)) if (!/^WALLET_(FINANCE_ADMINS|ADMIN_|SANDBOX_|ENV|PAYMENT|LEDGER)/.test(mm[1]) || /^WALLET_(DISABLED|NOT_CONFIGURED|STARTING|UNAVAILABLE|BUSY|FROZEN|CLOSED|NOT_EMPTY|NOT_FOUND)$/.test(mm[1])) codes.add(mm[1]); // env-var names written in the table are not error codes
  const missing = [...codes].filter(c => !M.ERROR_CODES.includes(c));
  ok('EVERY error code written in WALLET-API-CONTRACT.md section 6 is known to the front end', missing.length === 0, missing.join(','));

  // ---------- static safety scans of the new front-end sources ----------
  const SRC = ['js/wallet-me-core.js', 'js/wallet-me.js', 'server/wallet/ui/admin-wallets.js'], text = Object.fromEntries(SRC.map(f => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]));
  for (const f of SRC) {
    const s = text[f].replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    ok(f + ': no innerHTML / outerHTML / insertAdjacentHTML / document.write', !/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(s));
    ok(f + ': no eval / new Function / string timers', !/\beval\s*\(|new Function|setTimeout\s*\(\s*['"`]|setInterval\s*\(\s*['"`]/.test(s));
    ok(f + ': no arithmetic on balance fields (balances are never calculated in the browser)', !/(available|reserved|pending|total|remaining|captured|released)Toman\s*[-+*/]\s*[A-Za-z0-9(]/.test(s) && !/[-+*/]\s*[A-Za-z_.]*(available|reserved|pending|total)Toman\b/.test(s.replace(/'\\u2212'/g, '')), 'found');
    ok(f + ': money values are not kept in localStorage', !/localStorage\.setItem\([^)]*(balance|Toman|wallet)/i.test(s));
    ok(f + ': no payment-provider URLs, card fields or secrets', !/(tomancash\.(com|ir)|shaparak|zarinpal|idpay|https?:\/\/[^'"`\s]*pay)/i.test(s) && !/cardNumber|cvv2?\b|password/i.test(s.replace(/'aw_[^']*'/g, '')));
  }
  ok('wallet-me.js sends ONLY idempotent integer amounts (amountToman built from parseAmount)', /amountToman: amount/.test(text['js/wallet-me.js']) && /M\.parseAmount/.test(text['js/wallet-me.js']));
  ok('wallet-me.js never reads server messages for display (no error.message shown)', !/error\.message|\.message\)/.test(text['js/wallet-me.js'].replace(/e\.message/g, '')));
  ok('admin-wallets.js never shows server messages either', !/error\.message/.test(text['server/wallet/ui/admin-wallets.js']) && !/\.j\.error\.message/.test(text['server/wallet/ui/admin-wallets.js']));
  ok('the sandbox is the only provider the UI can select as available', !/provider: 'tomancash'/.test(text['js/wallet-me.js']));

  console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' WALLET UI CORE + STATIC SAFETY TESTS PASSED');
  process.exit(fails ? 1 : 0);
})();
