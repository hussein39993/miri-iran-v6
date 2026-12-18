'use strict';
// Customer wallet (Stage 3B Part 2, SANDBOX): pure logic, no DOM, no network. Testable in Node (tests/test_wallet_ui_core.js).
//
// RULES THAT THIS FILE ENFORCES FOR THE BROWSER
//  * The browser never calculates an authoritative balance. Every balance on screen is copied from a server answer.
//    Nothing in this file adds, subtracts or converts money amounts.
//  * Amounts sent to the server are JSON integers of TOMAN (never strings, fractions, rial). parseAmount() is only a
//    convenience check; the server validates again and is the authority.
//  * Every money POST carries ONE idempotency key per user intention. The key is kept while the request is open or
//    retried, and replaced only after a definite success or IDEMPOTENCY_KEY_REUSED (see WALLET-API-CONTRACT.md section 2).
(function () {
  const CURRENCY = 'IRT';
  const MAX_TX = 100000000000;                 // WALLET-API-CONTRACT.md section 1 (display hint only)
  const IDEM_RE = /^[A-Za-z0-9_.:-]{8,100}$/;  // same rule as server/ledger/money.js
  const KINDS = Object.freeze(['deposit', 'deposit_pending', 'pending_confirm', 'pending_cancel', 'debit', 'reserve', 'release', 'capture', 'refund']);
  const RESERVATION_STATUSES = Object.freeze(['active', 'settled']);
  const INTENT_STATUSES = Object.freeze(['pending', 'succeeded', 'failed', 'cancelled', 'expired']);
  const WALLET_STATUSES = Object.freeze(['active', 'frozen', 'closed']);
  // Every error.code of WALLET-API-CONTRACT.md section 6 plus the client-only codes. Translations must exist for each (tests/test_wallet_i18n.js).
  const ERROR_CODES = Object.freeze(['VALIDATION', 'INVALID_JSON', 'INVALID_AMOUNT', 'CURRENCY_MISMATCH', 'IDEMPOTENCY_KEY_REQUIRED', 'INVALID_IDEMPOTENCY_KEY', 'UNKNOWN_PROVIDER',
    'SESSION_INVALID', 'NOT_LOGGED_IN', 'FORBIDDEN', 'CSRF_BLOCKED', 'FINANCE_NOT_AUTHORIZED', 'ADMIN_MONEY_OPS_DISABLED', 'ACCOUNT_RESTRICTED', 'WALLET_FROZEN', 'WALLET_CLOSED', 'SELF_DEPOSIT_DISABLED',
    'NOT_FOUND', 'CUSTOMER_NOT_FOUND', 'WALLET_NOT_FOUND', 'TRANSACTION_NOT_FOUND', 'RESERVATION_NOT_FOUND', 'INTENT_NOT_FOUND', 'METHOD_NOT_ALLOWED',
    'INSUFFICIENT_FUNDS', 'BALANCE_LIMIT_EXCEEDED', 'RESERVATION_NOT_ACTIVE', 'RESERVATION_INSUFFICIENT', 'REFUND_EXCEEDS_ORIGINAL', 'REFUND_NOT_ALLOWED',
    'PENDING_ALREADY_RESOLVED', 'NOT_A_PENDING_DEPOSIT', 'INTENT_ALREADY_RESOLVED', 'DUPLICATE_REFERENCE', 'DUPLICATE_RESERVATION', 'WALLET_NOT_EMPTY', 'CONCURRENT_UPDATE', 'IDEMPOTENCY_IN_PROGRESS',
    'LEDGER_INVARIANT', 'LEDGER_CONSTRAINT', 'IDEMPOTENCY_KEY_REUSED', 'LIMIT_EXCEEDED', 'DAILY_LIMIT_EXCEEDED', 'RATE_LIMITED',
    'WALLET_DISABLED', 'WALLET_NOT_CONFIGURED', 'WALLET_STARTING', 'ACCOUNTS_NOT_CONFIGURED', 'WALLET_UNAVAILABLE', 'WALLET_BUSY', 'PROVIDER_DISABLED',
    'NETWORK', 'TIMEOUT', 'PAYLOAD_TOO_LARGE', 'INTERNAL_ERROR', 'CORS_ORIGIN_NOT_ALLOWED']);

  // ---------- digits and amounts ----------
  // Persian (U+06F0-06F9) and Arabic-Indic (U+0660-0669) digits become ASCII digits.
  function normalizeDigits(s) {
    return String(s == null ? '' : s).replace(/[\u06F0-\u06F9]/g, c => String(c.charCodeAt(0) - 0x06F0)).replace(/[\u0660-\u0669]/g, c => String(c.charCodeAt(0) - 0x0660));
  }
  // Thousands separators that people type or paste: , (comma) ، (Arabic comma) ٬ (Arabic thousands) space, no-break spaces, _ and the apostrophe.
  const GROUP_RE = /[,\u060C\u066C\s\u00A0\u202F\u2009_'\u2019]/g;
  // Returns { ok:true, value } (a safe positive integer of toman) or { ok:false, code } with
  // code in: empty | not_a_number | not_an_integer | not_positive | too_large.   A decimal separator is never guessed: it is refused.
  function parseAmount(input, o = {}) {
    const max = o.max || MAX_TX;
    let s = normalizeDigits(input).replace(GROUP_RE, '');
    if (s === '') return { ok: false, code: 'empty' };
    if (/^[-\u2212\u2012-\u2015]/.test(s)) return { ok: false, code: /^[-\u2212\u2012-\u2015]+0*$/.test(s) ? 'not_positive' : /^[-\u2212\u2012-\u2015]\d+$/.test(s) ? 'not_positive' : 'not_a_number' };
    if (/[.\u066B/]/.test(s)) return /^[\d.\u066B/]+$/.test(s) ? { ok: false, code: 'not_an_integer' } : { ok: false, code: 'not_a_number' }; // a decimal separator is refused, never guessed (1.000.000 is not accepted either)
    if (!/^\d+$/.test(s)) return { ok: false, code: 'not_a_number' };
    s = s.replace(/^0+(?=\d)/, '');
    if (s === '0') return { ok: false, code: 'not_positive' };
    if (s.length > 15) return { ok: false, code: 'too_large' };
    const v = Number(s);
    if (!Number.isSafeInteger(v)) return { ok: false, code: 'too_large' };
    if (v > max) return { ok: false, code: 'too_large' };
    return { ok: true, value: v };
  }
  // Display only. Never feed the result back into a calculation or a request.
  function formatToman(n, locale) {
    if (typeof n !== 'number' || !Number.isSafeInteger(n)) return '\u2014';
    try { return new Intl.NumberFormat(locale || 'en-US', { maximumFractionDigits: 0 }).format(n); } catch (_) { return String(n); }
  }

  // ---------- idempotency keys ----------
  function randomHex(bytes, cryptoObj) {
    const c = cryptoObj === undefined ? (typeof globalThis !== 'undefined' ? globalThis.crypto : undefined) : cryptoObj;
    let out = '';
    if (c && typeof c.getRandomValues === 'function') { const a = new Uint8Array(bytes); c.getRandomValues(a); for (const b of a) out += (b < 16 ? '0' : '') + b.toString(16); return out; }
    // Last resort (very old browser / blocked crypto): time + Math.random. Still unique enough for a per-user, per-form key; it is not a secret.
    for (let i = 0; i < bytes; i++) { const b = Math.floor(Math.random() * 256); out += (b < 16 ? '0' : '') + b.toString(16); }
    return out;
  }
  // 8..100 chars of [A-Za-z0-9_.:-]; works without crypto.randomUUID (not available in old browsers or insecure contexts).
  function newKey(cryptoObj) {
    const c = cryptoObj === undefined ? (typeof globalThis !== 'undefined' ? globalThis.crypto : undefined) : cryptoObj;
    let id = '';
    try { if (c && typeof c.randomUUID === 'function') id = c.randomUUID(); } catch (_) { id = ''; }
    if (!id) id = randomHex(16, cryptoObj);
    return 'w3-' + id.replace(/[^A-Za-z0-9-]/g, '') + '-' + Date.now().toString(36);
  }
  const isValidKey = k => typeof k === 'string' && IDEM_RE.test(k);

  // Stable text of a request (key order does not matter, the key itself is excluded) to detect "the user changed something".
  function fingerprint(path, body) {
    const clean = {}; Object.keys(body || {}).sort().forEach(k => { if (k !== 'idempotencyKey') clean[k] = body[k]; });
    return String(path) + '|' + JSON.stringify(clean);
  }

  // ---------- outcome classification ----------
  // Returns one of:
  //   success      the server did it (also for an idempotent replay)
  //   retry        nothing is known to be wrong with the request itself; try again with THE SAME key (network, timeout, 5xx, busy, concurrent update, key in progress, server starting)
  //   rate_limited 429: not processed; wait a little, then the same key may be used
  //   session      401 SESSION_INVALID: sign in again
  //   new_key      IDEMPOTENCY_KEY_REUSED: this key already belongs to a different request; create a new key (after the user has looked at the history)
  //   final        any other 4xx / disabled-server answer: nothing was changed; show the message
  const RETRY_CODES = new Set(['WALLET_BUSY', 'CONCURRENT_UPDATE', 'IDEMPOTENCY_IN_PROGRESS', 'WALLET_STARTING', 'WALLET_UNAVAILABLE']);
  const FINAL_503 = new Set(['WALLET_DISABLED', 'WALLET_NOT_CONFIGURED', 'ACCOUNTS_NOT_CONFIGURED', 'PROVIDER_DISABLED']);
  function classify(r) {
    if (r && r.ok) return 'success';
    const status = r ? r.status : 0, code = r && r.error ? r.error.code : 'NETWORK';
    if (status === 401 && code === 'SESSION_INVALID') return 'session';
    if (code === 'IDEMPOTENCY_KEY_REUSED') return 'new_key';
    if (status === 429 || code === 'RATE_LIMITED') return 'rate_limited';
    if (FINAL_503.has(code)) return 'final';
    if (status === 0 || code === 'NETWORK' || code === 'TIMEOUT' || status >= 500 || RETRY_CODES.has(code)) return 'retry';
    return 'final';
  }

  // Sends one money request with automatic, bounded retries that ALWAYS reuse the same key and the same body.
  //   post(path, body) -> Promise<{ok,status,data,error}>   (Api.post; it never throws)
  // Result: { outcome: 'success'|'unresolved'|'rate_limited'|'session'|'new_key'|'final', result, attempts }
  //   unresolved = retries used up while the answer was unknown; the form must stay locked on the same key and body.
  async function sendIdempotent(post, path, payload, key, o = {}) {
    const max = o.maxAttempts || 4, delays = o.delaysMs || [800, 1600, 3200], sleep = o.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    const body = Object.assign({}, payload, { idempotencyKey: key });
    let last = null, n = 0;
    for (; n < max;) {
      n++; if (o.onAttempt) { try { o.onAttempt(n); } catch (_) { /* ignore */ } }
      let r; try { r = await post(path, body); } catch (_) { r = { ok: false, status: 0, data: null, error: { code: 'NETWORK', message: '', fields: null } }; }
      last = r; const c = classify(r);
      if (c === 'success') return { outcome: 'success', result: r, attempts: n };
      if (c !== 'retry') return { outcome: c, result: r, attempts: n };
      if (n < max) await sleep(delays[Math.min(n - 1, delays.length - 1)]);
    }
    return { outcome: 'unresolved', result: last, attempts: n };
  }

  // ---------- pending request memory (survives a page reload in the same tab) ----------
  // A request whose answer was never seen is kept so that a reload (or a second click) retries with the SAME key instead of creating a second deposit.
  const PENDING_PREFIX = 'mi_w3_pending:', PENDING_TTL_MS = 24 * 3600 * 1000;
  function createPendingStore(storage, now) {
    const mem = new Map(), clock = now || Date.now;
    const k = (owner, form) => PENDING_PREFIX + owner + ':' + form;
    const rd = key => { try { if (storage) { const v = storage.getItem(key); return v === null ? undefined : v; } } catch (_) { /* storage blocked (private mode): fall back to memory */ } return mem.get(key); };
    const wr = (key, v) => { mem.set(key, v); try { if (storage) storage.setItem(key, v); } catch (_) { /* blocked */ } };
    const rm = key => { mem.delete(key); try { if (storage) storage.removeItem(key); } catch (_) { /* blocked */ } };
    return {
      load(owner, form) {
        const raw = rd(k(owner, form)); if (!raw) return null;
        try { const x = JSON.parse(raw); if (x && isValidKey(x.key) && typeof x.fp === 'string' && typeof x.at === 'number' && clock() - x.at < PENDING_TTL_MS && x.body && typeof x.body === 'object') return x; } catch (_) { /* corrupt */ }
        rm(k(owner, form)); return null;
      },
      save(owner, form, rec) { wr(k(owner, form), JSON.stringify({ key: rec.key, fp: rec.fp, path: rec.path, body: rec.body, at: clock() })); },
      clear(owner, form) { rm(k(owner, form)); },
      clearAll(owner) { for (const key of [...mem.keys()]) if (key.startsWith(PENDING_PREFIX + owner + ':')) rm(key); try { if (storage) for (let i = storage.length - 1; i >= 0; i--) { const key = storage.key(i); if (key && key.startsWith(PENDING_PREFIX + (owner ? owner + ':' : ''))) storage.removeItem(key); } } catch (_) { /* blocked */ } }
    };
  }

  // One "form intention": decides which key a submission uses.
  //   open()                 a fresh form: resume an unresolved request of the same customer if one exists, otherwise nothing is pending.
  //   keyFor(path, body)     the key for this submission: same key while the request is unchanged or unresolved, a new key otherwise
  //   markUnresolved(...)    the answer is unknown: remember key + body (also in the pending store)
  //   done()                 definite success: forget the key (the next submission is a new intention)
  function createIntent(pending, owner, form, genKey) {
    const gen = genKey || newKey; let cur = null; // { key, fp, path, body, unresolved }
    const resumed = pending.load(owner, form);
    if (resumed) cur = { key: resumed.key, fp: resumed.fp, path: resumed.path, body: resumed.body, unresolved: true };
    return {
      get unresolved() { return !!(cur && cur.unresolved); },
      get current() { return cur ? { key: cur.key, path: cur.path, body: cur.body } : null; },
      keyFor(path, body) {
        const fp = fingerprint(path, body);
        if (cur && cur.unresolved) return cur.key; // locked: the same request must be repeated, not a changed one
        if (cur && cur.fp === fp) return cur.key; // same click retried after a definite failure that changed nothing
        cur = { key: gen(), fp, path, body: Object.assign({}, body), unresolved: false }; return cur.key;
      },
      // Call BEFORE sending (if the page dies mid-request the key is still known after a reload) and again if the answer stays unknown.
      markUnresolved(path, body) { if (!cur) return; cur.unresolved = true; cur.path = path; cur.body = Object.assign({}, body); pending.save(owner, form, { key: cur.key, fp: cur.fp, path, body: cur.body }); },
      // The server definitely did NOT process the request (4xx, 429, ...): nothing is pending any more. The key stays usable for the same unchanged request.
      settle() { if (cur) cur.unresolved = false; pending.clear(owner, form); },
      done() { cur = null; pending.clear(owner, form); },
      renewKey() { cur = null; pending.clear(owner, form); },           // IDEMPOTENCY_KEY_REUSED or "start a new request"
      abandon() { cur = null; pending.clear(owner, form); }
    };
  }

  // ---------- transactions: display helpers (copy server numbers, never compute them) ----------
  // The headline number of a ledger row = the first non-zero bucket effect the server sent (available, then pending, then reserved).
  function headline(tx) {
    const e = (tx && tx.effect) || {};
    for (const b of ['availableToman', 'pendingToman', 'reservedToman']) if (typeof e[b] === 'number' && e[b] !== 0) return { bucket: b, value: e[b] };
    return { bucket: 'availableToman', value: 0 };
  }
  const direction = tx => { const h = headline(tx); return h.value > 0 ? 'in' : h.value < 0 ? 'out' : 'none'; };
  function dayStart(ymd) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], 0, 0, 0, 0) - 3 * 3600000 : NaN; }   // start of that day in Asia/Baghdad (UTC+3, no DST)
  // Client-side filters over the rows that are already loaded (the API pages by `before` only). { kind, dir:'in'|'out'|'', from:'YYYY-MM-DD', to:'YYYY-MM-DD' }
  function filterTx(list, f) {
    f = f || {}; const from = f.from ? dayStart(f.from) : NaN, to = f.to ? dayStart(f.to) + 86400000 : NaN;
    return (list || []).filter(tx => {
      if (f.kind && tx.kind !== f.kind) return false;
      if (f.dir && direction(tx) !== f.dir) return false;
      const at = Date.parse(tx.createdAt);
      if (!Number.isNaN(from) && !(at >= from)) return false;
      if (!Number.isNaN(to) && !(at < to)) return false;
      return true;
    });
  }
  // Adds a page to the loaded list: no duplicates (by id), newest first (by seq).
  function mergePage(existing, page) {
    const seen = new Set(), out = [];
    for (const tx of (existing || []).concat(page || [])) { if (!tx || typeof tx.id !== 'string' || seen.has(tx.id)) continue; seen.add(tx.id); out.push(tx); }
    return out.sort((a, b) => (b.seq || 0) - (a.seq || 0));
  }
  const validBefore = n => Number.isSafeInteger(n) && n > 0;

  // ---------- shapes sent by the server (defensive reading: a malformed answer must never break the page) ----------
  const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  const money = x => typeof x === 'number' && Number.isSafeInteger(x);
  function readWallet(d) {
    const w = d && d.wallet; if (!isObj(w)) return null;
    if (![w.availableToman, w.reservedToman, w.pendingToman, w.totalToman].every(money)) return null;
    return w;
  }
  const keyOf = (prefix, v, list) => prefix + (list.includes(v) ? v : 'unknown');

  const API = { CURRENCY, MAX_TX, KINDS, RESERVATION_STATUSES, INTENT_STATUSES, WALLET_STATUSES, ERROR_CODES, RETRY_CODES, normalizeDigits, parseAmount, formatToman, newKey, isValidKey, fingerprint, classify, sendIdempotent,
    createPendingStore, createIntent, PENDING_TTL_MS, headline, direction, filterTx, mergePage, validBefore, readWallet, keyOf, isObj, money };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else window.MIWM = API;
})();
