'use strict';
// Stage 3C M3 UI: the redesigned customer homepage.
// How it plugs in (no edit to js/views.js or js/app.js is needed): this file loads AFTER js/views.js and BEFORE js/app.js and
// replaces Views.home. If anything in the new page throws, the ORIGINAL home view is rendered instead, so a visitor never sees a blank page.
// Nothing here talks to a server, creates a booking or moves money: every card is a plain link to an existing page.
(function () {
  const V = window.Views; if (!V || !window.UI || !window.MI || !window.HomeClock) return; // missing dependency: leave the classic home untouched
  const { S, LANGS, t, el, svg } = UI, HC = HomeClock, CFG = window.MI_HOME_CONFIG || {}, original = V.home;
  const ALIAS = CFG.showProviderNames !== true, route = h => (ALIAS ? h.replace(/^#\/s\/snapp$/, '#/s/taxi') : h); // public form of the taxi route (see js/mi-identity.js)
  const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? '' : vars[k]));
  const link = (href, cls) => { const a = el('a', undefined, cls); a.href = href; return a; };
  const chip = (key, extra) => el('span', t(key), 'hm-chip' + (extra ? ' ' + extra : ''));
  const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };

  // ---------- services: only links to pages that already exist ----------
  const TIER1 = [
    { id: 'flight', href: '#/s/flight', icon: 'flight', name: () => t('svc').flight, desc: 'h_dFlight', st: 'h_stDemo', feat: true },
    { id: 'hotel', href: '#/s/hotel', icon: 'hotel', name: () => t('svc').hotel, desc: 'h_dHotel', st: 'h_stDemo' },
    { id: 'taxi', href: route('#/s/snapp'), icon: 'snapp', name: () => t('h_taxi'), desc: 'h_dTaxi', st: 'h_stDemo' },
    { id: 'topup', href: '#/s/topup', icon: 'topup', name: () => t('svc').topup, desc: 'h_dTopup', st: 'h_stDemo' }
  ];
  const TIER2 = [
    { id: 'wallet', href: '#/s/wallet', icon: 'wallet', name: () => t('svc').wallet, desc: 'h_dWallet', st: 'h_stSandbox' },
    { id: 'bookings', href: '#/bookings', icon: 'bookings', name: () => t('nav_bookings'), desc: 'h_dBookings', st: 'h_stDemo' },
    { id: 'offers', href: '#/offers', icon: 'offers', name: () => t('nav_offers'), desc: 'h_dOffers', st: 'h_stDemo' },
    { id: 'support', href: '#/profile', icon: 'help', name: () => t('svc').help, desc: 'h_dSupport', st: 'h_stDemo' }
  ];
  const ICON = k => { const w = el('span', undefined, 'hm-ico'); w.append(svg(k)); return w; };
  const bigCard = s => { const li = el('li'), a = link(s.href, 'hm-svc' + (s.feat ? ' feat' : '')); a.dataset.svc = s.id; a.append(ICON(s.icon), el('b', s.name()), el('span', t(s.desc), 'd'), chip(s.st)); li.append(a); return li; };
  const miniCard = s => { const li = el('li'), a = link(s.href, 'hm-mini'), tx = el('span', undefined, 't'); a.dataset.svc = s.id; tx.append(el('b', s.name()), el('span', t(s.desc), 'd')); a.append(ICON(s.icon), tx); li.append(a); return li; };
  const list = (cls, items, f) => { const u = el('ul', undefined, cls); items.forEach(i => u.append(f(i))); return u; };

  // ---------- hero photo: hosted files -> lite data-URI copy -> vector illustration ----------
  const saveData = () => { try { const c = navigator.connection; return !!(c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))); } catch (_) { return false; } };
  const SIZES = '(min-width:1100px) 1064px, calc(100vw - 36px)'; // the hero is at most 1064 px wide and 100vw minus the page margins below that
  function buildPicture(P, constrained) {
    // Data-saving / 2G: only the smallest file. The photo is still shown (it is the hero), just at the lowest cost.
    const widths = constrained ? [Math.min.apply(null, P.widths)] : P.widths.slice().sort((a, b) => a - b);
    const set = ext => widths.map(w => P.base + '-' + w + '.' + ext + ' ' + w + 'w').join(', ');
    const pic = el('picture', undefined, 'hm-photo');
    P.formats.filter(f => f !== 'jpg' && f !== 'jpeg').forEach(f => { const o = el('source'); o.type = 'image/' + f; o.srcset = set(f); o.sizes = SIZES; pic.append(o); });
    const img = el('img', undefined, 'hm-img'); img.alt = t('h_photoAlt'); img.decoding = 'async'; img.setAttribute('fetchpriority', 'high'); img.width = P.width; img.height = P.height;
    img.sizes = SIZES; img.srcset = set('jpg'); img.src = P.base + '-' + widths[Math.min(1, widths.length - 1)] + '.jpg';
    if (P.focus) pic.style.setProperty('--hm-focus', P.focus);
    pic.append(img); return pic;
  }
  // "Photo: {work} by {author}, licensed {license}." where the three placeholders become links. bdi keeps Latin names intact inside Arabic/Persian text.
  function credit(P) {
    const box = el('p', undefined, 'hm-credit'), part = (text, href) => { const b = el('bdi', text); if (!href) return b; const a = el('a'); a.href = href; a.rel = 'noopener noreferrer'; a.target = '_blank'; a.append(b); return a; };
    const map = { work: part(P.title, P.sourceUrl), author: part(P.author, P.authorUrl), license: part(P.license, P.licenseUrl) };
    t('h_photoCredit').split(/(\{\w+\})/).forEach(seg => { const m = /^\{(\w+)\}$/.exec(seg); if (!m) { if (seg) box.append(document.createTextNode(seg)); } else if (map[m[1]]) box.append(map[m[1]]); });
    return box;
  }

  // ---------- flags: js/home-flags.js (20 KB) loads AFTER the hero so it never delays first paint; the 36x27 slot is reserved meanwhile ----------
  const flagQueue = []; let flagsAsked = false;
  function flag(code) {
    const i = el('img', undefined, 'hm-flag'); i.alt = ''; i.width = 36; i.height = 27; i.decoding = 'async'; i.setAttribute('aria-hidden', 'true'); i.dataset.flag = code;
    const set = () => { i.src = HomeFlags.url(code); };
    if (window.HomeFlags) set();
    else {
      flagQueue.push(set);
      if (!flagsAsked) { flagsAsked = true; const s = document.createElement('script'); s.src = 'js/home-flags.js'; s.async = true; s.onload = () => flagQueue.splice(0).forEach(f => f()); document.head.append(s); } // decorative: if it fails the city names still say everything
    }
    return i;
  }

  // ---------- clocks ----------
  function clockCard(c) {
    const a = el('article', undefined, 'hm-clock'), top = el('div', undefined, 'hm-clock-top'), nm = el('div'), time = el('div', undefined, 'hm-time', { role: 'timer', 'aria-live': 'off' });
    const u = () => el('span', '', 'u'), colon = () => el('span', ':', 'c', { 'aria-hidden': 'true' }), hh = u(), mm = u(), ss = u();
    nm.append(el('span', t(c.city), 'hm-city'), el('span', t(c.country), 'hm-country')); top.append(flag(c.flag), nm);
    time.append(hh, colon(), mm, colon(), ss);
    const date = el('span', '', 'date'), off = el('span', '', 'off', { title: c.zone }); // title shows the IANA zone name on hover
    a.dataset.zone = c.zone; a.append(top, time, el('div', undefined, 'hm-meta')); a.lastChild.append(date, off);
    return { root: a, hh, mm, ss, date, off, zone: c.zone, last: { h: null, m: null, s: null, min: -1 } };
  }
  function clocks() {
    const defs = [{ zone: HC.ZONES.baghdad, city: 'h_baghdad', country: 'h_iraq', flag: 'iq' }, { zone: HC.ZONES.tehran, city: 'h_tehran', country: 'h_iran', flag: 'ir' }];
    const box = el('div', undefined, 'hm-clocks', { role: 'group', 'aria-label': t('h_clocksLabel') }), cards = defs.map(clockCard), diff = el('p', '', 'hm-diff');
    cards.forEach(c => box.append(c.root)); box.append(diff);
    const loc = () => LANGS[S.lang].loc;
    function paint(now) {
      for (const c of cards) {
        const p = HC.clockParts(c.zone, now, loc()), L = c.last;
        if (L.h !== p.hh) { c.hh.textContent = p.hh; L.h = p.hh; } if (L.m !== p.mm) { c.mm.textContent = p.mm; L.m = p.mm; } if (L.s !== p.ss) { c.ss.textContent = p.ss; L.s = p.ss; }
        const stamp = Math.floor(now.getTime() / 60000); // date line and offsets only need a refresh when the minute changes
        if (L.min !== stamp) { L.min = stamp; c.date.textContent = HC.dateText(c.zone, now, loc(), S.lang); c.off.textContent = HC.offsetLabel(HC.offsetMinutes(c.zone, now), loc()); }
      }
      const d = HC.diffMinutes(now); // computed from the two IANA zones every time, never typed in
      diff.textContent = d === 0 ? t('h_diffSame') : fill(t(d > 0 ? 'h_diffAhead' : 'h_diffBehind'), { d: HC.durationText(d, loc()) });
    }
    let timer = 0, ended = false;
    const end = () => { ended = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
    const fail = () => { end(); box.replaceChildren(el('p', t('h_clockFail'), 'hm-clock-fail', { role: 'status' })); };
    function loop() {
      if (ended) return; if (!box.isConnected) return end(); // the page changed (other route, or language switch re-rendered the home): stop quietly
      try { paint(new Date()); } catch (e) { return fail(); }
      timer = setTimeout(loop, HC.nextDelay(Date.now()));
    }
    function onVis() { clearTimeout(timer); if (!document.hidden && !ended) loop(); } // no ticking in a hidden tab; refresh the instant it is visible again
    try { paint(new Date()); } catch (e) { try { console.error('clock failed', e); } catch (_) { /* ignore */ } fail(); return box; }
    document.addEventListener('visibilitychange', onVis);
    timer = setTimeout(loop, HC.nextDelay(Date.now()));
    return box;
  }

  // ---------- sections ----------
  function hero() {
    const P = CFG.heroPhoto && CFG.heroPhoto.base ? CFG.heroPhoto : null;
    const h = el('section', undefined, 'hero hm-hero', { 'aria-labelledby': 'hmH1' }), media = el('div', undefined, 'hm-media'), inner = el('div', undefined, 'hm-hero-in');
    let creditEl = P ? credit(P) : null;
    h.append(media, inner);
    inner.append(el('h1', t('heroTitle'), undefined, { id: 'hmH1' }), el('p', t('heroText')));
    const showArt = () => { // last resort: the original vector illustration, no credit (it is not the photograph)
      h.dataset.mode = 'art'; h.dataset.photo = 'none'; media.replaceChildren(); const art = el('div', undefined, 'hm-art'); art.append(HomeArt.heroArt(t('h_artLabel'))); media.append(art);
      // A synchronous fallback runs before render() appends the credit.
      if (creditEl) { creditEl.remove(); creditEl = null; }
    };
    const lite = () => { // img/hero/* could not be fetched (for example the Render allowlist): load the ONE-file copy of the same photo
      const place = L => { if (!L || !L.src) return showArt(); /* may run before the hero is attached to the page (the head probe can finish first): placing into a detached node is harmless */ const pic = el('picture', undefined, 'hm-photo'), im = el('img', undefined, 'hm-img'); im.alt = t('h_photoAlt'); im.decoding = 'async'; im.width = L.width; im.height = L.height;
        if (P.focus) pic.style.setProperty('--hm-focus', P.focus); im.addEventListener('load', () => { pic.classList.add('is-loaded'); h.dataset.photo = 'lite'; }); im.addEventListener('error', showArt); im.src = L.src; pic.append(im); media.append(pic); };
      if (window.MI_HOME_PHOTO_LITE) return place(window.MI_HOME_PHOTO_LITE);
      const sc = window.MI_HOME_LITE_PENDING || document.createElement('script'); // the head probe may already be loading it
      // A settled preload cannot emit another load/error event for this hero.
      if (sc.dataset.loadState === 'failed' || sc.dataset.loadState === 'loaded') return showArt();
      sc.addEventListener('load', () => place(window.MI_HOME_PHOTO_LITE)); sc.addEventListener('error', showArt);
      if (!sc.parentNode) { sc.src = P.lite; sc.async = true; document.head.append(sc); }
    };
    if (!P) showArt();
    else {
      h.dataset.mode = 'photo'; h.dataset.photo = 'loading';
      if (P.lqip) { const q = el('div', undefined, 'hm-lqip'); q.style.backgroundImage = 'url("' + P.lqip + '")'; media.append(q); } // instant blurred preview of the same photo
      const constrained = saveData();
      if (window.MI_HOME_HOSTED === false && !constrained && P.lite) { lite(); return { node: h, credit: creditEl }; } // the head probe already learned that img/hero/* is not served here
      const pic = buildPicture(P, constrained), img = pic.lastChild; media.append(pic);
      img.addEventListener('load', () => { pic.classList.add('is-loaded'); h.dataset.photo = 'hosted'; });
      img.addEventListener('error', () => { pic.remove(); if (constrained || !P.lite) showArt(); else lite(); });
    }
    return { node: h, credit: creditEl };
  }
  function dock() { // clocks + call-to-action, overlapping the bottom edge of the hero on wide screens
    const d = el('div', undefined, 'hm-dock'), go = el('button', t('h_ctaBrowse'), 'hm-btn ghost', { type: 'button' }), fl = link('#/s/flight', 'hm-btn primary'), cta = el('div', undefined, 'hm-cta');
    fl.textContent = t('h_ctaFlights'); go.onclick = () => { const n = document.getElementById('hmCore'); if (n) n.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); };
    cta.append(fl, go); d.append(clocks(), cta); return d;
  }
  function core() {
    const s = el('section', undefined, 'hm-sec', { id: 'hmCore', 'aria-labelledby': 'hmCoreH' });
    s.append(el('h2', t('h_coreTitle'), undefined, { id: 'hmCoreH' }), el('p', t('h_coreSub'), 'hm-sub'), list('hm-grid4', TIER1, bigCard), el('h3', t('customer'), 'hm-h3'), list('hm-grid4 mini', TIER2, miniCard));
    return s;
  }
  function destinations() {
    const s = el('section', undefined, 'hm-sec', { 'aria-labelledby': 'hmDestH' }), u = el('ul', undefined, 'hm-dests');
    [[2, 'dome'], [3, 'tower'], [4, 'arch']].forEach(([i, m]) => { const li = el('li'), a = link('#/s/flight', 'hm-dest'); a.append(HomeArt.motif(m), el('strong', t('pl')[i]), chip('sample')); li.append(a); u.append(li); });
    s.append(el('h2', t('destTitle'), undefined, { id: 'hmDestH' }), u); return s;
  }
  function offers() {
    const s = el('section', undefined, 'hm-sec', { 'aria-labelledby': 'hmOffH' }), g = el('div', undefined, 'hm-offers');
    [['o3', route('#/s/snapp')], ['o1', '#/s/hotel'], ['o2', '#/s/flight']].forEach(([k, href]) => { const a = link(href, 'hm-offer'); a.append(el('b', t(k + 't')), el('span', t(k + 'd'))); g.append(a); });
    s.append(el('h2', t('h_offersTitle'), undefined, { id: 'hmOffH' }), g); return s;
  }
  function directory() { // every service of the original home, same groups, same links
    const s = el('section', undefined, 'hm-sec', { 'aria-labelledby': 'hmAllH' }); s.append(el('h2', t('h_allTitle'), undefined, { id: 'hmAllH' }));
    ['travel', 'digital', 'customer'].forEach(g => {
      const grid = el('div', undefined, 'hm-tiles');
      MI.SERVICES.filter(x => x.group === g).forEach(x => { const a = link(route(x.href || '#/s/' + x.id), 'hm-tile'); a.dataset.svc = ALIAS && x.id === 'snapp' ? 'taxi' : x.id; a.append(svg(x.id), el('span', t('svc')[x.id])); if (x.flow === 'info') a.append(chip('h_stPartner')); grid.append(a); });
      s.append(el('h3', t(g), 'hm-h3'), grid);
    });
    return s;
  }
  function providers() {
    if (CFG.showProviderSlots === false || !CFG.providers || !CFG.providers.length) return null;
    const s = el('section', undefined, 'hm-sec', { 'aria-labelledby': 'hmProvH' }), u = el('ul', undefined, 'hm-provs'), names = CFG.showProviderNames === true;
    CFG.providers.forEach(p => {
      const li = el('li', undefined, 'hm-prov'); li.dataset.provider = p.id;
      if (names && p.name) li.append(el('bdi', p.name), el('span', t(p.kind), 'k')); // only after official agreements are confirmed (config flag + name)
      else li.append(el('strong', t(p.kind), 'hm-prov-t'), el('span', t('h_provSlot'), 'k')); // default: generic category only, no company name anywhere
      li.append(chip('h_stPlanned', 'planned')); u.append(li); // status is always "not connected": no other wording exists on purpose
    });
    s.append(el('h2', t('h_partnersTitle'), undefined, { id: 'hmProvH' }), el('p', t('h_partnersNote'), 'hm-sub'), u); return s;
  }

  // Extension point for other work on the same codebase (for example a sign-in call-to-action): Home.register(() => Node | null).
  // The builder runs on every render, after the built-in sections. A builder that throws is skipped, never fatal.
  const extras = [];
  function render(root) {
    const wrap = el('div', undefined, 'hm'), hv = hero(), main = [hv.node, dock(), hv.credit, core(), destinations(), offers(), directory(), providers()];
    main.forEach(n => { if (n) wrap.append(n); });
    extras.forEach(f => { try { const n = f(); if (n instanceof Node) wrap.append(n); } catch (e) { try { console.error('Home extension failed', e); } catch (_) { /* ignore */ } } });
    root.append(wrap);
  }
  V.home = function (root) {
    try { render(root); } catch (e) { try { console.error('Homepage redesign failed; showing the classic home instead.', e); } catch (_) { /* ignore */ } root.replaceChildren(); if (original) original(root); }
  };
  window.Home = { render, original, saveData, buildPicture, TIER1, TIER2, register: f => { if (typeof f === 'function') extras.push(f); } };
})();
