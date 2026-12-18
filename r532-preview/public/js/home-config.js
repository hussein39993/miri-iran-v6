'use strict';
// Stage 3C M3 UI (Revision 2): the ONLY file to edit to change the homepage hero photo or the provider slots. No logic here.
//
// heroPhoto: the Imam Reza Shrine photograph (CC BY-SA 3.0, Mohammad Hosein Tabatabaeian). Full licence, source, modification record:
//            docs/STAGE3C-M3-UI-R2-IMAGE-LICENSE.md and img/hero/ATTRIBUTION.txt. The responsive files in img/hero/ and js/home-photo-lite.js
//            are produced by tools/prepare-hero-image.py (no crop, no metadata). Set heroPhoto to null to show the vector illustration instead.
//   lqip: a ~32 px blurred preview of the same photo (data: URI) painted instantly while the real file downloads.
//   lite: a one-file fallback (a 960 px copy inside a .js file) used ONLY if img/hero/* cannot be fetched, for example on the Render static
//         allowlist (server/app.js serves only index.html, styles.css, wallet.css and js/*.js). See docs/BACKEND-REQUESTS-FOR-UI-R2.md.
//
// providers: generic categories drawn in the "planned provider connections" section. status 'planned' = NOT connected.
//   Company names are NOT shown and are NOT stored here. They stay hidden until official commercial agreements are confirmed.
//   To show a name later: add  name: '...'  to that entry AND set  showProviderNames: true  (both are required), then re-run the tests.
// showProviderSlots: false hides the whole section.
// showProviderWebsiteLink: the taxi page has a button that opens a taxi company's own website (existing behaviour of js/taxi.js). That link's address is
//   the company's name, so by default (false) the button and its note are hidden on customer pages. true restores it (the address then becomes visible).
//   showProviderNames: true also restores it and switches off the display safeguard and the route alias (see js/mi-identity.js).
(function () {
  const photo = Object.freeze({
    base: 'img/hero/imam-reza-dome', widths: Object.freeze([480, 800, 1280, 1920]), formats: Object.freeze(['avif', 'webp', 'jpg']), width: 1920, height: 1175,
    focus: '80% 55%', lite: 'js/home-photo-lite.js',
    lqip: /*LQIP*/'data:image/webp;base64,UklGRuIAAABXRUJQVlA4INYAAAAQBgCdASogABQAPu1gqk2ppSQiMBgMATAdiWQAyLk2Kln3t1W/CI5qFpmaPUVMX7uwsfoLLFz3jgAA/vm9WaFaeeBscU4eIQhIJADw9fEi5BXL5SYdxgId/+rDG3mdd/bgxvQhhE4AHmrqgVI1BKsOC40iICfD9wo9IU0d5rbm6tey9D410wSyO1bLI0yafDFeUXpHAmREgH5YmWYz8LpHaOVedYjqrJRDy/O/ljyUAUfcDCt07PLpmmWI4QEXM0LoWJGZ5xpUpMBEcx7kdieTS6u9+IAA'/*END-LQIP*/,
    title: 'Imam Reza shrine.jpg', author: 'Mohammad Hosein Tabatabaeian', authorUrl: 'https://commons.wikimedia.org/wiki/User:Mohebin14',
    license: 'CC BY-SA 3.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Imam_Reza_shrine.jpg'
  });
  window.MI_HOME_CONFIG = Object.freeze({
    heroPhoto: photo,
    showProviderSlots: true,
    showProviderNames: false,
    showProviderWebsiteLink: false,
    providers: Object.freeze([
      Object.freeze({ id: 'taxi', kind: 'h_pkTaxi', status: 'planned' }),
      Object.freeze({ id: 'travel', kind: 'h_pkTravel', status: 'planned' }),
      Object.freeze({ id: 'flights', kind: 'h_pkFlights', status: 'planned' })
    ])
  });
})();
