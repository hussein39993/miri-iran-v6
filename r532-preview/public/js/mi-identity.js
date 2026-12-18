'use strict';
// Stage 3C M3 UI (Revision 2): the new visual identity on the existing CUSTOMER service pages, plus a display-name safeguard.
// PRESENTATION ONLY: this file never calls an API, never reads or writes a form value, never changes a click handler, a route, a validation rule
// or any text a user typed. It adds CSS and rewrites a few visible words. Business logic of flights, hotels, taxi, recharge, wallet,
// reservations and offers (js/wizard.js, js/taxi.js, js/wallet*.js, js/views.js, js/providers.js) is untouched.
//
// 1. SCOPE. Styling applies only while the hash route is a customer page: #/s/<service>, #/bookings, #/offers, #/profile.
//    The page body then carries data-mi-id="1". Any other route (sign-in, staff or administrator dashboards added by other work) keeps its own look.
//    To opt another customer page in, add its route to CUSTOMER below.
// 2. ROUTE AND LINKS. #/s/snapp is shown as #/s/taxi (alias at the boundary; the id is not renamed), and the one outbound link whose address is a company's
//    domain is hidden unless showProviderWebsiteLink or showProviderNames is true in js/home-config.js.
// 3. DISPLAY NAMES. Company names stay hidden until official agreements are confirmed. js/i18n-r2.js replaces the translated strings; this
//    file additionally rewrites the few names still hardcoded inside js/wizard.js (and any name arriving from a server) in what the visitor SEES
//    (text and title / aria-label / placeholder / alt attributes). It never touches links (href) or values. It runs on customer routes only.
// CSS is injected as <style id="miri-identity-css"> (the Render host serves only js/*.js; same approach as js/home-style.js and js/wizard.js).
// Do not put a backtick or a dollar-brace sequence inside the CSS (it lives in a template literal).
(function () {
  const CUSTOMER = /^#\/(s\/[\w-]+|bookings|offers|profile)(?:[/?].*)?$/;
  const HOME = /^(?:|#|#\/|#\/home)(?:\?.*)?$/; // exactly the home route: '', '#', '#/', '#/home' (any other '#/...' is NOT home)
  const onCustomerPage = () => CUSTOMER.test(location.hash);
  const onCustomerOrHome = () => onCustomerPage() || HOME.test(location.hash);
  function mark() { if (onCustomerPage()) document.body.setAttribute('data-mi-id', '1'); else document.body.removeAttribute('data-mi-id'); }
  window.addEventListener('hashchange', mark); mark();

  // ---------- route alias: the visitor sees #/s/taxi, the application keeps its internal route id ----------
  // The internal id of the taxi screen is also a company name (js/core.js SERVICES, js/views.js, js/taxi.js and the i18n key svc.* use it; those files
  // are hash-pinned logic). It is NOT renamed: it is aliased at the boundary. Whatever the visitor sees or types is the public form; the application
  // always receives the internal form, and the address bar is put back to the public form straight after each route has rendered.
  const CFG0 = window.MI_HOME_CONFIG || {}, NAMES_ON = CFG0.showProviderNames === true;
  const toInternal = h => h.replace(/^#\/s\/taxi(?=$|[/?])/, '#/s/snapp');
  const toPublic = h => h.replace(/^#\/s\/snapp(?=$|[/?])/, '#/s/taxi');
  const settle = () => setTimeout(() => { const h = location.hash, p = toPublic(h); if (p !== h) history.replaceState(history.state, '', p); }, 0);
  if (!NAMES_ON) {
    const h0 = location.hash, i0 = toInternal(h0); if (i0 !== h0) history.replaceState(history.state, '', i0); // before js/app.js routes for the first time
    window.addEventListener('hashchange', () => { const h = location.hash, i = toInternal(h); if (i !== h) history.replaceState(history.state, '', i); settle(); }); // registered before app.js's own listener, so app.js sees the internal form
    document.addEventListener('DOMContentLoaded', settle); // after every deferred script (including app.js's first render)
  }

  // ---------- display-name safeguard ----------
  const RULES = [
    [/snapp\s*-?\s*trip|اسنپ[\u200c\s-]*تریپ|اسناپ[\u200c\s-]*تريب/gi, 'travel'],
    [/charter\s*-?\s*724|چارتر\s*(?:724|۷۲۴|٧٢٤)/gi, 'flights'],
    [/snapp|اسنپ|اسناپ|سناب/gi, 'taxi']
  ];
  const WORDS = {
    taxi: { ar: 'شركة سيارات الأجرة', fa: 'شرکت تاکسی‌رانی', en: 'the taxi company' },
    flights: { ar: 'مزوّد الرحلات', fa: 'تأمین‌کنندهٔ پرواز', en: 'the flight supplier' },
    travel: { ar: 'مزوّد حجوزات السفر', fa: 'ارائه‌دهندهٔ رزرو سفر', en: 'the travel booking provider' }
  };
  const ANY = /snapp|charter\s*-?\s*724|اسنپ|اسناپ|سناب|چارتر/i, ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
  const lang = () => { const l = document.documentElement.lang; return WORDS.taxi[l] ? l : 'en'; };
  function clean(str) { let out = str; const l = lang(); for (const [re, k] of RULES) out = out.replace(re, WORDS[k][l]); return out; }
  const PROVIDER_HOST = /snapp|charter\s*-?\s*724/i;
  function fixLink(e) { // anchors only
    if (e.nodeName !== 'A') return; const h = e.getAttribute('href'); if (!h) return;
    if (!NAMES_ON && /^#\/s\/snapp(?=$|[/?])/.test(h)) { e.setAttribute('href', toPublic(h)); return; } // hover and status bar show the public route
    if (CFG0.showProviderWebsiteLink === true || NAMES_ON) return;
    let host = ''; try { host = new URL(h, location.href).hostname; } catch (_) { return; }
    if (host && host !== location.hostname && PROVIDER_HOST.test(host)) { const card = e.closest('.opt') || e.parentElement; if (card) { card.hidden = true; card.style.display = 'none'; } } // a link whose address is a company name
  }
  function fixAttrs(e) { fixLink(e); for (const a of ATTRS) { const v = e.getAttribute && e.getAttribute(a); if (v && ANY.test(v)) e.setAttribute(a, clean(v)); } }
  function fixTree(root) {
    if (!root) return;
    if (root.nodeType === 3) { if (root.parentNode && /^(SCRIPT|STYLE|TEXTAREA)$/.test(root.parentNode.nodeName)) return; if (ANY.test(root.nodeValue)) root.nodeValue = clean(root.nodeValue); return; }
    if (root.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(root.nodeName)) return;
    fixAttrs(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) { if (!/^(SCRIPT|STYLE|TEXTAREA)$/.test(n.parentNode.nodeName) && ANY.test(n.nodeValue)) n.nodeValue = clean(n.nodeValue); } else fixAttrs(n); }
  }
  let obs = null;
  function watch() {
    if (obs || !window.MutationObserver) return;
    fixTreeIfCustomer(document.body);
    obs = new MutationObserver(list => { if (!onCustomerOrHome()) return; for (const m of list) { if (m.type === 'childList') m.addedNodes.forEach(fixTree); else if (m.type === 'characterData') fixTree(m.target); else if (m.type === 'attributes') fixAttrs(m.target); } });
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS.concat('href') });
  }
  function fixTreeIfCustomer(n) { if (onCustomerOrHome()) fixTree(n); }
  // Names may be shown again once agreements are confirmed: js/home-config.js showProviderNames:true switches the safeguard off (the translation overrides in js/i18n-r2.js are removed separately).
  const cfg = window.MI_HOME_CONFIG; if (!(cfg && cfg.showProviderNames === true)) watch();
  window.MiIdentity = { clean, onCustomerPage, CUSTOMER, toPublic, toInternal };

  // ---------- identity CSS ----------
  if (document.getElementById('miri-identity-css')) return;
  const DOME = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 60'%3E%3Cpath d='M10 56h60M16 56V40M64 56V40M16 40h48M22 40C22 24 31 16 40 8c9 8 18 16 18 32M40 8V2' fill='none' stroke='white' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")";
  const css = `
body[data-mi-id]{--mi-navy:#0b2545;--mi-gold:#e0a93b;--mi-shadow:0 14px 30px -22px rgba(11,37,69,.55)}
[data-theme=dark] body[data-mi-id]{--mi-shadow:0 14px 30px -22px rgba(0,0,0,.85)}

/* page title: the same night-sky banner language as the home hero */
body[data-mi-id] .svc-head,body[data-mi-id] main.wrap>h1:first-child{position:relative;overflow:hidden;display:flex;align-items:center;gap:14px;margin:18px 0 8px;padding:18px 20px;min-height:80px;border-radius:22px;background:linear-gradient(120deg,#071a33 0,#0b2f57 62%,#14607a 100%);color:#fff}
body[data-mi-id] .svc-head::after,body[data-mi-id] main.wrap>h1:first-child::after{content:"";position:absolute;inset-inline-end:14px;bottom:-12px;width:132px;height:99px;background:${DOME} no-repeat center/contain;opacity:.2;pointer-events:none}
body[data-mi-id] .svc-head svg{flex:none;width:50px;height:50px;padding:12px;border-radius:15px;background:rgba(224,169,59,.18);stroke:#f0c660}
body[data-mi-id] .svc-head h1,body[data-mi-id] main.wrap>h1:first-child{font-size:clamp(22px,3.6vw,32px);line-height:1.25;color:#fff}
body[data-mi-id] .svc-head h1{margin:0}
html[lang=en] body[data-mi-id] .svc-head h1,html[lang=en] body[data-mi-id] main.wrap>h1:first-child{font-family:Georgia,"Iowan Old Style","Palatino Linotype",Palatino,"Times New Roman",serif;font-weight:700}

/* cards: softer corners, a small gold tab on the start edge, one calm shadow */
body[data-mi-id] .step,body[data-mi-id] .panel,body[data-mi-id] .result,body[data-mi-id] .opt,body[data-mi-id] .sheet{border-radius:20px;box-shadow:var(--mi-shadow)}
body[data-mi-id] .step,body[data-mi-id] .panel{padding:20px;background-image:linear-gradient(var(--mi-gold),var(--mi-gold));background-repeat:no-repeat;background-size:36px 3px;background-position:22px 0}
[dir=rtl] body[data-mi-id] .step,[dir=rtl] body[data-mi-id] .panel{background-position:calc(100% - 22px) 0}
body[data-mi-id] .result{padding:16px}

/* an element hidden on purpose (a link whose address is a company name) must stay hidden whatever display rule its component has */
body[data-mi-id] [hidden]{display:none!important}

/* notes */
body[data-mi-id] .note{border-radius:12px;background:#fff7e0}
body[data-mi-id] .note:not(.warn){border-inline-start:4px solid var(--mi-gold)}
[data-theme=dark] body[data-mi-id] .note{background:rgba(224,169,59,.12);color:#f0dca8}

/* progress: current step is navy with a gold underline */
body[data-mi-id] .progress li{display:flex;align-items:center;justify-content:center;min-height:36px;padding:6px 12px;font-size:12.5px}
body[data-mi-id] .progress li.cur{background:var(--mi-navy);color:#fff;box-shadow:inset 0 -3px 0 var(--mi-gold)}
[data-theme=dark] body[data-mi-id] .progress li.cur{background:#16406b}

/* form controls */
body[data-mi-id] .field input:not([type=checkbox]):not([type=radio]),body[data-mi-id] .fields select,body[data-mi-id] .field select,body[data-mi-id] .field textarea{height:48px;border:1.5px solid var(--line);border-radius:12px;padding:0 12px;transition:border-color .15s,box-shadow .15s}
body[data-mi-id] .field textarea{height:auto;padding:10px 12px}
body[data-mi-id] .field input:focus-visible,body[data-mi-id] .fields select:focus-visible,body[data-mi-id] .field select:focus-visible,body[data-mi-id] .field textarea:focus-visible{outline:none;border-color:var(--mi-gold);box-shadow:0 0 0 3px rgba(224,169,59,.4)}
body[data-mi-id] .field label,body[data-mi-id] .fields label{font-weight:600}

/* buttons and chips */
body[data-mi-id] .cta{height:50px;border-radius:14px;box-shadow:0 10px 20px -13px rgba(224,169,59,.95);transition:filter .15s,transform .1s}
body[data-mi-id] .cta:hover:not(:disabled){filter:brightness(1.06)}
body[data-mi-id] .cta:active:not(:disabled){transform:translateY(1px)}
body[data-mi-id] .cta.small{height:42px}
body[data-mi-id] .ghost2{border:1.5px solid var(--line);border-radius:14px;transition:border-color .15s}
body[data-mi-id] .ghost2:hover{border-color:var(--mi-gold)}
body[data-mi-id] .res button{border-radius:10px;transition:border-color .15s,background-color .15s}
body[data-mi-id] .res button:hover{border-color:var(--mi-gold);background:rgba(224,169,59,.12)}
body[data-mi-id] .chip{min-height:40px}

/* offers, bookings */
body[data-mi-id] .promo{border-radius:18px;transition:box-shadow .2s,transform .2s}
body[data-mi-id] .promo:hover{box-shadow:var(--mi-shadow);transform:translateY(-2px)}
body[data-mi-id] .promo:nth-of-type(2){border-inline-start-color:#2a8a82}
body[data-mi-id] .promo:nth-of-type(3){border-inline-start-color:var(--mi-navy)}
[data-theme=dark] body[data-mi-id] .promo:nth-of-type(3){border-inline-start-color:#6c9bd0}
body[data-mi-id] .list .line{border-radius:14px}

/* wallet */
body[data-mi-id] .w3-seg{border-radius:16px}
body[data-mi-id] .w3-seg button{border-radius:12px}
body[data-mi-id] .wcard{border-radius:22px;box-shadow:var(--mi-shadow)}

@media(max-width:560px){
  body[data-mi-id] .svc-head,body[data-mi-id] main.wrap>h1:first-child{padding:14px 16px;min-height:68px;border-radius:18px}
  body[data-mi-id] .svc-head svg{width:44px;height:44px;padding:10px}
  body[data-mi-id] .svc-head::after,body[data-mi-id] main.wrap>h1:first-child::after{width:96px;height:72px}
  body[data-mi-id] .step,body[data-mi-id] .panel{padding:16px}
}
@media(prefers-reduced-motion:reduce){
  body[data-mi-id] .cta,body[data-mi-id] .promo,body[data-mi-id] .ghost2,body[data-mi-id] .res button{transition:none}
  body[data-mi-id] .promo:hover{transform:none}
}
`;
  const st = document.createElement('style'); st.id = 'miri-identity-css'; st.textContent = css; document.head.appendChild(st);
})();
