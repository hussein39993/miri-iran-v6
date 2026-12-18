'use strict';
// Stage 3C M3 UI: original vector artwork for the homepage (hero illustration, small flags, destination motifs).
// Drawn from scratch for this project: no third-party image, font or icon file is used or embedded here.
// Since Revision 2 the illustration is only the LAST fallback: the hero is the licensed photograph (js/home-config.js).
// Built with createElementNS (no innerHTML), like the rest of the front end.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  // x('path', {d: '...'}, child, child) -> SVG element
  const x = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]); for (const c of kids) if (c) e.append(c); return e; };
  const stops = list => list.map(([o, c, a]) => x('stop', { offset: o, 'stop-color': c, ...(a !== undefined ? { 'stop-opacity': a } : {}) }));
  const lin = (id, x1, y1, x2, y2, list) => x('linearGradient', { id, x1, y1, x2, y2 }, ...stops(list));

  // ---- Hero: a golden dome at dusk. Coordinates: viewBox 1200 x 600, dome centred at x = 1000 (the "end" side of the hero). ----
  function heroArt(label) {
    const s = x('svg', { viewBox: '0 0 1200 600', preserveAspectRatio: 'xMaxYMin slice', role: 'img', 'aria-label': label, focusable: 'false' });
    const defs = x('defs', null,
      lin('hmSky', 0, 0, 0, 1, [[0, '#040d1e'], [0.42, '#0a2a50'], [0.74, '#16667f'], [0.92, '#c9a35a'], [1, '#f0c36a']]),
      x('radialGradient', { id: 'hmGlow', cx: 0.5, cy: 0.5, r: 0.5 }, ...stops([[0, '#ffd682', 0.62], [0.45, '#f0b94f', 0.22], [1, '#f0b94f', 0]])),
      lin('hmDome', 0, 0, 1, 0, [[0, '#7a4e0e'], [0.22, '#c98f28'], [0.46, '#f6d98c'], [0.68, '#e0a93b'], [1, '#7d5110']]),
      lin('hmGold', 0, 0, 1, 0, [[0, '#8a5b10'], [0.5, '#f1cf7a'], [1, '#8a5b10']]),
      lin('hmBase', 0, 0, 0, 1, [[0, '#0f2f57'], [1, '#07172e']]),
      lin('hmBlue', 0, 0, 1, 0, [[0, '#0e3a78'], [0.5, '#1c5cae'], [1, '#0e3a78']]),
      lin('hmCourt', 0, 0, 0, 1, [[0, '#06152b', 0], [0.35, '#06152b', 0.9], [1, '#030b18']]),
      lin('hmRefl', 0, 0, 0, 1, [[0, '#f6d98c', 0.28], [1, '#f6d98c', 0]])
    );
    s.append(defs, x('rect', { width: 1200, height: 600, fill: 'url(#hmSky)' }));

    // stars: fixed positions (no randomness, so every visit and every test sees the same sky)
    const stars = x('g', { fill: '#fff' });
    [[60, 40, 1.3], [140, 90, 1], [230, 30, 1.2], [320, 120, 0.9], [410, 60, 1.4], [520, 25, 1], [610, 100, 1.1], [700, 45, 1.3], [790, 110, 0.9], [860, 30, 1.2], [930, 85, 1], [1040, 40, 1.4], [1110, 95, 1], [1170, 55, 1.2], [180, 170, 0.8], [470, 160, 0.9], [760, 180, 0.8], [1090, 170, 0.9], [90, 230, 0.8], [350, 215, 0.7]]
      .forEach(([cx, cy, r], i) => stars.append(x('circle', { cx, cy, r, opacity: i % 3 === 0 ? 0.95 : 0.6 })));
    s.append(stars);

    // soft halo behind the dome: the one gentle moment of motion (CSS class hm-halo, disabled for reduced-motion)
    s.append(x('ellipse', { class: 'hm-halo', cx: 1000, cy: 300, rx: 360, ry: 250, fill: 'url(#hmGlow)' }));

    // low arcade on both sides of the shrine (silhouette with pointed-arch windows that glow)
    const arc = x('g', null, x('rect', { x: 560, y: 410, width: 640, height: 80, fill: '#071a33' }));
    for (let i = 0; i < 16; i++) { const ax = 580 + i * 38; if (ax > 925 && ax < 1075) continue; arc.append(x('path', { d: 'M' + ax + ' 470v-26q0-18 11-26q11 8 11 26v26z', fill: '#f3c96b', opacity: i % 2 ? 0.5 : 0.32 })); }
    s.append(arc);

    // two minarets
    [[872, 0.9], [1128, 0.9]].forEach(([mx]) => {
      s.append(x('g', null,
        x('rect', { x: mx - 8, y: 226, width: 16, height: 196, fill: 'url(#hmGold)' }),
        x('rect', { x: mx - 8, y: 270, width: 16, height: 10, fill: 'url(#hmBlue)' }),
        x('rect', { x: mx - 8, y: 340, width: 16, height: 10, fill: 'url(#hmBlue)' }),
        x('rect', { x: mx - 15, y: 236, width: 30, height: 8, rx: 2, fill: '#c98f28' }),
        x('path', { d: 'M' + (mx - 11) + ' 226q11-30 22 0z', fill: 'url(#hmGold)' }),
        x('circle', { cx: mx, cy: 188, r: 6, fill: '#f6d98c' }), x('path', { d: 'M' + mx + ' 194v22', stroke: '#c98f28', 'stroke-width': 2 })
      ));
    });

    // main building: square body with a tall pointed iwan, a blue inscription band under the dome, then the dome itself
    s.append(
      x('rect', { x: 900, y: 392, width: 200, height: 100, fill: 'url(#hmBase)' }),
      x('path', { d: 'M966 492v-70q0-34 34-52q34 18 34 52v70z', fill: '#f3c96b', opacity: 0.38 }),
      x('path', { d: 'M978 492v-62q0-26 22-40q22 14 22 40v62z', fill: '#0a2447' }),
      x('rect', { x: 912, y: 330, width: 176, height: 64, fill: 'url(#hmBlue)' }),
      x('rect', { x: 912, y: 330, width: 176, height: 5, fill: '#e0a93b' }), x('rect', { x: 912, y: 389, width: 176, height: 5, fill: '#e0a93b' })
    );
    // blue band: small gold dashes read as calligraphy rhythm (decorative only, not text)
    const dash = x('g', { fill: '#f1cf7a', opacity: 0.8 });
    for (let i = 0; i < 14; i++) dash.append(x('rect', { x: 920 + i * 12.2, y: 348 + (i % 2) * 6, width: 6, height: i % 3 ? 14 : 20, rx: 2 }));
    s.append(dash);

    s.append(
      x('path', { d: 'M912 332C902 252 948 204 1000 166C1052 204 1098 252 1088 332Z', fill: 'url(#hmDome)' }),
      // ribs and a soft highlight so the dome reads as a gilded, ribbed volume
      x('g', { fill: 'none', stroke: '#7a4e0e', 'stroke-width': 1.4, opacity: 0.45 },
        x('path', { d: 'M1000 166C968 210 946 264 944 332' }), x('path', { d: 'M1000 166C984 214 976 268 976 332' }), x('path', { d: 'M1000 166V332' }),
        x('path', { d: 'M1000 166C1016 214 1024 268 1024 332' }), x('path', { d: 'M1000 166C1032 210 1054 264 1056 332' })),
      x('path', { d: 'M932 320C926 262 956 220 986 190C962 232 948 274 948 320Z', fill: '#fff6d6', opacity: 0.38 }),
      x('path', { d: 'M1000 166v-30', stroke: '#c98f28', 'stroke-width': 3 }), x('circle', { cx: 1000, cy: 128, r: 7, fill: '#f6d98c' }), x('path', { d: 'M1000 114v-14', stroke: '#c98f28', 'stroke-width': 2.5 })
    );

    // courtyard + reflection: calm, dark foreground that also keeps the scene quiet under the clocks
    s.append(
      x('rect', { x: 0, y: 470, width: 1200, height: 130, fill: 'url(#hmCourt)' }),
      x('rect', { x: 930, y: 496, width: 140, height: 90, fill: 'url(#hmRefl)', opacity: 0.55 }),
      x('path', { d: 'M958 508h84M946 526h108M938 546h124M946 568h108', stroke: '#f6d98c', 'stroke-width': 1.4, 'stroke-linecap': 'round', opacity: 0.16 })
    );
    return s;
  }

  // ---- Destination motifs (outline silhouettes drawn at low contrast in the corner of each destination card) ----
  const MOTIF = {
    dome: 'M10 56h60M16 56V40M64 56V40M16 40h48M22 40C22 24 31 16 40 8c9 8 18 16 18 32M40 8V2',
    tower: 'M40 4v14M36 18h8l2 10H34zM40 28v28M34 56h12M30 56h20M37 28l-5 28M43 28l5 28',
    arch: 'M14 56V30q0-22 26-26q26 4 26 26v26M26 56V34q0-14 14-17q14 3 14 17v22M10 56h60'
  };
  function motif(kind) { return x('svg', { viewBox: '0 0 80 60', class: 'hm-motif', 'aria-hidden': 'true', focusable: 'false' }, x('path', { d: MOTIF[kind] || MOTIF.dome, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })); }

  window.HomeArt = { heroArt, motif };
})();
