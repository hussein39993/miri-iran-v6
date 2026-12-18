'use strict';
// Stage 3C M3 UI: homepage stylesheet. Injected as one <style id="miri-home-css">, exactly like js/wizard.js does for its own rules.
// Why not a .css file: the Render server serves only index.html, styles.css, wallet.css and js/*.js (server/app.js STATIC_OK), and
// styles.css is pinned by tests/test_preservation.js. The page CSP already allows inline styles ('unsafe-inline').
// Every rule is scoped under .hm, so no other page is affected. Logical properties are used throughout, so RTL/LTR needs no extra rules.
// Do not put a backtick or a dollar-brace sequence inside this CSS (it lives in a template literal).
(function () {
  if (document.getElementById('miri-home-css')) return;
  const css = `
.hm{--hm-navy:#0b2545;--hm-gold:#e0a93b;--hm-dir:to right;--hm-icobg:#e8eff7;--hm-icoink:#0b2545;--hm-chipbg:#eaf1f8;--hm-chipink:#2f4a68;--hm-shadow:0 14px 32px -16px rgba(11,37,69,.45);padding-bottom:8px}
[data-theme=dark] .hm{--hm-icobg:#1b3556;--hm-icoink:#f0c660;--hm-chipbg:#1b3556;--hm-chipink:#bfd2e6;--hm-shadow:0 14px 32px -16px rgba(0,0,0,.7)}
[dir=rtl] .hm{--hm-dir:to left}
.hm *{box-sizing:border-box}
.hm a{-webkit-tap-highlight-color:transparent}

/* ---------- hero: the photograph, shown at its ORIGINAL proportions (never cropped on wide screens) ---------- */
.hm .hm-hero.hero{position:relative;isolation:isolate;overflow:hidden;display:flex;flex-direction:column;margin:16px 0 0;padding:0;min-height:0;border-radius:28px;background:#071a33;color:#fff}
.hm .hm-media{position:relative;width:100%;aspect-ratio:1920/1175;background:#02050c;overflow:hidden}
.hm .hm-media::after{content:"";position:absolute;inset:auto 0 0 0;height:36%;background:linear-gradient(180deg,rgba(7,26,51,0),#071a33);pointer-events:none}
.hm .hm-lqip{position:absolute;inset:-6%;background-position:center;background-size:cover;background-repeat:no-repeat;filter:blur(14px) saturate(1.15)}
.hm .hm-photo{position:absolute;inset:0;opacity:0;transition:opacity .7s ease}
.hm .hm-photo.is-loaded{opacity:1}
.hm .hm-photo img{display:block;width:100%;height:100%;object-fit:cover;object-position:var(--hm-focus,80% 55%)}
.hm .hm-art{position:absolute;inset:0}
.hm .hm-art>svg{display:block;width:100%;height:100%}
[dir=rtl] .hm .hm-art>svg{transform:scaleX(-1)}
.hm .hm-hero-in{position:relative;max-width:34rem;padding:6px 20px 22px}
.hm .hm-hero.hero h1{margin:0 0 10px;color:#fff;font-size:clamp(27px,6.6vw,40px);line-height:1.22;font-weight:800;text-wrap:balance;text-shadow:0 2px 16px rgba(0,0,0,.55)}
html[lang=en] .hm .hm-hero.hero h1{font-family:Georgia,"Iowan Old Style","Palatino Linotype",Palatino,"Times New Roman",serif;font-weight:700;line-height:1.14;letter-spacing:-.01em}
.hm .hm-hero.hero p{margin:0;max-width:44ch;color:#d9e5f1;font-size:clamp(14.5px,1.7vw,17px);line-height:1.75;text-shadow:0 1px 10px rgba(0,0,0,.6)}
.hm .hm-halo{animation:hm-halo 2.4s ease-out both;transform-origin:1000px 300px}
@keyframes hm-halo{from{opacity:0;transform:scale(.8)}to{opacity:1;transform:scale(1)}}
.hm .hm-cta{display:flex;flex-wrap:wrap;gap:10px;margin:0}
.hm .hm-btn{display:inline-flex;flex:1 1 130px;align-items:center;justify-content:center;min-height:48px;padding:0 18px;text-align:center;border-radius:14px;font-weight:700;font-size:15px;text-decoration:none;cursor:pointer;border:1px solid transparent;transition:background-color .18s,border-color .18s}
.hm .hm-btn.primary{background:var(--hm-gold);color:#1a2a40}
.hm .hm-btn.primary:hover{background:#efbd55}
.hm .hm-btn.ghost{color:#fff;border-color:rgba(255,255,255,.5);background:rgba(255,255,255,.06)}
.hm .hm-btn.ghost:hover{background:rgba(255,255,255,.16);border-color:#fff}
.hm .hm-hero :focus-visible,.hm .hm-dock :focus-visible{outline:3px solid #fff;outline-offset:3px}

/* ---------- dock: clocks + call to action (overlaps the bottom edge of the photo on wide screens) ---------- */
.hm .hm-dock{position:relative;z-index:2;display:grid;gap:14px;margin:12px 0 0;padding:14px;border-radius:22px;background:#0b2545;color:#fff;box-shadow:var(--hm-shadow)}
[data-theme=dark] .hm .hm-dock{background:#0e2a4d;box-shadow:0 0 0 1px #1d4068,var(--hm-shadow)}
.hm .hm-clocks{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.hm .hm-clock{display:grid;gap:6px;padding:12px 14px 11px;border-radius:16px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.14);color:#fff;min-width:0}
.hm .hm-clock-top{display:flex;align-items:center;gap:10px;min-width:0}
.hm .hm-flag{flex:none;width:36px;height:27px;object-fit:cover;border-radius:4px;background:rgba(255,255,255,.12);box-shadow:0 0 0 1px rgba(255,255,255,.35)}
.hm .hm-city{display:block;font-weight:800;font-size:15px;line-height:1.25}
.hm .hm-country{display:block;font-size:12px;line-height:1.3;color:#c3d4e6}
.hm .hm-time{display:flex;direction:ltr;unicode-bidi:isolate;align-items:baseline;justify-content:flex-start;font-variant-numeric:tabular-nums;font-size:clamp(23px,6.4vw,34px);font-weight:700;line-height:1.1}
.hm .hm-time .u{display:inline-block;min-width:1.18em;text-align:center}
.hm .hm-time .c{opacity:.5;padding:0 1px}
.hm .hm-meta{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 8px;font-size:12px;line-height:1.4;color:#c3d4e6}
.hm .hm-meta .off{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
.hm .hm-diff{grid-column:1/-1;margin:2px 2px 0;font-size:13px;color:#d9e5f1}
.hm .hm-clock-fail{grid-column:1/-1;margin:0;padding:12px 14px;border-radius:14px;background:rgba(255,255,255,.07);color:#fff;font-size:13px}
.hm .hm-credit{margin:12px 6px 0;font-size:12px;line-height:1.75;color:var(--muted)}
.hm .hm-credit a{color:inherit;text-decoration:underline;text-underline-offset:2px}

/* ---------- sections ---------- */
.hm .hm-sec{margin-top:clamp(34px,5.5vw,60px);content-visibility:auto;contain-intrinsic-size:auto 420px}
.hm .hm-sec>h2{margin:0 0 6px;font-size:clamp(21px,2.7vw,28px);line-height:1.3;color:var(--ink)}
.hm .hm-sub{margin:0 0 18px;max-width:62ch;color:var(--muted);font-size:15px;line-height:1.7}
.hm h3.hm-h3{margin:22px 0 10px;font-size:15px;font-weight:700;color:var(--muted)}

/* tier 1: the four things most travellers start with */
.hm .hm-grid4{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:0;padding:0;list-style:none}
.hm .hm-svc{position:relative;display:flex;flex-direction:column;gap:8px;height:100%;min-height:176px;padding:20px 16px 16px;border-radius:20px;border:1px solid var(--line);background:var(--card);color:var(--ink);text-decoration:none;transition:transform .2s ease,border-color .2s ease,box-shadow .2s ease}
.hm .hm-svc::before{content:"";position:absolute;top:0;inset-inline-start:16px;width:34px;height:3px;border-radius:0 0 3px 3px;background:var(--hm-gold)}
.hm .hm-svc:hover{border-color:var(--hm-gold);box-shadow:var(--hm-shadow);transform:translateY(-2px)}
.hm .hm-svc.feat{background:var(--hm-navy);border-color:transparent;color:#fff}
[data-theme=dark] .hm .hm-svc.feat{border-color:#2a4a72}
.hm .hm-svc.feat .d{color:#c9d8e8}
.hm .hm-ico{display:grid;place-items:center;flex:none;width:46px;height:46px;border-radius:14px;background:var(--hm-icobg);color:var(--hm-icoink)}
.hm .hm-svc.feat .hm-ico{background:rgba(224,169,59,.16);color:#f0c660}
.hm .hm-ico svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.hm .hm-svc b{font-size:17px;line-height:1.3}
.hm .hm-svc .d{font-size:13.5px;line-height:1.6;color:var(--muted)}
.hm .hm-chip{display:inline-flex;align-items:center;gap:6px;align-self:flex-start;margin-top:auto;padding:2px 10px;border-radius:99px;background:var(--hm-chipbg);color:var(--hm-chipink);font-size:11.5px;font-weight:600;line-height:1.7}
.hm .hm-svc.feat .hm-chip{background:rgba(255,255,255,.12);color:#e3edf7}

/* tier 2: your own space (calmer, flat, smaller) */
.hm .hm-grid4.mini{gap:10px}
.hm .hm-mini{display:flex;align-items:center;gap:12px;min-height:72px;padding:12px 14px;border-radius:14px;border:1px solid var(--line);background:transparent;color:var(--ink);text-decoration:none;transition:border-color .18s,background-color .18s}
.hm .hm-mini:hover{border-color:var(--hm-gold);background:var(--card)}
.hm .hm-mini .hm-ico{width:40px;height:40px;border-radius:12px}
.hm .hm-mini .hm-ico svg{width:22px;height:22px}
.hm .hm-mini .t{display:flex;flex-direction:column;min-width:0}
.hm .hm-mini b{font-size:15px;line-height:1.3}
.hm .hm-mini .d{font-size:12.5px;line-height:1.5;color:var(--muted)}

/* directory: every existing service, grouped as before */
.hm .hm-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:10px}
.hm .hm-tile{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:96px;padding:12px 6px;border-radius:14px;border:1px solid var(--line);background:var(--card);color:var(--ink);text-align:center;text-decoration:none;font-size:13.5px;font-weight:600;line-height:1.4;transition:border-color .18s}
.hm .hm-tile:hover{border-color:var(--hm-gold)}
.hm .hm-tile svg{width:28px;height:28px;fill:none;stroke:var(--hm-icoink);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.hm .hm-tile .hm-chip{align-self:center;margin-top:0;font-size:10.5px;padding:0 8px}

/* destinations */
.hm .hm-dests{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;padding:2px 2px 10px;margin:0;list-style:none}
.hm .hm-dests>li{flex:0 0 min(78%,300px);scroll-snap-align:start}
.hm .hm-dest{position:relative;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;gap:6px;height:100%;min-height:158px;padding:16px;border-radius:20px;color:#fff;text-decoration:none;background:linear-gradient(160deg,#0b2545,#1b4f7c)}
.hm .hm-dests>li:nth-child(2) .hm-dest{background:linear-gradient(160deg,#0f3340,#1f6f69)}
.hm .hm-dests>li:nth-child(3) .hm-dest{background:linear-gradient(160deg,#4a3008,#8a5d0e)}
.hm .hm-dest strong{font-size:20px;line-height:1.25}
.hm .hm-dest .hm-chip{background:rgba(0,0,0,.32);color:#fff;margin-top:0}
.hm .hm-dest .hm-motif{position:absolute;top:12px;inset-inline-end:12px;width:84px;height:63px;color:#fff;opacity:.38}
.hm .hm-dest:hover .hm-motif{opacity:.6}

/* offers */
.hm .hm-offers{display:grid;grid-template-columns:1fr;gap:12px}
.hm .hm-offer{display:flex;flex-direction:column;gap:4px;padding:16px 18px;border-radius:14px;border:1px solid var(--line);border-inline-start:5px solid var(--hm-gold);background:var(--card);color:var(--ink);text-decoration:none}
.hm .hm-offer:nth-child(2){border-inline-start-color:#2a8a82}.hm .hm-offer:nth-child(3){border-inline-start-color:var(--hm-navy)}
[data-theme=dark] .hm .hm-offer:nth-child(3){border-inline-start-color:#6c9bd0}
.hm .hm-offer:hover{box-shadow:var(--hm-shadow)}
.hm .hm-offer b{font-size:16px}.hm .hm-offer span{font-size:13.5px;line-height:1.6;color:var(--muted)}

/* planned provider connections: dashed = a prepared, still empty slot */
.hm .hm-provs{display:grid;grid-template-columns:1fr;gap:12px;margin:0;padding:0;list-style:none}
.hm .hm-prov{display:flex;flex-direction:column;gap:6px;padding:16px 18px;border-radius:16px;border:1.5px dashed var(--line);background:transparent}
.hm .hm-prov bdi{font-size:19px;font-weight:700;direction:ltr;unicode-bidi:isolate;color:var(--ink)}
.hm .hm-prov .hm-prov-t{font-size:18px;line-height:1.3;color:var(--ink)}
.hm .hm-prov .k{font-size:13.5px;line-height:1.6;color:var(--muted)}
.hm .hm-chip.planned::before{content:"";width:8px;height:8px;border-radius:50%;border:1.5px solid currentColor}


@media(min-width:640px){
  .hm .hm-btn{flex:0 0 auto;padding:0 24px}
  .hm .hm-dests>li{flex-basis:300px}
  .hm .hm-offers,.hm .hm-provs{grid-template-columns:repeat(3,1fr)}
}
@media(min-width:900px){
  .hm .hm-grid4{grid-template-columns:repeat(4,1fr);gap:16px}
  .hm .hm-grid4.mini{gap:12px}
  .hm .hm-dests{display:grid;grid-template-columns:repeat(3,1fr);overflow:visible}
  .hm .hm-dests>li{flex-basis:auto}
  /* wide screens: the whole photograph is visible (hero keeps the photo's own proportions) and the headline sits on its black night sky */
  .hm .hm-hero.hero{display:block;aspect-ratio:1920/1175}
  .hm .hm-media{position:absolute;inset:0;aspect-ratio:auto;height:100%}
  .hm .hm-media::after{inset:0;height:auto;background:linear-gradient(180deg,rgba(2,5,12,.74) 0,rgba(2,5,12,.38) 30%,rgba(2,5,12,0) 54%),linear-gradient(0deg,rgba(2,5,12,.5) 0,rgba(2,5,12,0) 24%)}
  .hm .hm-hero-in{position:absolute;inset-block-start:clamp(20px,3.4vw,42px);inset-inline-start:clamp(24px,4vw,48px);max-width:min(540px,56%);padding:0}
  .hm .hm-hero.hero h1{font-size:clamp(28px,3.9vw,46px)}
  .hm .hm-dock{grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:20px;margin:-76px 24px 0;padding:16px 18px}
  .hm .hm-dock .hm-cta{flex-direction:column;min-width:208px}
}
@media(max-width:380px){
  .hm .hm-clock{padding:10px 10px 9px}
  .hm .hm-city{font-size:14px}
  .hm .hm-meta .date{display:none}
}
@media(prefers-reduced-motion:reduce){
  .hm .hm-halo{animation:none}
  .hm .hm-svc,.hm .hm-btn,.hm .hm-photo{transition:none}
  .hm .hm-svc:hover{transform:none}
}
`;
  const st = document.createElement('style'); st.id = 'miri-home-css'; st.textContent = css; document.head.appendChild(st);
})();
