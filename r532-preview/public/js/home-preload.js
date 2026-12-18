'use strict';
// Stage 3C M3 UI (Revision 2): early hint for the hero photograph. Loaded with <script async> in the <head>, so it runs as soon as this tiny
// file arrives, in parallel with the ~40 deferred scripts, and starts the hero image download then instead of after all of them have run.
// It does nothing on other routes, and nothing on a data-saving or 2G connection. The constants below mirror js/home-config.js (heroPhoto
// base, widths, sizes); tests/test_home_ui_static.js fails if they ever differ. It preloads only the AVIF file (type="image/avif" makes
// browsers without AVIF skip the hint); those browsers simply load WebP or JPEG when the page builds the picture.
// MI_HOME_HOSTED (true/false/undefined) and MI_HOME_LITE_PENDING are read by js/home.js; undefined means the probe has not finished or did not run.
(function () {
  try {
    const BASE = 'img/hero/imam-reza-dome', WIDTHS = [480, 800, 1280, 1920], SIZES = '(min-width:1100px) 1064px, calc(100vw - 36px)', LITE = 'js/home-photo-lite.js';
    const h = location.hash; if (h && h !== '#' && h !== '#/' && h !== '#/home') return;
    const c = navigator.connection; if (c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))) return;
    const l = document.createElement('link'); l.rel = 'preload'; l.as = 'image'; l.type = 'image/avif';
    l.setAttribute('imagesrcset', WIDTHS.map(w => BASE + '-' + w + '.avif ' + w + 'w').join(', ')); l.setAttribute('imagesizes', SIZES); l.setAttribute('fetchpriority', 'high');
    // The hint doubles as a probe. If the host serves the files, js/home.js uses them. If not (the Render static allowlist serves no images), start the
    // one-file fallback NOW, in parallel with the other scripts, instead of after the page has built the picture and seen it fail.
    l.onload = () => { window.MI_HOME_HOSTED = true; };
    l.onerror = () => {
      window.MI_HOME_HOSTED = false;
      const s = document.createElement('script');
      s.src = LITE; s.async = true;
      s.onerror = () => { s.dataset.loadState = 'failed'; };
      s.onload = () => { s.dataset.loadState = 'loaded'; };
      window.MI_HOME_LITE_PENDING = s;
      document.head.appendChild(s);
    };
    document.head.appendChild(l);
  } catch (_) { /* a hint only: never fatal */ }
})();
