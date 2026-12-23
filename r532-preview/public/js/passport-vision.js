'use strict';
// R7.2.1 passport image geometry, in the browser (window.MiriVision). No image leaves the device; nothing is stored.
//  locate(canvas)        find the two MRZ lines anywhere in a phone photo (any tilt, keystone, small or large in the frame):
//                        black-hat + horizontal gradient + line closing + Otsu + connected components + PCA, then a pair of
//                        parallel strips of similar length. Tries 0° and 90° so a page photographed sideways is found too.
//  warpMrz(src, loc)     perspective-correct the MRZ (homography from the quadrilateral around both lines) to a straight band
//                        with a fixed character pitch, from the FULL-resolution image (sharper than the detection copy).
//  pageQuad(loc)         the data page estimated from the MRZ size (ICAO TD3: 125 x 88 mm, MRZ 44 chars x 2.54 mm): auto crop.
//  warpQuad(src, q, w,h) any quadrilateral to a rectangle (used for the printed page).
//  normalize(g)          shadow / uneven light removal (divide by the local background), contrast stretch.
//  bradley(g)            local (adaptive) threshold for strong shadows.
//  splitLines(g)         the two text lines of the MRZ band, by row ink profile.
//  slots(symbols, ...)   place OCR symbols on the 44 fixed-pitch MRZ positions (monospaced OCR-B): a dropped or doubled glyph
//                        is detected from geometry instead of shifting the whole line; an empty position is classified by its ink.
(() => {
  const PITCH = 28, CHARS = 44;   // target: 28 px per MRZ character (Tesseract reads OCR-B best around 25-35 px glyphs)
  // ---------- grey images {d: Uint8ClampedArray, w, h} ----------
  function grey(canvas, maxSide) {
    const k = Math.min(1, (maxSide || 1e9) / Math.max(canvas.width, canvas.height)), w = Math.max(1, Math.round(canvas.width * k)), h = Math.max(1, Math.round(canvas.height * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(canvas, 0, 0, w, h);
    const p = x.getImageData(0, 0, w, h).data, d = new Uint8ClampedArray(w * h); for (let i = 0, j = 0; j < d.length; i += 4, j++) d[j] = (p[i] * 77 + p[i + 1] * 150 + p[i + 2] * 29) >> 8;
    c.width = 0; return { d, w, h, scale: k };
  }
  function toCanvas(g) { const c = document.createElement('canvas'); c.width = g.w; c.height = g.h; const x = c.getContext('2d'), im = x.createImageData(g.w, g.h);
    for (let i = 0, j = 0; j < g.d.length; i += 4, j++) { im.data[i] = im.data[i + 1] = im.data[i + 2] = g.d[j]; im.data[i + 3] = 255; } x.putImageData(im, 0, 0); return c; }
  // van Herk / Gil-Werman running max or min over a window of k (odd), along rows (dir 0) or columns (dir 1): O(n) whatever k is
  function runFilter(src, w, h, k, dir, isMax) {
    k = Math.max(1, k | 1); const r = k >> 1, out = new Uint8ClampedArray(w * h), n = dir ? h : w, lines = dir ? w : h, m = n + 2 * r;
    const a = new Uint8ClampedArray(m), g = new Uint8ClampedArray(m), hh = new Uint8ClampedArray(m), pad = isMax ? 0 : 255, op = isMax ? Math.max : Math.min;
    for (let L = 0; L < lines; L++) {
      for (let j = 0; j < m; j++) { const i = j - r; a[j] = i < 0 || i >= n ? pad : (dir ? src[i * w + L] : src[L * w + i]); }
      for (let j = 0; j < m; j++) g[j] = j % k === 0 ? a[j] : op(g[j - 1], a[j]);
      for (let j = m - 1; j >= 0; j--) hh[j] = (j % k === k - 1 || j === m - 1) ? a[j] : op(hh[j + 1], a[j]);
      for (let i = 0; i < n; i++) { const v = op(hh[i], g[i + k - 1]); if (dir) out[i * w + L] = v; else out[L * w + i] = v; }
    }
    return out;
  }
  const maxF = (g, kw, kh) => ({ ...g, d: runFilter(runFilter(g.d, g.w, g.h, kw, 0, true), g.w, g.h, kh, 1, true) });
  const minF = (g, kw, kh) => ({ ...g, d: runFilter(runFilter(g.d, g.w, g.h, kw, 0, false), g.w, g.h, kh, 1, false) });
  function boxBlur(g, r) {   // integral-image box blur
    const { w, h, d } = g, I = new Float64Array((w + 1) * (h + 1)), out = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += d[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
    for (let y = 0; y < h; y++) { const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1); for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0)); } }
    return { ...g, d: out };
  }
  function otsu(d) { const hist = new Float64Array(256); for (let i = 0; i < d.length; i++) hist[d[i]]++; let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let wb = 0, sb = 0, best = 0, th = 127; for (let t = 0; t < 256; t++) { wb += hist[t]; if (!wb) continue; const wf = d.length - wb; if (!wf) break; sb += t * hist[t]; const mb = sb / wb, mf = (sum - sb) / wf, v = wb * wf * (mb - mf) * (mb - mf); if (v > best) { best = v; th = t; } } return th; }
  // ---------- MRZ localisation ----------
  function candidates(g, unitOverride) {
    const { w, h } = g, unit = unitOverride || Math.min(w, h) / 1000;   // the kernels follow the expected glyph size
    const ch = Math.max(5, Math.round(9 * unit)) | 1;   // expected glyph height range at this scale is wide: kernels stay moderate
    const closed = minF(maxF(g, ch * 2 + 1, ch), ch * 2 + 1, ch), bh = new Uint8ClampedArray(w * h);   // black-hat: dark text on light paper
    for (let i = 0; i < bh.length; i++) bh[i] = closed.d[i] - g.d[i];
    const gx = new Uint8ClampedArray(w * h); let mx = 1;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; const v = Math.abs(bh[i + 1] - bh[i - 1]) * 2 + Math.abs(bh[i - w + 1] - bh[i - w - 1]) + Math.abs(bh[i + w + 1] - bh[i + w - 1]); gx[i] = Math.min(255, v); if (v > mx) mx = v; }
    for (let i = 0; i < gx.length; i++) gx[i] = Math.min(255, gx[i] * 255 / Math.min(mx, 400));
    let m = minF(maxF({ w, h, d: gx }, Math.round(ch * 2.4) | 1, 3), Math.round(ch * 2.4) | 1, 3);   // close along the line: characters merge, lines stay apart
    const th = Math.max(40, otsu(m.d)), bin = new Uint8Array(w * h); for (let i = 0; i < bin.length; i++) bin[i] = m.d[i] > th ? 1 : 0;
    // connected components (4-neighbour, iterative) with moments
    const lab = new Int32Array(w * h), comps = [], stack = new Int32Array(w * h); let next = 0;
    for (let s = 0; s < bin.length; s++) {
      if (!bin[s] || lab[s]) continue; next++; let sp = 0; stack[sp++] = s; lab[s] = next; let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
      while (sp) { const p = stack[--sp], x = p % w, y = (p / w) | 0; n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        if (x > 0 && bin[p - 1] && !lab[p - 1]) { lab[p - 1] = next; stack[sp++] = p - 1; } if (x < w - 1 && bin[p + 1] && !lab[p + 1]) { lab[p + 1] = next; stack[sp++] = p + 1; }
        if (y > 0 && bin[p - w] && !lab[p - w]) { lab[p - w] = next; stack[sp++] = p - w; } if (y < h - 1 && bin[p + w] && !lab[p + w]) { lab[p + w] = next; stack[sp++] = p + w; } }
      if (n < 60) continue;
      const cx = sx / n, cy = sy / n, cxx = sxx / n - cx * cx, cyy = syy / n - cy * cy, cxy = sxy / n - cx * cy, ang = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      const l1 = (cxx + cyy) / 2 + Math.sqrt(((cxx - cyy) / 2) ** 2 + cxy * cxy), l2 = (cxx + cyy) / 2 - Math.sqrt(((cxx - cyy) / 2) ** 2 + cxy * cxy);
      const len = Math.sqrt(12 * Math.max(l1, 1)), thick = Math.sqrt(12 * Math.max(l2, 0.25));
      if (len > 0.18 * Math.min(w, h) && len / thick > 9 && Math.abs(ang) < Math.PI / 5) comps.push({ id: next, n, cx, cy, ang, len, thick });
    }
    // exact extents along / across each strip
    const ux = c => Math.cos(c.ang), uy = c => Math.sin(c.ang);
    for (const c of comps) { c.t0 = 1e9; c.t1 = -1e9; c.n0 = 1e9; c.n1 = -1e9; }
    if (comps.length) { const by = new Map(comps.map(c => [c.id, c])); for (let p = 0; p < lab.length; p++) { const c = by.get(lab[p]); if (!c) continue; const x = p % w - c.cx, y = ((p / w) | 0) - c.cy, t = x * ux(c) + y * uy(c), nn = -x * uy(c) + y * ux(c);
      if (t < c.t0) c.t0 = t; if (t > c.t1) c.t1 = t; if (nn < c.n0) c.n0 = nn; if (nn > c.n1) c.n1 = nn; } }
    // pairs of parallel strips of similar length, one under the other, about one line apart
    const pairs = [];
    for (let i = 0; i < comps.length; i++) for (let j = 0; j < comps.length; j++) {
      if (i === j) continue; const a = comps[i], b = comps[j], da = Math.abs(a.ang - b.ang); if (da > 0.08) continue;
      const L = Math.min(a.t1 - a.t0, b.t1 - b.t0) / Math.max(a.t1 - a.t0, b.t1 - b.t0); if (L < 0.72) continue;
      const nx = -uy(a), ny = ux(a), off = (b.cx - a.cx) * nx + (b.cy - a.cy) * ny; if (off <= 0) continue;   // b below a (in the strip's frame)
      const th = (a.n1 - a.n0 + b.n1 - b.n0) / 2; if (off < th * 0.9 || off > th * 3.2) continue;
      const along = (b.cx - a.cx) * ux(a) + (b.cy - a.cy) * uy(a); if (Math.abs(along) > 0.18 * (a.t1 - a.t0)) continue;
      pairs.push({ a, b, score: (a.t1 - a.t0) * L * (1 - da * 5) });
    }
    pairs.sort((x, y) => y.score - x.score); return pairs.slice(0, 3);
  }
  // quadrilateral around both lines (each line keeps its own ends, so keystone is corrected), in detection-image coordinates
  function quadOf(pr, mAlong, mAcross) {
    const end = (c, t, nn) => [c.cx + t * Math.cos(c.ang) - nn * Math.sin(c.ang), c.cy + t * Math.sin(c.ang) + nn * Math.cos(c.ang)];
    const { a, b } = pr, ea = (a.t1 - a.t0) * mAlong, eb = (b.t1 - b.t0) * mAlong, ha = (a.n1 - a.n0) * mAcross, hb = (b.n1 - b.n0) * mAcross;
    return [end(a, a.t0 - ea, a.n0 - ha), end(a, a.t1 + ea, a.n0 - ha), end(b, b.t1 + eb, b.n1 + hb), end(b, b.t0 - eb, b.n1 + hb)];
  }
  // tries, cheapest first: upright, sideways, larger scale (a small passport in the frame), and tilted +-18 degrees; stops at the first hit
  function locate(canvas) {
    const out = [], plans = [[0, 1000], [90, 1000], [0, 1700], [18, 1100], [-18, 1100], [90, 1700]];
    for (const [deg, side] of plans) {
      const rad = deg * Math.PI / 180, cs = Math.abs(Math.cos(rad)), sn = Math.abs(Math.sin(rad)), W = Math.round(canvas.width * cs + canvas.height * sn), H = Math.round(canvas.width * sn + canvas.height * cs);
      let c = canvas; if (deg) { c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.translate(W / 2, H / 2); x.rotate(rad); x.drawImage(canvas, -canvas.width / 2, -canvas.height / 2); }
      const k = Math.min(1, side / Math.min(c.width, c.height), 2400 / Math.max(c.width, c.height)), g = grey(c, Math.max(c.width, c.height) * k);
      // a larger scale is tried for a small passport in the frame: its glyphs are small, so the kernels keep the base (1000 px) size
      const ps = candidates(g, side > 1000 ? 1 : undefined); if (deg) c.width = 0;
      for (const p of ps) {
        let q = quadOf(p, 0.012, 0.55).map(([x, y]) => [x / g.scale, y / g.scale]);
        if (deg) q = q.map(([x, y]) => { const dx = x - W / 2, dy = y - H / 2; return [dx * Math.cos(-rad) - dy * Math.sin(-rad) + canvas.width / 2, dx * Math.sin(-rad) + dy * Math.cos(-rad) + canvas.height / 2]; });   // back to the photo
        out.push({ quad: q, turn: deg, score: p.score / g.scale, lineLength: (p.a.t1 - p.a.t0) / g.scale, glyphHeight: (p.a.n1 - p.a.n0) / g.scale, angle: p.a.ang * 180 / Math.PI - deg });
      }
      if (out.length) break;
    }
    out.sort((x, y) => y.score - x.score); return out;
  }
  // ---------- homography ----------
  function solve(A, b) { const n = b.length; for (let i = 0; i < n; i++) { let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; } }
    const x = new Array(n); for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; } return x; }
  function homography(from, to) {   // maps from[k] -> to[k], 4 points
    const A = [], b = []; for (let k = 0; k < 4; k++) { const [x, y] = from[k], [u, v] = to[k]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u); A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v); }
    const h = solve(A, b); return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }
  const apply = (H, x, y) => { const z = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / z, (H[3] * x + H[4] * y + H[5]) / z]; };
  // warp quad q (source canvas coordinates) to a W x H grey image, bilinear, reading only the needed part of the source
  function warpQuad(src, q, W, H) {
    const xs = q.map(p => p[0]), ys = q.map(p => p[1]), x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2), y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2);
    const x1 = Math.min(src.width, Math.ceil(Math.max(...xs)) + 2), y1 = Math.min(src.height, Math.ceil(Math.max(...ys)) + 2), cw = Math.max(1, x1 - x0), chh = Math.max(1, y1 - y0);
    const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, cw, chh).data, Hm = homography([[0, 0], [W, 0], [W, H], [0, H]], q), d = new Uint8ClampedArray(W * H);
    for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
      let [x, y] = apply(Hm, u + 0.5, v + 0.5); x -= x0 + 0.5; y -= y0 + 0.5;
      if (x < 0 || y < 0 || x >= cw - 1 || y >= chh - 1) { d[v * W + u] = 255; continue; }
      const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, i = (iy * cw + ix) * 4, g = k => (sd[k] * 77 + sd[k + 1] * 150 + sd[k + 2] * 29) >> 8;
      const a = g(i), b = g(i + 4), c = g(i + cw * 4), e = g(i + cw * 4 + 4); d[v * W + u] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
    }
    return { d, w: W, h: H };
  }
  function warpMrz(src, loc) {
    const q = loc.quad, top = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), side = (Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) + Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1])) / 2;
    const W = Math.round(CHARS * PITCH * 1.024), H = Math.max(60, Math.round(W * side / Math.max(1, top)));   // the quad has ~1.2 % margin on each end
    return { ...warpQuad(src, q, W, H), sourcePitch: top / CHARS / 1.024 };
  }
  // data page from the MRZ (TD3): MRZ text ~ 111.8 mm wide inside a 125 mm page; the page reaches ~ 62 mm above the MRZ top
  function pageQuad(loc) {
    const q = loc.quad, Hm = homography([[0, 0], [1, 0], [1, 1], [0, 1]], q), hgt = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) / Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);
    const up = 0.68 / Math.max(hgt, 0.05), dn = 1 + 0.035 / Math.max(hgt, 0.05);
    return [[-0.06, -up], [1.06, -up], [1.06, dn], [-0.06, dn]].map(([x, y]) => apply(Hm, x, y));
  }
  // ---------- light ----------
  function normalize(g) {   // divide by the local paper brightness: shadows and gradients disappear, ink stays dark
    const k = Math.max(15, Math.round(g.h / 3)) | 1, bg = boxBlur(maxF(g, k, k), Math.round(k / 2)), d = new Uint8ClampedArray(g.d.length);
    for (let i = 0; i < d.length; i++) d[i] = Math.min(255, g.d[i] * 255 / Math.max(30, bg.d[i]));
    const hist = new Uint32Array(256); for (const v of d) hist[v]++; let lo = 0, acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > d.length * 0.01) { lo = v; break; } }
    for (let i = 0; i < d.length; i++) d[i] = Math.max(0, Math.min(255, (d[i] - lo) * 255 / Math.max(40, 235 - lo)));
    return { ...g, d };
  }
  function bradley(g, t) {   // adaptive threshold (strong shadows, uneven print)
    const r = Math.max(8, Math.round(g.h / 6)), m = boxBlur(g, r), d = new Uint8ClampedArray(g.d.length), tt = 1 - (t || 0.14);
    for (let i = 0; i < d.length; i++) d[i] = g.d[i] < m.d[i] * tt ? 0 : 255; return { ...g, d };
  }
  function sharpen(g) { const b = boxBlur(g, 2), d = new Uint8ClampedArray(g.d.length); for (let i = 0; i < d.length; i++) d[i] = g.d[i] * 1.8 - b.d[i] * 0.8; return { ...g, d }; }
  function rotate180(g) { const d = new Uint8ClampedArray(g.d.length); for (let i = 0; i < d.length; i++) d[i] = g.d[d.length - 1 - i]; return { ...g, d }; }
  function crop(g, y0, y1) { y0 = Math.max(0, y0 | 0); y1 = Math.min(g.h, y1 | 0); return { d: g.d.slice(y0 * g.w, y1 * g.w), w: g.w, h: y1 - y0, y0 }; }
  function padWhite(g, p) { const w = g.w + 2 * p, h = g.h + 2 * p, d = new Uint8ClampedArray(w * h).fill(255); for (let y = 0; y < g.h; y++) d.set(g.d.subarray(y * g.w, y * g.w + g.w), (y + p) * w + p); return { d, w, h, pad: p }; }
  // the two MRZ lines by row ink profile
  function splitLines(g) {
    const prof = new Float64Array(g.h); for (let y = 0; y < g.h; y++) { let s = 0; for (let x = 0; x < g.w; x++) s += 255 - g.d[y * g.w + x]; prof[y] = s; }
    const sorted = Array.from(prof).sort((a, b) => a - b), base = sorted[Math.floor(g.h * 0.1)], mx = sorted[g.h - 1] - base, runs = []; let st = -1;   // paper texture raises the floor: measure above it
    for (let y = 0; y <= g.h; y++) { const on = y < g.h && prof[y] - base > mx * 0.25; if (on && st < 0) st = y; if (!on && st >= 0) { let a = 0; for (let k = st; k < y; k++) a += prof[k] - base; runs.push({ y0: st, y1: y, a }); st = -1; } }
    const two = runs.sort((p, q) => q.a - p.a).slice(0, 2).sort((p, q) => p.y0 - q.y0); if (two.length < 2) return null;
    const lh = Math.max(two[0].y1 - two[0].y0, two[1].y1 - two[1].y0), mid = (two[0].y1 + two[1].y0) / 2;
    return [crop(g, Math.max(0, two[0].y0 - lh * 0.35), Math.min(mid + 2, two[0].y1 + lh * 0.35)), crop(g, Math.max(mid - 2, two[1].y0 - lh * 0.35), Math.min(g.h, two[1].y1 + lh * 0.35))];
  }
  // ---------- glyphs of one MRZ line: connected components + OCR-B chevron test ----------
  // OCR-B '<' is an open chevron: ink on the left only around mid-height (the apex), ink on the right at the top and bottom, nothing
  // in the right middle. K, L, E, C, I (what a general OCR model reads instead) all have a full left stroke or a filled right middle.
  // On straightened synthetic OCR-B lines this rule recognised 386 of 387 chevrons with 3 false alarms (removed below by the OCR vote).
  function glyphs(line) {
    const { w, h, d } = line, th = otsu(d), bin = new Uint8Array(w * h); for (let i = 0; i < bin.length; i++) bin[i] = d[i] < th ? 1 : 0;
    const lab = new Int32Array(w * h), st = new Int32Array(w * h), out = []; let id = 0;
    for (let s0 = 0; s0 < bin.length; s0++) {
      if (!bin[s0] || lab[s0]) continue; id++; let sp = 0; st[sp++] = s0; lab[s0] = id; let x0 = w, x1 = 0, y0 = h, y1 = 0, n = 0;
      while (sp) { const p = st[--sp], x = p % w, y = (p / w) | 0; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if ((dx || dy) && xx >= 0 && yy >= 0 && xx < w && yy < h) { const q = yy * w + xx; if (bin[q] && !lab[q]) { lab[q] = id; st[sp++] = q; } } } }
      if (n > 8) out.push({ id, x0, x1, y0, y1, n });
    }
    const hmax = out.length ? out.map(g => g.y1 - g.y0 + 1).sort((a, b) => b - a)[Math.min(out.length - 1, 5)] : 0;
    const gl = out.filter(g => g.y1 - g.y0 + 1 > hmax * 0.45 && g.y1 - g.y0 + 1 < hmax * 1.6);
    for (const g of gl) {
      const W = g.x1 - g.x0 + 1, H = g.y1 - g.y0 + 1, at = (x, y) => lab[(g.y0 + y) * w + g.x0 + x] === g.id;
      let leftRows = 0, rt = false, rb = false, rm = false, apexOff = 0, apexN = 0, midRows = 0;
      const c0 = Math.floor(W * 0.4), c1 = Math.max(c0 + 1, Math.ceil(W * 0.6));
      for (let y = 0; y < H; y++) { let L = false, M = false; for (let x = 0; x < Math.max(1, Math.floor(W * 0.3)); x++) if (at(x, y)) L = true; if (L) leftRows++;
        for (let x = c0; x < c1; x++) if (at(x, y)) M = true; if (M) midRows++;
        for (let x = Math.floor(W * 0.65); x < W; x++) if (at(x, y)) { if (y < H * 0.25) rt = true; else if (y >= H * 0.75) rb = true; else if (y >= H * 0.4 && y < H * 0.6) rm = true; }
        for (let x = 0; x < Math.max(1, Math.round(W * 0.12)); x++) if (at(x, y)) { apexOff = Math.max(apexOff, Math.abs((y + 0.5) / H - 0.5)); apexN++; } }
      // + the leftmost ink is ONLY around the middle (the apex; an I has its serifs there, at the top and bottom), and no stroke runs
      //   (measured: '<' under 0.28, OCR-B I 0.45-0.48)
      g.chevron = H >= 6 && W >= 4 && W / H > 0.45 && W / H < 1.1 && leftRows / H < 0.5 && rt && rb && !rm && apexN > 0 && apexOff < 0.28;
      g.cx = (g.x0 + g.x1) / 2;
    }
    return gl.sort((a, b) => a.cx - b.cx);
  }
  // ---------- fixed-pitch slots ----------
  // symbols: [{ text, conf (0-100), x0, x1, choices: [{ text, conf }] }] in line-image pixels. Returns the 44 positions.
  // Pitch and start come from a least-squares fit of the glyph centres to their position numbers (two rounds), so a missing or
  // duplicated glyph never shifts the rest of the line.
  const LOOKS_LIKE_FILLER = new Set(['<', 'K', 'L', 'C', 'E', 'I', '(', 'X', 'Z', 'S']);
  function slots(line, symbols) {
    const gl = glyphs(line); let L, p, model = null;
    if (gl.length >= 20) {
      // pitch: most neighbours are exactly one position apart (a gap of two counts as two); start: the phase of all centres, then the
      // 44-position window that holds the most ink (a stain or page edge beside the line cannot shift the reading)
      const dif = []; for (let j = 1; j < gl.length; j++) dif.push(gl[j].cx - gl[j - 1].cx); const med = dif.slice().sort((a, b) => a - b)[dif.length >> 1];
      let ps = 0, pn = 0; for (const x of dif) { const k = Math.round(x / med); if (k >= 1 && k <= 3 && Math.abs(x / k - med) < med * 0.2) { ps += x / k; pn++; } } p = pn ? ps / pn : med;
      let sc = 0, ss = 0; for (const g of gl) { const a2 = 2 * Math.PI * g.cx / p; sc += Math.cos(a2); ss += Math.sin(a2); } const phase = ((Math.atan2(ss, sc) / (2 * Math.PI)) * p + p) % p;
      const ks = gl.map(g => Math.round((g.cx - phase) / p)), kmin = Math.min(...ks), kmax = Math.max(...ks), wt = gl.map(g => Math.sqrt(g.n)); let bestS = kmin, bestN = -1;
      for (let st0 = kmin; st0 <= Math.max(kmin, kmax - CHARS + 1); st0++) { let n = 0; ks.forEach((k, j) => { if (k >= st0 && k < st0 + CHARS) n += wt[j]; }); if (n > bestN) { bestN = n; bestS = st0; } }
      L = phase + bestS * p - p / 2;
      // the spacing is not perfectly even (what is left of the photo's perspective): centre(k) = a + b k + c k^2, fitted to the glyphs.
      // With all 44 glyphs present they simply take positions 0..43 in order.
      let K = gl.length === CHARS ? gl.map((_, j) => j) : gl.map(g => Math.round((g.cx - L) / p - 0.5));
      for (let round = 0; round < 3; round++) {
        const use = gl.map((g, j) => [K[j], g.cx]).filter(([k]) => k >= 0 && k < CHARS); if (use.length < 10) break;
        let S = [0, 0, 0, 0, 0], T = [0, 0, 0]; for (const [k, x] of use) { const t = k + 0.5; S[0]++; S[1] += t; S[2] += t * t; S[3] += t ** 3; S[4] += t ** 4; T[0] += x; T[1] += x * t; T[2] += x * t * t; }
        const c = solve([[S[0], S[1], S[2]], [S[1], S[2], S[3]], [S[2], S[3], S[4]]], T.slice()); if (!c.every(Number.isFinite)) break;
        model = k => c[0] + c[1] * (k + 0.5) + c[2] * (k + 0.5) * (k + 0.5);
        if (gl.length === CHARS) break;
        K = gl.map(g => { let bk = 0, bd = 1e9; for (let k = 0; k < CHARS; k++) { const d2 = Math.abs(model(k) - g.cx); if (d2 < bd) { bd = d2; bk = k; } } return bk; });
      }
      if (model) { L = model(0) - (model(1) - model(0)) / 2; p = (model(CHARS - 1) - model(0)) / (CHARS - 1); }
    }
    else { const xs = symbols.map(s => [s.x0, s.x1]).flat(); L = xs.length ? Math.min(...xs) : 0; p = Math.max(4, ((xs.length ? Math.max(...xs) : line.w) - L + 1) / CHARS); }
    const centres = Array.from({ length: CHARS }, (_, k) => model ? model(k) : L + (k + 0.5) * p);
    const at = cx => { let bk = -1, bd = p * 0.75; for (let k = 0; k < CHARS; k++) { const d2 = Math.abs(centres[k] - cx); if (d2 < bd) { bd = d2; bk = k; } } return bk; }, out = Array.from({ length: CHARS }, () => null);
    for (const s of symbols) {
      if (!s.text) continue; const span = Math.max(1, Math.round((s.x1 - s.x0) / p)), c00 = at((s.x0 + s.x1) / 2); if (c00 < 0) continue; const c0 = c00 - ((span - 1) >> 1);
      for (let k = 0; k < span; k++) { const i = c0 + k; if (i < 0 || i >= CHARS) continue; const cand = { ch: span > 1 && s.text !== '<' ? '?' : s.text[0], conf: s.conf / 100 * (span > 1 ? 0.5 : 1), alts: (s.choices || []).map(c => c.text[0]).filter(Boolean) };
        if (!out[i] || cand.conf > out[i].conf) out[i] = cand; }
    }
    // the shape decides between '<' and the letters a general model confuses it with; a confident other letter keeps its place
    const glyphAt = Array.from({ length: CHARS }, () => null); for (const g of gl) { const i = at(g.cx); if (i >= 0 && i < CHARS && (!glyphAt[i] || g.n > glyphAt[i].n)) glyphAt[i] = g; }
    for (let i = 0; i < CHARS; i++) {
      const g = glyphAt[i], o = out[i];
      if (g && g.chevron && (!o || LOOKS_LIKE_FILLER.has(o.ch) || o.conf < 0.85)) out[i] = { ch: '<', conf: o && o.ch === '<' ? Math.max(o.conf, 0.95) : 0.9, alts: o && o.ch !== '<' ? [o.ch] : [], shape: true };
      else if (g && !g.chevron && o && o.ch === '<' && o.conf < 0.6) out[i] = { ...o, conf: 0.3 };   // read '<' but shaped like a letter: uncertain
      else if (!o && g) out[i] = { ch: '?', conf: 0, inferred: true };   // ink without a character: read alone later
      else if (!o && !g) out[i] = { ch: '<', conf: 0.5, inferred: true, blank: true };
    }
    return { text: out.map(o => o.ch).join(''), pos: out, pitch: p, left: L, right: L + p * CHARS, glyphs: gl.length, centres };
  }
  window.MiriVision = Object.freeze({ grey, toCanvas, locate, warpMrz, warpQuad, pageQuad, normalize, bradley, sharpen, rotate180, splitLines, padWhite, slots, glyphs, homography, apply, PITCH, CHARS });
})();
