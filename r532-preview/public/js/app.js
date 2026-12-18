'use strict';
// CP13 Concept C presentation layer. Opt-in only: append ?cp13=1 to preview.
// This file owns presentation components and scoped CSS only. It does not call APIs or alter route behavior.
(function () {
  const preview = new URLSearchParams(window.location.search).get('cp13') === '1';
  if (!preview) return;
  const T = window.T;
  if (!T || !window.Home || typeof window.Home.register !== 'function') return;
    const add = {
      cp13_preview: ['معاينة تصميم العميل', 'پیش‌نمایش طراحی مشتری', 'Customer design preview'],
      cp13_previewNote: ['تجربة محلية فقط؛ لا تغيير في الحجز أو الدفع أو الرصيد.', 'فقط برای بررسی محلی؛ بدون تغییر در رزرو، پرداخت یا موجودی.', 'Local review only; booking, payment and balance behavior are unchanged.'],
      cp13_quickStart: ['ابدأ من الخدمات الحالية', 'از خدمات موجود شروع کنید', 'Start with existing services'],
      cp13_flight: ['رحلات الطيران', 'پروازها', 'Flights'],
      cp13_hotel: ['الفنادق والإقامات', 'هتل‌ها و اقامتگاه‌ها', 'Hotels and stays'],
      cp13_surfaceNote: ['الألوان والبطاقات والعناصر قابلة لإعادة الاستخدام عبر صفحات العميل.', 'رنگ‌ها، کارت‌ها و اجزا در صفحات مشتری قابل استفادهٔ مجدد هستند.', 'Colors, cards and controls are reusable across customer pages.']
    };
    const order = { ar: 0, fa: 1, en: 2 };
    document.documentElement.setAttribute('data-cp13-preview', 'true');
  const COLORS = Object.freeze({ navy: '#102A43', ink2: '#1B3D5C', gold: '#DCAE3D', cream: '#F7F4EE', surface: '#FFFFFF', muted: '#66788A', line: '#DFE6EC', focus: '#0B78D0' });
  const lang = () => (window.UI && window.UI.S && window.UI.S.lang) || document.documentElement.lang || 'ar';
  const text = key => {
    const l = lang();
    if (add[key]) return add[key][order[l] ?? 2];
    return T[l] && typeof T[l][key] === 'string' ? T[l][key] : (T.en && T.en[key]) || key;
  };
  const node = (tag, className, value) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value !== undefined) el.textContent = value;
    return el;
  };
  const badge = value => node('span', 'cp13-badge', value);
  const action = (href, label, variant) => {
    const a = node('a', 'cp13-action ' + (variant || 'secondary'), label);
    a.href = href;
    return a;
  };

  function quickStart() {
    const section = node('section', 'cp13-quick-start hm-sec');
    section.setAttribute('aria-labelledby', 'cp13QuickTitle');
    const head = node('div', 'cp13-quick-head');
    const titleWrap = node('div');
    titleWrap.append(node('span', 'cp13-kicker', text('cp13_preview')), node('h2', undefined, text('cp13_quickStart')));
    titleWrap.querySelector('h2').id = 'cp13QuickTitle';
    head.append(titleWrap, badge(text('demo')));
    const note = node('p', 'cp13-note', text('cp13_previewNote'));
    const grid = node('div', 'cp13-action-grid');
    const flights = node('article', 'cp13-action-card');
    flights.append(node('span', 'cp13-icon', '✈'), node('strong', undefined, text('cp13_flight')), node('span', 'cp13-card-copy', text('h_dFlight')), action('#/s/flight', text('h_ctaFlights'), 'primary'));
    const hotels = node('article', 'cp13-action-card');
    hotels.append(node('span', 'cp13-icon', '⌂'), node('strong', undefined, text('cp13_hotel')), node('span', 'cp13-card-copy', text('h_dHotel')), action('#/s/hotel', text('h_ctaBrowse'), 'secondary'));
    grid.append(flights, hotels);
    section.append(head, note, grid, node('p', 'cp13-surface-note', text('cp13_surfaceNote')));
    return section;
  }

  function injectStyles() {
    if (document.getElementById('cp13-design-system')) return;
    const css = `
html[data-cp13-preview]{--cp13-navy:${COLORS.navy};--cp13-ink2:${COLORS.ink2};--cp13-gold:${COLORS.gold};--cp13-cream:${COLORS.cream};--cp13-surface:${COLORS.surface};--cp13-muted:${COLORS.muted};--cp13-line:${COLORS.line};--cp13-focus:${COLORS.focus}}
html[data-cp13-preview] body{background:var(--cp13-cream)}
html[data-cp13-preview] .demo-bar{background:var(--cp13-navy);color:#fff}
html[data-cp13-preview] .top{background:var(--cp13-navy)}
html[data-cp13-preview] .hm{--hm-navy:var(--cp13-navy);--hm-gold:var(--cp13-gold);--hm-icobg:#F9F1D7;--hm-icoink:var(--cp13-navy);--hm-chipbg:#EEF2F5;--hm-chipink:var(--cp13-ink2);--hm-shadow:0 16px 42px rgba(16,42,67,.12)}
html[data-cp13-preview] .hm .hm-hero.hero{border-radius:28px;box-shadow:0 16px 42px rgba(16,42,67,.16)}
html[data-cp13-preview] .hm .hm-svc,html[data-cp13-preview] .hm .hm-mini,html[data-cp13-preview] .hm .hm-tile,html[data-cp13-preview] .hm .hm-offer{border-radius:22px}
html[data-cp13-preview] .hm .hm-svc{padding:22px 18px 18px}
html[data-cp13-preview] .hm .hm-svc.feat{background:var(--cp13-navy)}
html[data-cp13-preview] .hm .hm-hero.hero h1{letter-spacing:-.025em}
html[data-cp13-preview] .cp13-quick-start{padding:22px;border:1px solid var(--cp13-line);border-radius:28px;background:var(--cp13-surface);box-shadow:0 12px 30px rgba(16,42,67,.06)}
html[data-cp13-preview] .cp13-quick-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin-bottom:8px}
html[data-cp13-preview] .cp13-quick-head h2{margin:5px 0 0;color:var(--ink);font-size:clamp(21px,2.7vw,28px);line-height:1.3}
html[data-cp13-preview] .cp13-kicker{display:block;color:var(--cp13-gold);font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase}
html[data-cp13-preview] .cp13-note,html[data-cp13-preview] .cp13-surface-note{color:var(--muted);font-size:14px;line-height:1.65;margin:0 0 18px}
html[data-cp13-preview] .cp13-surface-note{margin:16px 0 0;font-size:12px}
html[data-cp13-preview] .cp13-badge{display:inline-flex;align-items:center;min-height:28px;padding:3px 11px;border-radius:999px;background:#F9F1D7;color:#604B16;font-size:12px;font-weight:700;white-space:nowrap}
html[data-cp13-preview] .cp13-action-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
html[data-cp13-preview] .cp13-action-card{display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-height:184px;padding:18px;border:1px solid var(--cp13-line);border-radius:22px;background:var(--cp13-cream)}
html[data-cp13-preview] .cp13-icon{display:grid;place-items:center;width:44px;height:44px;border-radius:14px;background:#F9F1D7;color:var(--cp13-navy);font-size:22px}
html[data-cp13-preview] .cp13-action-card strong{font-size:17px;color:var(--ink)}
html[data-cp13-preview] .cp13-card-copy{color:var(--muted);font-size:13px;line-height:1.6}
html[data-cp13-preview] .cp13-action{display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin-top:auto;padding:0 15px;border-radius:13px;text-decoration:none;font-weight:800;font-size:13px;transition:background-color .18s,border-color .18s,transform .18s}
html[data-cp13-preview] .cp13-action.primary{background:var(--cp13-navy);color:#fff}
html[data-cp13-preview] .cp13-action.secondary{background:var(--cp13-surface);color:var(--cp13-navy);border:1px solid var(--cp13-line)}
html[data-cp13-preview] .cp13-action:hover{transform:translateY(-1px);border-color:var(--cp13-gold)}
html[data-cp13-preview] .cp13-action:focus-visible{outline:3px solid var(--cp13-focus);outline-offset:3px}
html[data-cp13-preview][data-theme=dark] .cp13-quick-start{background:#13283A;border-color:#294354;box-shadow:none}
html[data-cp13-preview][data-theme=dark] .cp13-action-card{background:#102232;border-color:#294354}
html[data-cp13-preview][data-theme=dark] .cp13-action.secondary{background:#13283A;color:var(--ink);border-color:#294354}
html[data-cp13-preview][data-theme=dark] .cp13-badge{background:#3A2F12;color:#F2DCA4}
html[data-cp13-preview] #view h1,html[data-cp13-preview] #view h2,html[data-cp13-preview] #view h3{color:var(--cp13-navy);letter-spacing:-.02em}
html[data-cp13-preview][data-theme=dark] #view h1,html[data-cp13-preview][data-theme=dark] #view h2,html[data-cp13-preview][data-theme=dark] #view h3{color:var(--ink)}
html[data-cp13-preview] #view .hero{border-radius:28px;box-shadow:0 16px 42px rgba(16,42,67,.12)}
html[data-cp13-preview] #view .panel,html[data-cp13-preview] #view .step,html[data-cp13-preview] #view .result,html[data-cp13-preview] #view .promo,html[data-cp13-preview] #view .sheet,html[data-cp13-preview] #view .opt,html[data-cp13-preview] #view .wcard{border-radius:22px;box-shadow:0 8px 24px rgba(16,42,67,.05)}
html[data-cp13-preview] #view .panel,html[data-cp13-preview] #view .step,html[data-cp13-preview] #view .result,html[data-cp13-preview] #view .opt{background:var(--cp13-surface);border-color:var(--cp13-line)}
html[data-cp13-preview] #view .tile{min-height:112px;border-radius:18px;background:var(--cp13-surface);border-color:var(--cp13-line)}
html[data-cp13-preview] #view .tile.feature{border-color:var(--cp13-gold);background:#FFF9E9}
html[data-cp13-preview][data-theme=dark] #view .tile.feature{background:#13283A}
html[data-cp13-preview] #view .fields input,html[data-cp13-preview] #view .fields select,html[data-cp13-preview] #view form input,html[data-cp13-preview] #view textarea,html[data-cp13-preview] #view .sform input{min-height:48px;border-radius:13px;border-color:var(--cp13-line);background:var(--cp13-surface)}
html[data-cp13-preview] #view button,html[data-cp13-preview] #view a.cta,html[data-cp13-preview] #view .ghost2,html[data-cp13-preview] #view .res button{min-height:44px;border-radius:13px}
html[data-cp13-preview] #view .cta{background:var(--cp13-gold);color:#16283D;box-shadow:0 6px 14px rgba(220,174,61,.18)}
html[data-cp13-preview] #view .cta:hover,html[data-cp13-preview] #view .res button:hover,html[data-cp13-preview] #view .ghost2:hover{border-color:var(--cp13-gold)}
html[data-cp13-preview] #view .badge,html[data-cp13-preview] #view .progress li.cur{background:var(--cp13-gold);color:#16283D}
html[data-cp13-preview] #view .progress li{min-height:36px;display:flex;align-items:center;justify-content:center;border-radius:999px}
html[data-cp13-preview] #view .empty,html[data-cp13-preview] #view .note{border-radius:15px}
html[data-cp13-preview] #view .line{padding-block:13px}
html[data-cp13-preview] #view .wcard{background:linear-gradient(135deg,var(--cp13-navy),var(--cp13-ink2));box-shadow:0 16px 42px rgba(16,42,67,.2)}
html[data-cp13-preview] #view .w3-seg{display:flex;gap:8px;padding:5px;margin:16px 0;border:1px solid var(--cp13-line);border-radius:16px;background:var(--cp13-surface)}
html[data-cp13-preview] #view .w3-seg button{flex:1;border:0;background:transparent;color:var(--muted);font-weight:800}
html[data-cp13-preview] #view .w3-seg button[aria-selected=true]{background:var(--cp13-navy);color:#fff}
html[data-cp13-preview] #view .status-line,html[data-cp13-preview] #view .positive{color:#16745B}
html[data-cp13-preview] #view [disabled],html[data-cp13-preview] #view [aria-disabled=true]{opacity:.55}
html[data-cp13-preview] #view :is(input,select,textarea,button,a):focus-visible{outline:3px solid var(--cp13-focus);outline-offset:3px}
html[data-cp13-preview] .foot{background:var(--cp13-navy)}
@media(max-width:560px){html[data-cp13-preview] #view .panel,html[data-cp13-preview] #view .step,html[data-cp13-preview] #view .result{padding:16px}html[data-cp13-preview] #view .progress{padding-bottom:4px}}
@media(max-width:560px){html[data-cp13-preview] .cp13-quick-start{padding:18px;border-radius:22px}html[data-cp13-preview] .cp13-quick-head{align-items:flex-start;flex-direction:column}html[data-cp13-preview] .cp13-action-grid{grid-template-columns:1fr}}
@media(prefers-reduced-motion:reduce){html[data-cp13-preview] .cp13-action{transition:none}html[data-cp13-preview] .cp13-action:hover{transform:none}}
`;
    const style = node('style');
    style.id = 'cp13-design-system';
    style.textContent = css;
    document.head.append(style);
  }

    injectStyles();
    window.CP13 = Object.freeze({ COLORS, preview: true, components: Object.freeze({ badge, action, quickStart }) });
    window.Home.register(quickStart);
})();

'use strict';
// Router + language/theme. Business logic lives in core.js/providers.js; UI in wizard.js/views.js.
(function () {
  const { S, LANGS, t, el, svg, store } = UI;
  const NAV = [['home', 'nav_home', '#/home'], ['offers', 'nav_offers', '#/offers'], ['bookings', 'nav_bookings', '#/bookings'], ['wallet', 'nav_wallet', '#/s/wallet'], ['profile', 'nav_profile', '#/profile']];
  let cleanup = () => { };
  const saved = store.get('lang');
  S.lang = LANGS[saved] ? saved : 'ar';
  S.theme = store.get('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  function route() {
    try { cleanup(); } catch (e) { try { console.error('cleanup failed', e); } catch (_) { /* ignore */ } } cleanup = () => { };
    const h = location.hash.replace(/^#\/?/, '') || 'home', [a, b] = h.split('/');
    const view = document.getElementById('view'); view.replaceChildren();
    // Error boundary: a failing page shows a small error card, never a blank screen (normal or private browsing).
    try {
      if (a === 's') cleanup = Views.service(view, b) || cleanup;
      else if (Views[a] && a !== 'service') Views[a](view);
      else Views.home(view);
    } catch (e) { cleanup = () => { }; UI.showCrash(view, e); }
    try { document.querySelectorAll('.navbar a').forEach(x => x.toggleAttribute('aria-current', x.getAttribute('href') === '#/' + h)); window.scrollTo(0, 0); } catch (_) { /* cosmetic only */ }
  }
  function chrome() { try { chromeUnsafe(); } catch (e) { try { console.error('chrome failed', e); } catch (_) { /* ignore */ } } }
  function chromeUnsafe() {
    const L = LANGS[S.lang];
    document.documentElement.lang = S.lang; document.documentElement.dir = L.dir; document.documentElement.dataset.theme = S.theme;
    document.querySelectorAll('[data-i18n]').forEach(n => { n.textContent = t(n.dataset.i18n); });
    document.title = t('brand') + ' | ' + t('slogan'); document.getElementById('lang').value = S.lang;
    for (const id of ['bottom', 'deskNav']) {
      const nav = document.getElementById(id); nav.replaceChildren();
      NAV.forEach(([i, k, h]) => { const a = el('a'); a.href = h; a.append(svg(i), el('span', t(k))); nav.append(a); });
    }
  }
  document.getElementById('lang').onchange = e => { S.lang = e.target.value; store.set('lang', S.lang); chrome(); route(); };
  document.getElementById('themeBtn').onclick = () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; store.set('theme', S.theme); chrome(); };
  window.addEventListener('hashchange', route);
  chrome(); route();
  if (window.MiriBoot) window.MiriBoot.ready();
})();
