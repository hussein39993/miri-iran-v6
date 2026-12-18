'use strict';
// Customer toman wallet UI (Stage 3B Part 2, SANDBOX only). Talks to WALLET-API-CONTRACT.md through the shared client (js/api.js).
//
//  * The server is the only authority for money. Every balance shown here is copied from a server answer; nothing is added,
//    subtracted or converted in the browser. After every money request the balances are re-read from GET /api/wallet/me.
//  * All text goes through textContent (no innerHTML). Server messages are never shown: only translated texts chosen by error.code.
//  * Every money POST uses one idempotency key per user intention (see js/wallet-me-core.js), sent in the JSON body because
//    js/api.js cannot add headers.
//  * Nothing here can throw into the router: every pane is built inside safe(), and failures render a small error card.
//  * This is NOT the exchange-rate preview (js/wallet.js): that feature keeps its own demo balances and is shown in its own tab.
(function () {
  const { t, el, S, LANGS, fmtDate } = UI;
  const M = window.MIWM;
  // Arabic uses Latin digits for money: the Arabic-Indic zero looks like a bullet (a zero would read as a dot), which is dangerous for amounts. Persian keeps Persian digits.
  const loc = () => (S.lang === 'ar' ? 'ar-IQ-u-nu-latn' : (LANGS[S.lang] || LANGS.en).loc);
  const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] !== undefined ? (v[k] === null ? '' : String(v[k])) : m));
  const tf = (key, v) => fill(t(key), v);
  const has = key => t(key) !== key;
  const fmt = n => M.formatToman(n, loc());
  const ltr = (txt, cls) => el('bdi', txt, 'wltr' + (cls ? ' ' + cls : ''), { dir: 'ltr' });
  const unit = () => el('span', t('w3_toman'), 'w3-unit');
  const moneyNode = n => { const s = el('span', undefined, 'w3-money'); s.append(ltr(fmt(n)), ' ', unit()); return s; };
  const signed = v => (v > 0 ? '+' : v < 0 ? '\u2212' : '') + fmt(Math.abs(v)); // sign + the server's number, formatting only
  const dlAdd = (dl, k, v) => { const dd = el('dd'); dd.append(v && v.nodeType ? v : document.createTextNode(v == null ? '' : String(v))); dl.append(el('dt', k), dd); };
  const KINDKEY = k => (M.KINDS.includes(k) ? 'w3_k_' + k : 'w3_k_unknown');

  function errMsg(e) {
    const code = e && e.code, key = 'w3_e_' + code;
    let m = has(key) ? t(key) : t('w3_e_generic');
    if (code === 'DAILY_LIMIT_EXCEEDED' && e.fields && M.money(e.fields.remainingTodayToman)) m += ' ' + tf('w3_dailyLeft', { n: fmt(e.fields.remainingTodayToman) });
    return m;
  }
  const fieldMsg = c => (has('w3_f_' + c) ? t('w3_f_' + c) : t('w3_f_invalid'));
  // Builds a pane; a failure inside it shows a small card instead of breaking the whole page (no white screen).
  function safe(build, label) {
    try { return build(); } catch (e) {
      try { console.error('WalletMe pane failed:', label, e); } catch (_) { /* ignore */ }
      const c = el('section', undefined, 'panel w3-crash', { role: 'alert' }); c.append(el('p', t('w3_crashTitle')));
      const b = el('button', t('w3_reload'), 'ghost2'); b.type = 'button'; b.onclick = () => { try { location.reload(); } catch (_) { /* ignore */ } }; c.append(b); return c;
    }
  }

  // ---------- confirmation dialog (focus trap, Escape, backdrop; returns a Promise<boolean>) ----------
  function confirmDialog(o) {
    return new Promise(resolve => {
      const prev = document.activeElement, back = el('div', undefined, 'w3-back');
      const box = el('div', undefined, 'w3-modal', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'w3-dlg-t', 'aria-describedby': 'w3-dlg-d' });
      const ok = el('button', o.confirmLabel || t('w3_confirm'), 'cta'), no = el('button', o.cancelLabel || t('w3_cancel'), 'ghost2'), row = el('div', undefined, 'w3-modal-row');
      ok.type = no.type = 'button'; row.append(ok, no);
      box.append(el('h2', o.title || t('w3_confirmTitle'), undefined, { id: 'w3-dlg-t' }), el('p', o.text, undefined, { id: 'w3-dlg-d' }), row);
      back.append(box);
      const close = v => { document.removeEventListener('keydown', onKey, true); back.remove(); try { if (prev && prev.focus) prev.focus(); } catch (_) { /* ignore */ } resolve(v); };
      const onKey = e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); return; }
        if (e.key !== 'Tab') return;
        const f = [ok, no]; if (!f.includes(document.activeElement)) { e.preventDefault(); f[0].focus(); return; }
        const i = f.indexOf(document.activeElement), n = e.shiftKey ? (i + f.length - 1) % f.length : (i + 1) % f.length; e.preventDefault(); f[n].focus();
      };
      ok.onclick = () => close(true); no.onclick = () => close(false); back.onclick = e => { if (e.target === back) close(false); };
      document.addEventListener('keydown', onKey, true); document.body.append(back);
      (o.focus === 'cancel' ? no : ok).focus();
    });
  }

  function mount(root) {
    const timers = [], listeners = [];
    let alive = true;
    const ctx = { wallet: null, limits: null, notice: '', health: null, fetchedAt: 0, owner: 'anon' };
    const box = el('section', undefined, 'w3'), top = el('div'), balBox = el('div'), body = el('div');
    box.append(top, balBox, body); root.append(box);
    const wake = el('p', '', 'muted', { 'aria-live': 'polite' });
    const onSlow = on => { if (alive) wake.textContent = on ? t('w3_waking') : ''; };
    const addListener = (target, ev, fn) => { target.addEventListener(ev, fn); listeners.push(() => target.removeEventListener(ev, fn)); };
    const stillHere = () => alive && box.isConnected;
    addListener(window, 'mi-session-ended', () => { if (stillHere()) gate(t('w3_sessionEnded')); });

    // ----- gate / errors -----
    function gate(msg) {
      balBox.replaceChildren(); top.replaceChildren(); body.replaceChildren();
      const p = el('section', undefined, 'panel w3-gate'); p.append(el('h2', t('w3_title')), el('p', msg || t('w3_needLogin'), 'note'));
      const a = el('a', t('w3_goLogin'), 'cta'); a.href = '#/profile'; p.append(a); body.append(p);
    }
    function loadError(e) {
      balBox.replaceChildren(); body.replaceChildren();
      const p = el('section', undefined, 'panel'); p.append(el('h2', t('w3_loadFail')), el('p', errMsg(e), 'err', { role: 'alert' }));
      const b = el('button', t('w3_retry'), 'cta'); b.type = 'button'; b.onclick = start; p.append(b); body.append(p);
    }

    // ----- header + balances (numbers come from the server only) -----
    function paintTop() {
      top.replaceChildren();
      top.append(el('h2', t('w3_title'), 'w3-h'), el('p', t('w3_sandboxBanner'), 'note warn', { role: 'note' }));
      const meta = el('div', undefined, 'w3-meta'); meta.append(el('span', t('w3_env'), 'badge'), el('small', t('w3_unit'), 'muted'));
      top.append(meta);
    }
    function paintBalances() {
      const w = ctx.wallet; balBox.replaceChildren(); if (!w) return;
      const cards = el('div', undefined, 'w3-bals', { role: 'group', 'aria-label': t('w3_balances') });
      const card = (id, label, hint, v, cls) => { const c = el('article', undefined, 'w3-bal ' + cls, { 'data-bal': id }); const val = el('p', undefined, 'w3-bal-v'); val.append(moneyNode(v)); c.append(el('h3', label, 'w3-bal-l'), val, el('small', hint, 'muted')); return c; };
      cards.append(card('available', t('w3_available'), t('w3_availableHint'), w.availableToman, 'w3-b-main'), card('reserved', t('w3_reserved'), t('w3_reservedHint'), w.reservedToman, ''),
        card('pending', t('w3_pending'), t('w3_pendingHint'), w.pendingToman, ''), card('total', t('w3_total'), t('w3_totalHint'), w.totalToman, ''));
      const info = el('dl', undefined, 'wdl w3-info');
      const st = M.WALLET_STATUSES.includes(w.status) ? w.status : 'unknown';
      dlAdd(info, t('w3_custNo'), ltr(String(w.customerNo || ''))); dlAdd(info, t('w3_walletStatus'), el('span', t('w3_st_' + st), 'wst w3-st-' + st, { 'data-wstatus': st }));
      if (ctx.fetchedAt) dlAdd(info, t('w3_updatedAt'), fmtDate(new Date(ctx.fetchedAt).toISOString()));
      const rf = el('button', t('w3_refresh'), 'ghost2 w3-refresh'); rf.type = 'button';
      rf.onclick = async () => { rf.disabled = true; rf.textContent = t('w3_refreshing'); await refresh(); if (rf.isConnected) { rf.disabled = false; rf.textContent = t('w3_refresh'); } };
      balBox.append(cards, info, rf);
      if (st === 'frozen') balBox.append(el('p', t('w3_frozenNote'), 'note warn', { role: 'status' }));
      if (st === 'closed') balBox.append(el('p', t('w3_closedNote'), 'note warn', { role: 'status' }));
    }
    // GET /api/wallet/me. Returns true when the screen shows fresh numbers.
    async function refresh() {
      const r = await Api.get('/api/wallet/me', { onSlow });
      if (!stillHere()) return false;
      if (!r.ok) { if (r.error.code === 'SESSION_INVALID') { gate(t('w3_sessionEnded')); return false; } return false; }
      const w = M.readWallet(r.data); if (!w) return false; // malformed answer: keep what is on screen
      ctx.wallet = w; ctx.limits = M.isObj(r.data.limits) ? r.data.limits : ctx.limits; ctx.notice = typeof r.data.notice === 'string' ? r.data.notice : ctx.notice; ctx.fetchedAt = Date.now();
      paintBalances(); return true;
    }

    // ----- tabs -----
    const TABS = [['add', 'w3_tabAdd', addPane], ['history', 'w3_tabHistory', historyPane], ['res', 'w3_tabRes', reservationsPane], ['pay', 'w3_tabPay', payPane]];
    const panes = {}, btns = {}, built = {};
    function showTab(id) {
      TABS.forEach(([i, , fn]) => {
        const on = i === id; btns[i].setAttribute('aria-selected', String(on)); btns[i].tabIndex = on ? 0 : -1; panes[i].hidden = !on;
        if (on && !built[i]) { built[i] = true; panes[i].replaceChildren(safe(fn, i)); }
      });
    }
    function buildTabs() {
      body.replaceChildren(wake);
      const bar = el('div', undefined, 'wtabs', { role: 'tablist', 'aria-label': t('w3_sections') }), wrap = el('div');
      TABS.forEach(([id, key]) => {
        const b = el('button', t(key), 'wtab', { role: 'tab', id: 'w3tab-' + id, 'aria-controls': 'w3pane-' + id }); b.type = 'button'; b.onclick = () => showTab(id);
        b.onkeydown = e => { const ids = TABS.map(x => x[0]), n = ids.indexOf(id), rtl = LANGS[S.lang].dir === 'rtl', d = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0; if (!d) return; e.preventDefault(); const nx = ids[(n + d + ids.length) % ids.length]; showTab(nx); btns[nx].focus(); };
        const p = el('div', undefined, 'wpane', { role: 'tabpanel', id: 'w3pane-' + id, 'aria-labelledby': 'w3tab-' + id }); btns[id] = b; panes[id] = p; bar.append(b); wrap.append(p);
      });
      body.append(bar, wrap); showTab('add');
    }

    // ----- add funds: sandbox deposit and deposit intent, with safe idempotency -----
    function addPane() {
      const pane = el('div'), pend = M.createPendingStore((() => { try { return window.sessionStorage; } catch (_) { return null; } })());
      const owner = ctx.owner, intents = { deposit: M.createIntent(pend, owner, 'deposit'), intent: M.createIntent(pend, owner, 'intent') };
      const PATH = { deposit: '/api/wallet/me/sandbox-deposit', intent: '/api/wallet/me/deposit-intents' }, reloaded = { deposit: intents.deposit.unresolved, intent: intents.intent.unresolved }; // reloaded: a request left over from before a page reload
      const sd = ctx.limits && ctx.limits.sandboxSelfDeposit ? ctx.limits.sandboxSelfDeposit : {}, maxReq = M.money(sd.maxPerRequestToman) ? sd.maxPerRequestToman : M.MAX_TX;
      const off = sd.enabled === false || (ctx.wallet && ctx.wallet.status !== 'active');
      const form = el('form', undefined, 'panel w3-form'); form.noValidate = true;
      const amt = el('input', undefined, undefined, { type: 'text', inputmode: 'numeric', autocomplete: 'off', dir: 'ltr', id: 'w3-amount', 'aria-describedby': 'w3-amt-err w3-amt-hint w3-amt-prev', placeholder: '50000' });
      const err = el('p', '', 'err', { id: 'w3-amt-err', role: 'alert' }), prev = el('p', '', 'muted', { id: 'w3-amt-prev', 'aria-live': 'polite' });
      const hint = el('small', t('w3_amountHint'), 'muted', { id: 'w3-amt-hint' }), lim = el('p', '', 'muted w3-limits');
      if (M.money(sd.maxPerRequestToman) && M.money(sd.dailyToman)) lim.textContent = tf('w3_limitsInfo', { max: fmt(sd.maxPerRequestToman), daily: fmt(sd.dailyToman) });
      const quick = el('div', undefined, 'w3-quick', { role: 'group', 'aria-label': t('w3_quick') });
      [10000, 50000, 100000, 500000].filter(v => v <= maxReq).forEach(v => { const b = el('button', undefined, 'ghost2 w3-q', { 'data-amount': String(v) }); b.type = 'button'; b.append(ltr(fmt(v))); b.onclick = () => { amt.value = String(v); amt.dispatchEvent(new Event('input')); amt.focus(); }; quick.append(b); });
      const go = el('button', t('w3_btnDeposit'), 'cta', { id: 'w3-go-deposit' }), goIntent = el('button', t('w3_btnIntent'), 'ghost2 w3-go-intent', { id: 'w3-go-intent' }); go.type = goIntent.type = 'submit'; goIntent.type = 'button';
      const status = el('div', undefined, 'w3-status', { 'aria-live': 'polite', role: 'status' }), result = el('div', undefined, 'w3-result'), recover = el('div', undefined, 'w3-recover');
      const lab = el('label', t('w3_amount')); lab.htmlFor = 'w3-amount';
      const note = el('p', t('w3_intentNote'), 'muted');
      form.append(el('h2', t('w3_addTitle')), el('p', t('w3_addNote'), 'note'), lab, amt, hint, prev, err, lim, quick, go, goIntent, note, status, recover);
      if (off) { amt.disabled = go.disabled = goIntent.disabled = true; form.append(el('p', ctx.wallet && ctx.wallet.status !== 'active' ? t('w3_st_' + (M.WALLET_STATUSES.includes(ctx.wallet.status) ? ctx.wallet.status : 'unknown')) : t('w3_selfDepositOff'), 'note warn', { role: 'status' })); }
      let inFlight = false, confirming = false, countdown = 0;
      const lockedKind = () => (intents.deposit.unresolved ? 'deposit' : intents.intent.unresolved ? 'intent' : '');
      const setBusy = b => { inFlight = b; form.setAttribute('aria-busy', String(b)); go.disabled = goIntent.disabled = b || off || !!lockedKind() || countdown > 0; amt.disabled = b || off || !!lockedKind(); quick.querySelectorAll('button').forEach(x => { x.disabled = b || off || !!lockedKind(); }); };
      const say = (txt, cls) => status.replaceChildren(txt ? el('p', txt, cls || 'muted') : document.createTextNode(''));
      function checkInput() {
        const r = M.parseAmount(amt.value, { max: M.MAX_TX }); err.textContent = ''; prev.textContent = ''; amt.removeAttribute('aria-invalid');
        if (r.ok) { prev.textContent = fmt(r.value) + ' ' + t('w3_toman'); if (r.value > maxReq) { err.textContent = tf('w3_f_over_limit', { max: fmt(maxReq) }); amt.setAttribute('aria-invalid', 'true'); return null; } return r.value; }
        if (r.code !== 'empty') { err.textContent = fieldMsg(r.code); amt.setAttribute('aria-invalid', 'true'); }
        return null;
      }
      amt.oninput = () => { if (!inFlight) checkInput(); };
      function paintRecover() {
        recover.replaceChildren(); const k = lockedKind(); setBusy(inFlight); if (!k) return;
        const cur = intents[k].current, p = el('section', undefined, 'w3-recover-box note warn', { role: 'alert' });
        if (cur && cur.body && M.money(cur.body.amountToman)) { amt.value = String(cur.body.amountToman); prev.textContent = fmt(cur.body.amountToman) + ' ' + t('w3_toman'); }
        if (reloaded[k]) p.append(el('p', t('w3_resumed')));
        p.append(el('p', t('w3_unresolved')));
        const row = el('div', undefined, 'navrow'), retry = el('button', t('w3_retrySame'), 'cta', { id: 'w3-retry-same' }), chk = el('button', t('w3_checkHistory'), 'ghost2', { id: 'w3-check' }), nw = el('button', t('w3_startNew'), 'ghost2', { id: 'w3-start-new' });
        retry.type = chk.type = nw.type = 'button';
        retry.onclick = () => { if (!inFlight && cur) submit(k, cur.body.amountToman, true); };
        chk.onclick = async () => { chk.disabled = true; await refresh(); historyReset(); chk.disabled = false; say(t('w3_updatedAt') + ': ' + fmtDate(new Date().toISOString()), 'muted'); };
        nw.onclick = async () => { const yes = await confirmDialog({ title: t('w3_startNew'), text: t('w3_startNewWarn'), focus: 'cancel' }); if (!yes) return; intents[k].abandon(); amt.value = ''; checkInput(); say(''); paintRecover(); };
        row.append(retry, chk, nw); p.append(row); recover.append(p);
      }
      async function submit(kind, amount, skipConfirm) {
        if (inFlight || off || confirming) return; // a second click while the dialog is open or the request runs does nothing
        const text = tf(kind === 'deposit' ? 'w3_confirmDeposit' : 'w3_confirmIntent', { amount: fmt(amount) });
        if (!skipConfirm) { confirming = true; let yes = false; try { yes = await confirmDialog({ title: t('w3_confirmTitle'), text, confirmLabel: t('w3_confirm'), cancelLabel: t('w3_cancel'), focus: 'confirm' }); } finally { confirming = false; } if (!yes || inFlight) return; }
        const body = { amountToman: amount, currency: M.CURRENCY }, ctl = intents[kind], key = ctl.keyFor(PATH[kind], body);
        result.replaceChildren(); err.textContent = ''; setBusy(true); say(t('w3_sending'));
        ctl.markUnresolved(PATH[kind], body); // remembered BEFORE sending: a reload during the request can still retry with this same key
        const res = await M.sendIdempotent((p, b) => Api.post(p, b, { onSlow }), PATH[kind], { amountToman: amount, currency: M.CURRENCY }, key, { delaysMs: Array.isArray(window.MI_W3_RETRY_DELAYS) ? window.MI_W3_RETRY_DELAYS : undefined, onAttempt: n => { if (n > 1 && stillHere()) say(tf('w3_retrying', { n: n - 1, max: 3 }), 'note'); } });
        if (!stillHere()) return;
        setBusy(false);
        if (res.outcome === 'success') {
          ctl.done(); say(''); amt.value = ''; prev.textContent = ''; const d = res.result.data || {};
          const w = M.readWallet(d); if (w) { ctx.wallet = w; ctx.fetchedAt = Date.now(); paintBalances(); }
          showReceipt(kind, d); await refresh(); historyReset(); paintRecover(); return;
        }
        if (res.outcome === 'unresolved') { ctl.markUnresolved(PATH[kind], body); say(''); paintRecover(); return; }
        ctl.settle(); setBusy(false); // definitely not processed: nothing pending any more, so the form is editable again
        if (res.outcome === 'session') { say(''); return; } // api.js already fired mi-session-ended
        const e = res.result.error || {};
        if (res.outcome === 'new_key') { ctl.renewKey(); say(t('w3_keyReused'), 'err'); return; }
        if (res.outcome === 'rate_limited') { say(errMsg(e), 'err'); startCountdown(10); return; }
        const fe = e.fields && e.fields.amountToman; if (fe) { err.textContent = fieldMsg(fe); amt.setAttribute('aria-invalid', 'true'); }
        say(errMsg(e), 'err');
      }
      function startCountdown(sec) {
        countdown = sec; setBusy(false); const id = setInterval(() => { if (!stillHere()) { clearInterval(id); return; } countdown -= 1; if (countdown <= 0) { clearInterval(id); countdown = 0; say(''); } else say(tf('w3_rateWait', { n: countdown }), 'muted'); setBusy(false); }, 1000); timers.push(id);
      }
      function showReceipt(kind, d) {
        const r = el('section', undefined, 'panel w3-receipt', { role: 'status' }), tx = M.isObj(d.transaction) ? d.transaction : null, dl = el('dl', undefined, 'wdl');
        r.append(el('h3', t('w3_receipt'), 'wh3'));
        if (tx && M.money(tx.amountToman)) r.append(el('p', tf(kind === 'deposit' ? 'w3_okDeposit' : 'w3_okIntent', { amount: fmt(tx.amountToman) }), 'positive'));
        if (d.idempotentReplay === true) r.append(el('p', t('w3_replay'), 'note'));
        if (tx) { dlAdd(dl, t('w3_txId'), ltr(String(tx.id || ''))); dlAdd(dl, t('w3_kind'), t(KINDKEY(tx.kind))); }
        const w = M.readWallet(d); if (w) { dlAdd(dl, t('w3_newBalance'), moneyNode(w.availableToman)); if (kind === 'intent') dlAdd(dl, t('w3_pendingAfter'), moneyNode(w.pendingToman)); }
        if (kind === 'intent' && M.isObj(d.intent) && typeof d.intent.id === 'string') dlAdd(dl, t('w3_intentId'), ltr(d.intent.id));
        if (kind === 'intent' && M.isObj(d.intent)) dlAdd(dl, t('w3_intentStatus'), el('span', t('w3_is_' + (M.INTENT_STATUSES.includes(d.intent.status) ? d.intent.status : 'unknown')), 'wst wst-pending'));
        r.append(dl); result.replaceChildren(r);
      }
      form.onsubmit = e => { e.preventDefault(); const v = checkInput(); if (v === null) { if (!err.textContent) err.textContent = t('w3_f_empty'); amt.focus(); return; } submit('deposit', v); };
      goIntent.onclick = () => { const v = checkInput(); if (v === null) { if (!err.textContent) err.textContent = t('w3_f_empty'); amt.focus(); return; } submit('intent', v); };
      pane.append(form, result); paintRecover(); setBusy(false);
      return pane;
    }

    // ----- history: pages of 25 (before = nextBefore), client-side filters, detail view -----
    const H = { items: [], next: null, loaded: false, loading: false, error: null, seq: 0, f: { kind: '', dir: '', from: '', to: '' }, ui: null };
    function historyReset() { H.items = []; H.next = null; H.loaded = false; H.error = null; H.seq++; if (H.ui && H.ui.isConnected) H.ui.load(); }
    async function historyLoad(more) {
      if (H.loading && more) return; H.loading = true; H.error = null; const my = ++H.seq; if (H.ui) H.ui.paint();
      const q = '?limit=25' + (more && M.validBefore(H.next) ? '&before=' + H.next : '');
      const r = await Api.get('/api/wallet/me/transactions' + q, { onSlow });
      if (!stillHere() || my !== H.seq) return; // a newer request replaced this one
      H.loading = false;
      if (!r.ok) { if (r.error.code === 'SESSION_INVALID') { gate(t('w3_sessionEnded')); return; } H.error = r.error; if (H.ui) H.ui.paint(); return; }
      const d = r.data;
      if (!d || !Array.isArray(d.transactions)) { H.error = { code: 'INTERNAL_ERROR' }; if (H.ui) H.ui.paint(); return; }
      H.items = more ? M.mergePage(H.items, d.transactions) : M.mergePage([], d.transactions);
      H.next = M.validBefore(d.nextBefore) ? d.nextBefore : null; H.loaded = true; if (H.ui) H.ui.paint();
    }
    function txRow(tx) {
      const row = el('article', undefined, 'w3-tx', { 'data-tx-id': String(tx.id || ''), 'data-kind': String(tx.kind || '') }), hl = M.headline(tx), dir = hl.value > 0 ? 'in' : hl.value < 0 ? 'out' : 'none';
      const head = el('div', undefined, 'w3-tx-head'), amt = el('strong', undefined, 'w3-tx-amt w3-' + dir);
      amt.append(el('span', dir === 'in' ? '\u25B2 ' : dir === 'out' ? '\u25BC ' : '\u25CF ', 'w3-arrow', { 'aria-hidden': 'true' }), ltr(signed(hl.value)), ' ', unit());
      head.append(el('span', t(KINDKEY(tx.kind)), 'w3-tx-kind'), amt); row.append(head);
      const sub = el('div', undefined, 'w3-tx-sub muted');
      sub.append(fmtDate(tx.createdAt)); if (hl.bucket !== 'availableToman') sub.append(' · ' + t('w3_bucket_' + hl.bucket));
      if (tx.reference && tx.reference.id) sub.append(' · ', ltr(String(tx.reference.type) + ': ' + String(tx.reference.id)));
      row.append(sub);
      if (tx.balanceAfter && M.money(tx.balanceAfter.availableToman)) { const b = el('div', undefined, 'w3-tx-bal muted'); b.append(t('w3_balAfter') + ': ', moneyNode(tx.balanceAfter.availableToman)); row.append(b); }
      const d = el('button', t('w3_details'), 'ghost2 w3-detail-btn'); d.type = 'button'; d.onclick = () => showDetail(String(tx.id), d); row.append(d);
      return row;
    }
    function detailView(tx) {
      const v = el('section', undefined, 'panel w3-detail', { 'aria-label': t('w3_txDetail') }), dl = el('dl', undefined, 'wdl');
      v.append(el('h3', t('w3_txDetail'), 'wh3'));
      dlAdd(dl, t('w3_txId'), ltr(String(tx.id))); dlAdd(dl, t('w3_seq'), ltr(String(tx.seq))); dlAdd(dl, t('w3_kind'), t(KINDKEY(tx.kind)));
      dlAdd(dl, t('w3_amountCol'), moneyNode(tx.amountToman)); dlAdd(dl, t('w3_date'), fmtDate(tx.createdAt));
      const eff = tx.effect || {}, ef = el('span', undefined, 'w3-eff'); ['availableToman', 'reservedToman', 'pendingToman'].forEach(b => { if (M.money(eff[b])) { const s = el('span', undefined, 'w3-eff-i'); s.append(t('w3_bucket_' + b) + ': ', ltr(signed(eff[b]))); ef.append(s); } });
      dlAdd(dl, t('w3_effect'), ef);
      const ba = tx.balanceAfter || {}, bf = el('span', undefined, 'w3-eff'); ['availableToman', 'reservedToman', 'pendingToman'].forEach(b => { if (M.money(ba[b])) { const s = el('span', undefined, 'w3-eff-i'); s.append(t('w3_bucket_' + b) + ': ', moneyNode(ba[b])); bf.append(s); } });
      dlAdd(dl, t('w3_balAfter'), bf);
      dlAdd(dl, t('w3_ref'), tx.reference && tx.reference.id ? ltr(String(tx.reference.type) + ': ' + String(tx.reference.id)) : t('w3_noRef'));
      if (tx.description) dlAdd(dl, t('w3_desc'), String(tx.description));
      if (tx.reservationId) dlAdd(dl, t('w3_resId'), ltr(String(tx.reservationId)));
      if (tx.relatedTransactionId) dlAdd(dl, t('w3_related'), ltr(String(tx.relatedTransactionId)));
      dlAdd(dl, t('w3_envCol'), t('w3_sandbox'));
      v.append(dl); return v;
    }
    async function showDetail(id, opener) {
      const ui = H.ui; if (!ui) return; ui.detail.replaceChildren(el('p', t('w3_loading'), 'muted', { role: 'status' })); ui.list.hidden = true; ui.detail.hidden = false;
      const r = await Api.get('/api/wallet/me/transactions/' + encodeURIComponent(id), { onSlow });
      if (!stillHere()) return;
      const back = el('button', t('w3_back'), 'ghost2 w3-back-btn'); back.type = 'button';
      back.onclick = () => { ui.detail.hidden = true; ui.list.hidden = false; try { if (opener && opener.isConnected) opener.focus(); } catch (_) { /* ignore */ } };
      if (!r.ok) { if (r.error.code === 'SESSION_INVALID') { gate(t('w3_sessionEnded')); return; } ui.detail.replaceChildren(el('p', errMsg(r.error), 'err', { role: 'alert' }), back); back.focus(); return; }
      const tx = r.data && r.data.transaction;
      ui.detail.replaceChildren(M.isObj(tx) ? detailView(tx) : el('p', t('w3_e_generic'), 'err', { role: 'alert' }), back); back.focus();
    }
    function historyPane() {
      const pane = el('div'), list = el('div', undefined, 'w3-list'), detail = el('div', undefined, 'w3-detail-wrap'), filters = el('section', undefined, 'panel wfilters w3-filters'), listWrap = el('div', undefined, 'w3-hist-main');
      detail.hidden = true;
      const selKind = el('select', undefined, undefined, { id: 'w3-f-kind' }), selDir = el('select', undefined, undefined, { id: 'w3-f-dir' }), d1 = el('input', undefined, undefined, { type: 'date', id: 'w3-f-from' }), d2 = el('input', undefined, undefined, { type: 'date', id: 'w3-f-to' });
      const opt = (sel, v, label) => { const o = el('option', label); o.value = v; sel.append(o); };
      opt(selKind, '', t('w3_all')); M.KINDS.forEach(k => opt(selKind, k, t('w3_k_' + k))); opt(selDir, '', t('w3_all')); opt(selDir, 'in', t('w3_dirIn')); opt(selDir, 'out', t('w3_dirOut'));
      const fld = (id, label, c) => { const d = el('div', undefined, 'field'), l = el('label', label); l.htmlFor = id; d.append(l, c); return d; };
      const reset = el('button', t('w3_fReset'), 'ghost2'); reset.type = 'button';
      filters.append(fld('w3-f-kind', t('w3_fKind'), selKind), fld('w3-f-dir', t('w3_fDir'), selDir), fld('w3-f-from', t('w3_fFrom'), d1), fld('w3-f-to', t('w3_fTo'), d2), reset);
      const count = el('p', '', 'muted', { 'aria-live': 'polite', id: 'w3-count' }), more = el('button', t('w3_loadMore'), 'ghost2', { id: 'w3-more' }); more.type = 'button';
      const msg = el('div', undefined, undefined, { 'aria-live': 'polite' });
      const bind = (n, k) => { n.onchange = () => { H.f[k] = n.value; paint(); }; };
      bind(selKind, 'kind'); bind(selDir, 'dir'); bind(d1, 'from'); bind(d2, 'to');
      reset.onclick = () => { H.f = { kind: '', dir: '', from: '', to: '' }; selKind.value = selDir.value = d1.value = d2.value = ''; paint(); };
      const rf = el('button', t('w3_refresh'), 'ghost2'); rf.type = 'button'; rf.onclick = () => { historyReset(); };
      function paint() {
        selKind.value = H.f.kind; selDir.value = H.f.dir; d1.value = H.f.from; d2.value = H.f.to;
        list.replaceChildren(); msg.replaceChildren(); more.hidden = true;
        if (H.loading && !H.items.length) { msg.append(el('p', t('w3_loading'), 'muted', { role: 'status' })); count.textContent = ''; return; }
        if (H.error) { const p = el('p', errMsg(H.error), 'err', { role: 'alert' }), rb = el('button', t('w3_retry'), 'ghost2'); rb.type = 'button'; rb.onclick = () => historyLoad(H.items.length > 0); msg.append(p, rb); }
        if (!H.loaded && !H.error) return;
        const shown = M.filterTx(H.items, H.f); count.textContent = tf('w3_showing', { shown: String(shown.length), loaded: String(H.items.length) });
        if (!H.items.length && !H.error) list.append(el('p', t('w3_noTx'), 'muted empty'));
        else if (!shown.length) list.append(el('p', t('w3_noMatch'), 'muted empty'));
        shown.forEach(tx => list.append(safe(() => txRow(tx), 'txRow')));
        if (H.next !== null) { more.hidden = false; more.disabled = H.loading; more.textContent = t(H.loading ? 'w3_loadingMore' : 'w3_loadMore'); } else if (H.items.length) list.append(el('p', t('w3_endList'), 'muted empty'));
      }
      more.onclick = () => historyLoad(true);
      H.ui = { paint, list: listWrap, detail, load: () => historyLoad(false), get isConnected() { return pane.isConnected; } };
      listWrap.append(el('p', t('w3_filterNote'), 'note'), filters, rf, count, msg, list, more);
      pane.append(el('h2', t('w3_histTitle')), listWrap, detail);
      historyLoad(false);
      return pane;
    }

    // ----- active reservations -----
    function reservationsPane() {
      const pane = el('div'), list = el('div', undefined, 'w3-list'), msg = el('div', undefined, undefined, { 'aria-live': 'polite' }), rf = el('button', t('w3_refresh'), 'ghost2'); rf.type = 'button';
      let seq = 0;
      async function load() {
        const my = ++seq; list.replaceChildren(); msg.replaceChildren(el('p', t('w3_loading'), 'muted', { role: 'status' }));
        const r = await Api.get('/api/wallet/me/reservations', { onSlow });
        if (!stillHere() || my !== seq) return; msg.replaceChildren();
        if (!r.ok) { if (r.error.code === 'SESSION_INVALID') { gate(t('w3_sessionEnded')); return; } msg.append(el('p', errMsg(r.error), 'err', { role: 'alert' })); return; }
        const items = r.data && Array.isArray(r.data.reservations) ? r.data.reservations : null;
        if (!items) { msg.append(el('p', t('w3_e_generic'), 'err', { role: 'alert' })); return; }
        if (!items.length) { list.append(el('p', t('w3_noRes'), 'muted empty')); return; }
        items.forEach(x => list.append(safe(() => resCard(x), 'resCard')));
      }
      function resCard(x) {
        const c = el('article', undefined, 'w3-res', { 'data-res-id': String(x.id || '') }), dl = el('dl', undefined, 'wdl'), st = M.RESERVATION_STATUSES.includes(x.status) ? x.status : 'unknown';
        c.append(el('h3', t('w3_resAmount'), 'wh3')); const big = el('p', undefined, 'w3-bal-v'); big.append(moneyNode(x.amountToman)); c.append(big);
        dlAdd(dl, t('w3_resRemaining'), moneyNode(x.remainingToman)); dlAdd(dl, t('w3_resCaptured'), moneyNode(x.capturedToman)); dlAdd(dl, t('w3_resReleased'), moneyNode(x.releasedToman));
        dlAdd(dl, t('w3_resStatus'), el('span', t('w3_rs_' + st), 'wst wst-pending'));
        dlAdd(dl, t('w3_ref'), x.reference && x.reference.id ? ltr(String(x.reference.type) + ': ' + String(x.reference.id)) : t('w3_noRef'));
        if (x.expiresAt) { const past = Date.parse(x.expiresAt) < Date.now(); dlAdd(dl, t('w3_expires'), fmtDate(x.expiresAt) + (past ? ' — ' + t('w3_expiredAlready') : '')); } else dlAdd(dl, t('w3_expires'), t('w3_noExpiry'));
        dlAdd(dl, t('w3_date'), fmtDate(x.createdAt)); c.append(dl); return c;
      }
      rf.onclick = load; pane.append(el('h2', t('w3_resTitle')), el('p', t('w3_resNote'), 'note'), rf, msg, list); load();
      return pane;
    }

    // ----- payment methods (future). Nothing here sends data anywhere. -----
    function payPane() {
      const pane = el('div'), line = el('p', '', 'muted', { id: 'w3-provider-line' });
      pane.append(el('h2', t('w3_payTitle')), el('p', t('w3_payNote'), 'note warn'), line);
      const grid = el('div', undefined, 'w3-pms');
      [['sandbox', 'w3_ps_available', 'available'], ['cards', 'w3_ps_notConnected', 'off'], ['tomancash', 'w3_ps_notConnected', 'off'], ['bank', 'w3_ps_planned', 'off']].forEach(([id, st, cls]) => {
        const c = el('article', undefined, 'w3-pm w3-pm-' + cls, { 'data-method': id, 'aria-disabled': cls === 'off' ? 'true' : 'false' });
        c.append(el('h3', t('w3_pm_' + id), 'wh3'), el('span', t(st), 'wpmst wpmst-' + (cls === 'off' ? 'not_connected' : 'available')), el('p', t('w3_pm_' + id + '_d'), 'muted')); grid.append(c);
      });
      pane.append(grid);
      const paintHealth = () => { const h = ctx.health; if (h && typeof h.paymentProvider === 'string') line.textContent = tf('w3_providerLine', { provider: h.paymentProvider, env: String(h.environment || '') }); };
      paintHealth();
      return pane;
    }

    // ----- start -----
    async function start() {
      if (!Api.token.get()) { gate(); return; }
      paintTop(); balBox.replaceChildren(); body.replaceChildren(el('p', t('w3_loading'), 'muted', { role: 'status' }), wake);
      const r = await Api.get('/api/wallet/me', { onSlow });
      if (!stillHere()) return;
      if (!r.ok) { if (r.error.code === 'SESSION_INVALID') { gate(t('w3_sessionEnded')); return; } loadError(r.error); return; }
      const w = M.readWallet(r.data); if (!w) { loadError({ code: 'INTERNAL_ERROR' }); return; }
      ctx.wallet = w; ctx.limits = M.isObj(r.data.limits) ? r.data.limits : null; ctx.notice = typeof r.data.notice === 'string' ? r.data.notice : ''; ctx.fetchedAt = Date.now(); ctx.owner = String(w.customerNo || 'anon').replace(/[^A-Za-z0-9_-]/g, '');
      paintBalances(); buildTabs();
      Api.get('/api/health/wallet', { auth: false, retries: 0, timeout: 15000 }).then(h => { if (stillHere() && h.ok && M.isObj(h.data)) { ctx.health = h.data; const l = box.querySelector('#w3-provider-line'); if (l && typeof h.data.paymentProvider === 'string') l.textContent = tf('w3_providerLine', { provider: h.data.paymentProvider, env: String(h.data.environment || '') }); } });
    }
    start();
    return () => { alive = false; timers.forEach(clearInterval); listeners.forEach(f => f()); H.ui = null; };
  }

  window.WalletMe = { mount, confirmDialog, errMsg };
})();
