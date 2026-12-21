'use strict';
(function () {
  const { t, num, el, svg, S, fmtDate } = UI;
  const STG = { created: 0, searching: 1, assigned: 2, arriving: 3, started: 4, completed: 5, cancelled: 6 };
  const noop = () => { };
  const tile = s => { const a = el('a', undefined, 'tile' + (s.id === 'snapp' ? ' feature' : '')); a.href = s.href || '#/s/' + s.id; a.append(svg(s.id), el('span', t('svc')[s.id])); return a; };
  const grid = g => { const d = el('div', undefined, 'grid'); MI.SERVICES.filter(s => s.group === g).forEach(s => d.append(tile(s))); return d; };
  const demoNote = txt => el('p', txt, 'note');
  const promo = (k, href) => { const a = el('a', undefined, 'promo'); a.href = href; a.append(el('strong', t(k + 't')), el('span', t(k + 'd'))); return a; };
  const rowsList = (items, f, emptyKey) => { const box = el('div', undefined, 'list'); if (!items.length) box.append(el('p', t(emptyKey), 'muted empty')); items.forEach(i => box.append(f(i))); return box; };
  const line = (a, b, c) => { const d = el('div', undefined, 'line'); d.append(el('span', a), el('strong', b)); if (c) d.append(el('small', c, 'muted')); return d; };

  function home(root) {
    const h = el('section', undefined, 'hero'); h.append(el('h1', t('heroTitle')), el('p', t('heroText')));
    const car = el('div', undefined, 'carousel'); [['o3', '#/s/snapp'], ['o1', '#/s/hotel'], ['o2', '#/s/flight']].forEach(([k, href]) => car.append(promo(k, href)));
    const ds = el('div', undefined, 'carousel'); [2, 3, 4].forEach((i, n) => { const a = el('a', undefined, 'dest d' + n); a.href = '#/s/flight'; a.append(el('strong', t('pl')[i]), el('small', t('sample'), 'badge')); ds.append(a); });
    root.append(h, car, el('h2', t('travel')), grid('travel'), el('h2', t('digital')), grid('digital'), el('h2', t('customer')), grid('customer'), el('h2', t('destTitle')), ds);
  }
  function notifications(root) { root.append(el('h1', t('nfTitle')), el('p', t('nfNote'), 'note')); t('nfItems').forEach(x => root.append(line(x, t('sample')))); }
  function offers(root) { root.append(el('h1', t('offersTitle')), el('p', t('o1d'), 'note'), promo('o1', '#/s/hotel'), promo('o2', '#/s/flight')); }

  function bookings(root) {
    root.append(el('h1', t('bookingsTitle')), el('p', t('histNote'), 'muted'));
    root.append(rowsList(P.store.bookings, b => line(b.ref + ' · ' + t('svc')[b.service] + ' · ' + fmtDate(b.at), b.pick ? num(b.pick.price) + ' ' + t('toman') : '', t('statusDemo')), 'noBookings'));
    root.append(el('h2', t('reqTitle')), rowsList(P.store.requests, r => line(r.ref + ' · ' + t('svc')[r.service], '', t('statusDemo')), 'noReq'));
    root.append(el('h2', t('rideHistory')), rowsList(P.store.rides, r => line(r.id + ' · ' + fmtDate(r.at), num(r.quote.price) + ' ' + t('toman'), t('tx_stages')[STG[r.status]]), 'noRides'));
  }

  // Legacy single-balance demo kept as a fallback if wallet.js fails to load.
  function legacyWallet(root) {
    const W = P.WALLET;
    const c = el('section', undefined, 'wcard'); c.append(el('small', t('wBalance')), el('p', num(W.balance) + ' ' + t('toman'), 'bal'));
    const sub = el('div', undefined, 'wsub'); sub.append(el('span', t('wAvail') + ': ' + num(W.available)), el('span', t('wPending') + ': ' + num(W.pending))); c.append(sub, el('small', t('balanceNote')));
    root.append(el('h1', t('svc').wallet), c, el('p', t('irrNote'), 'muted'));
    const acts = el('div', undefined, 'navrow'), hist = el('div');
    const paint = () => hist.replaceChildren(...P.store.activity.map(a => { const d = line(t('k_' + a.kind), (a.amount > 0 ? '+' : '') + num(a.amount), t('s_' + a.status)); return d; }));
    [['deposit', 'wDeposit'], ['transfer', 'wTransfer'], ['refund', 'wRefund']].forEach(([k, l]) => { const b = el('button', t(l), 'ghost2'); b.type = 'button'; b.onclick = () => { P.addSampleRequest(k); paint(); }; acts.append(b); });
    root.append(acts, el('p', t('wHint'), 'muted'), el('h2', t('wActivity')), hist); paint();
  }

  // V6 Stage 1: multi-currency wallet preview (see js/wallet.js). Falls back to the legacy demo if the module is missing.
  function ratesWallet(root) {
    if (!window.Wallet || !window.MIW) return legacyWallet(root);
    if (!root.querySelector('.svc-head')) root.append(el('h1', t('svc').wallet));
    return Wallet.run(root);
  }
  // Stage 3B Part 2: two SEPARATE areas under one navigation entry.
  //   "My wallet (toman)" = the real customer wallet (sandbox money, balances from the server: js/wallet-me.js)
  //   "Exchange rates"    = the Stage 2 rates / conversion preview, unchanged (js/wallet.js); its balances are demo examples
  // If wallet-me.js failed to load, the page behaves exactly as before (rates preview only).
  let walletTab = 'mine';
  function wallet(root) {
    if (!window.WalletMe || !window.MIWM) return ratesWallet(root);
    if (!root.querySelector('.svc-head')) root.append(el('h1', t('svc').wallet));
    const seg = el('div', undefined, 'w3-seg', { role: 'tablist', 'aria-label': t('w3_switchLabel') }), pane = el('div'), btn = {}; let stop = noop;
    const show = id => {
      try { stop(); } catch (e) { try { console.error('wallet cleanup failed', e); } catch (_) { /* ignore */ } } stop = noop; walletTab = id; pane.replaceChildren();
      Object.keys(btn).forEach(k => { btn[k].setAttribute('aria-selected', String(k === id)); btn[k].tabIndex = k === id ? 0 : -1; });
      try {
        if (id === 'mine') stop = WalletMe.mount(pane) || noop;
        else { pane.append(el('p', t('w3_rateSeparate'), 'note w3-rate-note')); stop = ratesWallet(pane) || noop; }
      } catch (e) { stop = noop; UI.showCrash(pane, e); }
    };
    [['mine', 'w3_tabMine'], ['rates', 'w3_tabRates']].forEach(([id, k]) => { const b = el('button', t(k), undefined, { role: 'tab', id: 'w3seg-' + id }); b.type = 'button'; b.onclick = () => show(id); btn[id] = b; seg.append(b); });
    root.append(seg, pane); show(walletTab === 'rates' ? 'rates' : 'mine');
    return () => { try { stop(); } catch (_) { /* ignore */ } stop = noop; };
  }

  const demoLabels = {
    demoAccountStatus: { ar: 'حساب تجريبي — لا يوجد دخول حقيقي', fa: 'حساب آزمایشی — ورود واقعی وجود ندارد', en: 'Demo account — no real sign-in' },
    demoSupportStatus: { ar: 'نموذج دعم تجريبي — لا تُرسل الرسالة إلى جهة خارجية', fa: 'فرم پشتیبانی آزمایشی — پیام به بیرون ارسال نمی\u200cشود', en: 'Demo support form — nothing is sent externally' },
  };
  function profile(root) {
    const notice = (key, label, cls) => el('p', t(key) + ' ' + demoLabels[label][S.lang], cls, { role: 'status' });
    root.append(el('h1', t('profileTitle')), notice('profileNote', 'demoAccountStatus', 'note'));
    if (window.Account) {
      Account.mount(root);
      const account = root.querySelector('.acct');
      if (account) {
        account.setAttribute('data-demo-group', 'account');
        account.setAttribute('aria-label', t('profileTitle'));
      }
    }
    root.append(el('h2', t('supportTitle')), notice('supportNote', 'demoSupportStatus', 'muted'));
    const f = el('form'), a = el('input'), m = el('input'), out = el('p', '', 'positive', { 'aria-live': 'polite' }); a.id = 'tk1'; m.id = 'tk2';
    const w = (id, lab, c) => { const d = el('div', undefined, 'field'), l = el('label', lab); l.htmlFor = id; d.append(l, c); return d; };
    const send = el('button', t('ticketSend'), 'cta'); send.type = 'submit'; f.append(w('tk1', t('ticketSubject'), a), w('tk2', t('ticketMsg'), m), send, out);
    f.onsubmit = e => { e.preventDefault(); if (!a.value.trim() || !m.value.trim()) { out.textContent = t('err_name'); out.className = 'err'; return; } P.store.tickets.unshift({ s: a.value, m: m.value }); out.className = 'positive'; out.textContent = t('ticketDone'); a.value = m.value = ''; };
    f.setAttribute('data-demo-group', 'support');
    f.setAttribute('aria-label', t('supportTitle'));
    root.append(f);
  }

  function service(root, id) {
    const s = MI.SERVICES.find(x => x.id === id); if (!s) { location.hash = '#/home'; return noop; }
    const head = el('div', undefined, 'svc-head'); head.append(svg(id), el('h1', t('svc')[id])); root.append(head);
    if (id === 'flight' && window.MiriFlights) MiriFlights.mount(root);   // R6.8: wallet-paid booking (Snapp Trip path; simulator on staging) when bookings are on
    if (id === 'hotel' && window.MiriHotels) MiriHotels.mount(root);
    if (id === 'topup' && window.MiriTelecom) MiriTelecom.mount(root);   // R7.0: real (sandbox) top-up + internet packages replace the demo   // R6.6: real catalogue (assisted requests) when the server provides it
    if (s.flow === 'travel' || s.flow === 'fin') { root.append(el('p', t('demo'), 'note')); if (t('finDesc')[id]) root.append(el('p', t('finDesc')[id], 'muted')); Wizard.run(root, id, s.flow); }
    else if (s.flow === 'taxi') return Taxi.run(root);
    else if (s.flow === 'wallet') return wallet(root) || noop;
    else if (s.flow === 'vpn') { if (window.MiriVpn) MiriVpn.render(root); else root.append(el('p', t('needPartner'), 'note')); }
    else if (s.flow === 'rates') root.append(el('p', t('ratesNote'), 'note'), el('p', t('irrNote'), 'muted'));
    else root.append(el('p', t('needPartner'), 'note'));
    return noop;
  }
  // E-mail links: #/verify/<token> and #/reset/<token> (the token stays in the hash, so it is never sent to any server by the browser).
  function verify(root) { root.append(el('h1', t('profileTitle'))); if (window.Account) Account.verify(root); else location.hash = '#/profile'; }
  function reset(root) { root.append(el('h1', t('profileTitle'))); if (window.Account) Account.reset(root); else location.hash = '#/profile'; }
  window.Views = { home, offers, notifications, bookings, wallet, profile, verify, reset, service };
})();
