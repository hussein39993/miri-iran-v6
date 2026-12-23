'use strict';
// R7.2 passport reading IN THE BROWSER (window.MiriPassportOCR). Nothing leaves the device: no upload, no external OCR, no AI service.
// Engine: Tesseract.js 5 (Apache-2.0) + eng LSTM model, self-hosted under /vendor/ocr-5.1.1/, loaded only when a person presses "scan".
// Pipeline: file check (real content, size, dimensions) -> decode (JPEG/PNG/WebP; HEIC/HEIF where the browser can decode it; single-page
// PDF via the self-hosted PDF.js) -> quality hints (blur, glare, darkness) -> MRZ search over 4 orientations and small tilt corrections
// -> ICAO check digits (MiriMRZ) -> optional printed-text cross-check. Images live only in memory; wipe() clears canvases and the worker.
(() => {
  const WL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<';
  const BASE = '/vendor/ocr-5.1.1/', PDFJS = '/vendor/pdfjs-4.10.38/';
  const MAX_BYTES = 25 * 1024 * 1024, MIN_W = 600, MIN_H = 400, MAX_SIDE = 12000, WORK_SIDE = 2000, FULL_SIDE = 4032;
  let worker = null, loading = null, idle = null, lastUse = 0;
  const err = (code, extra) => Object.assign(new Error(code), { code, ...extra });

  // ---------- file type by content (never by the name) ----------
  async function sniff(file) {
    if (!file || typeof file.size !== 'number') throw err('NO_FILE');
    if (file.size === 0) throw err('EMPTY_FILE'); if (file.size > MAX_BYTES) throw err('FILE_TOO_LARGE');
    const b = new Uint8Array(await file.slice(0, 16).arrayBuffer()), s = String.fromCharCode(...b);
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpeg';
    if (b[0] === 0x89 && s.slice(1, 4) === 'PNG') return 'png';
    if (s.slice(0, 4) === 'RIFF' && s.slice(8, 12) === 'WEBP') return 'webp';
    if (s.slice(4, 8) === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1|avif)/.test(s.slice(8, 12))) return s.slice(8, 12) === 'avif' ? 'avif' : 'heic';
    if (s.slice(0, 5) === '%PDF-') return 'pdf';
    throw err('UNSUPPORTED_FILE');
  }
  // iPhone Safari: some photos (HEIC from the library) open in an <img> even where createImageBitmap refuses them
  function viaImg(file) { return new Promise((ok, no) => { const u = URL.createObjectURL(file), im = new Image(); im.decoding = 'async';
    im.onload = () => { const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); URL.revokeObjectURL(u); ok(c); };
    im.onerror = () => { URL.revokeObjectURL(u); no(new Error('img')); }; im.src = u; }); }
  // ---------- decode to a canvas (EXIF orientation applied by the browser) ----------
  // maxSide: WORK_SIDE for the old search, FULL_SIDE (4032, an iPhone photo, ~12 MP: safe for iOS canvas limits) for the MRZ warp
  async function toCanvas(src, maxSide) {
    let bmp;
    if (src instanceof HTMLCanvasElement) bmp = src;
    else {
      const kind = await sniff(src);
      if (kind === 'pdf') bmp = await pdfFirstPage(src);
      else { try { bmp = await createImageBitmap(src, { imageOrientation: 'from-image' }); } catch (e) { bmp = await viaImg(src).catch(() => { throw err(kind === 'heic' ? 'HEIC_NOT_SUPPORTED_HERE' : 'CORRUPTED_IMAGE'); }); } }
    }
    const w = bmp.width, h = bmp.height;
    if (!w || !h) throw err('CORRUPTED_IMAGE'); if (w > MAX_SIDE || h > MAX_SIDE) throw err('IMAGE_TOO_LARGE');
    if (Math.max(w, h) < MIN_W || Math.min(w, h) < MIN_H) throw err('IMAGE_TOO_SMALL');
    const k = Math.min(1, (maxSide || WORK_SIDE) / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, c.width, c.height); if (bmp.close) bmp.close(); else if (bmp instanceof HTMLCanvasElement && bmp !== src) bmp.width = 0;
    return c;
  }
  async function pdfFirstPage(file) {
    const lib = await import(PDFJS + 'pdf.min.mjs'); lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    let doc; try { doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true, enableXfa: false }).promise; } catch (e) { throw err('CORRUPTED_PDF'); }
    try {
      if (doc.numPages !== 1) throw err('PDF_MORE_THAN_ONE_PAGE');
      const pg = await doc.getPage(1), v0 = pg.getViewport({ scale: 1 }), sc = Math.min(4, 1800 / Math.max(v0.width, v0.height)), v = pg.getViewport({ scale: sc });
      const c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height);
      await pg.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; return c;
    } finally { doc.destroy(); }
  }
  // ---------- canvas helpers ----------
  function rotated(src, deg) {
    const r = deg * Math.PI / 180, s = Math.abs(Math.sin(r)), co = Math.abs(Math.cos(r)), w = src.width, h = src.height;
    const c = document.createElement('canvas'); c.width = Math.round(w * co + h * s); c.height = Math.round(w * s + h * co);
    const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.translate(c.width / 2, c.height / 2); x.rotate(r); x.drawImage(src, -w / 2, -h / 2); return c;
  }
  function crop(src, x0, y0, w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); c.getContext('2d', { willReadFrequently: true }).drawImage(src, x0, y0, w, h, 0, 0, c.width, c.height); return c; }
  // grey + contrast stretch (2..98 percentile) + upscale small text: what the MRZ OCR reads
  // mode 'pad' (default): enlarge only small text and add a white margin (Tesseract drops characters that touch the edge);
  // mode 'up': enlarge to targetW with no margin. Different glyph shapes fail differently, so read() tries both before giving up.
  function prep(src, targetW, mode) {
    const up = mode === 'up', k = up ? Math.max(1, Math.min(2.5, targetW / src.width)) : src.width < targetW * 0.6 ? Math.min(2.5, targetW * 0.75 / src.width) : 1;
    const pad = up ? 0 : Math.round(Math.max(24, src.height * k * 0.06));
    const c = document.createElement('canvas'); c.width = Math.round(src.width * k) + 2 * pad; c.height = Math.round(src.height * k) + 2 * pad;
    const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(src, pad, pad, c.width - 2 * pad, c.height - 2 * pad);
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data, hist = new Uint32Array(256), g = new Uint8Array(c.width * c.height);
    for (let i = 0, j = 0; i < p.length; i += 4, j++) { const v = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0; g[j] = v; hist[v]++; }
    const n = g.length; let lo = 0, hi = 255, acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.02) { lo = v; break; } } acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > n * 0.02) { hi = v; break; } }
    const span = Math.max(1, hi - lo); for (let i = 0, j = 0; i < p.length; i += 4, j++) { const v = Math.max(0, Math.min(255, (g[j] - lo) * 255 / span)); p[i] = p[i + 1] = p[i + 2] = v; }
    x.putImageData(d, 0, 0); return c;
  }
  // quality hints: sharpness (variance of the Laplacian on a small grey copy), glare (share of burnt-out pixels), darkness
  function quality(src) {
    const s = Math.min(1, 640 / Math.max(src.width, src.height)), c = crop(src, 0, 0, src.width, src.height), w = Math.round(src.width * s), h = Math.round(src.height * s);
    const t = document.createElement('canvas'); t.width = w; t.height = h; const x = t.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, w, h); c.width = 0;
    const p = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h); let bright = 0, sum = 0, sq = 0;
    for (let i = 0, j = 0; i < p.length; i += 4, j++) { const v = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; g[j] = v; sum += v; sq += v * v; if (v > 248) bright++; }
    let m = 0, m2 = 0, k = 0; for (let y = 1; y < h - 1; y++) for (let xx = 1; xx < w - 1; xx++) { const i = y * w + xx, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; m += l; m2 += l * l; k++; }
    t.width = 0; const varL = k ? m2 / k - (m / k) ** 2 : 0;
    const mean = sum / (w * h), contrast = Math.sqrt(Math.max(0, sq / (w * h) - mean * mean));   // a flat image (blank page, wall) has almost no contrast
    return { sharpness: Math.round(varL), contrast: Math.round(contrast), glare: bright / (w * h), brightness: mean, flat: contrast < 10, blurry: varL < 40, dark: mean < 60, shiny: bright / (w * h) > 0.06 };
  }
  // ---------- OCR engine (lazy, one worker per page, released after 2 idle minutes) ----------
  function loadScript(src) { return new Promise((ok, no) => { if (window.Tesseract) return ok(); const s = document.createElement('script'); s.src = src; s.async = true; s.onload = ok; s.onerror = () => no(err('OCR_ENGINE_LOAD_FAILED')); document.head.append(s); }); }
  async function engine(onProgress) {
    lastUse = Date.now();
    if (worker) return worker;
    if (!loading) loading = (async () => {
      await loadScript(BASE + 'tesseract.min.js');
      const w = await window.Tesseract.createWorker('eng', 1 /* LSTM only */, { workerPath: BASE + 'worker.min.js', corePath: BASE, langPath: BASE.replace(/\/$/, ''), gzip: true, workerBlobURL: false,
        logger: m => { if (onProgress && m && typeof m.progress === 'number') onProgress(m.status, m.progress); } });
      await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<', tessedit_pageseg_mode: '6', preserve_interword_spaces: '0' });
      worker = w; if (!idle) idle = setInterval(() => { if (worker && Date.now() - lastUse > 120000) release(); }, 30000); return w;
    })().catch(e => { loading = null; throw e.code ? e : err('OCR_ENGINE_LOAD_FAILED'); });
    return loading;
  }
  async function release() { const w = worker; worker = null; loading = null; if (idle) { clearInterval(idle); idle = null; } if (w) { try { await w.terminate(); } catch (_) { /* gone */ } } }
  // one MRZ line (PSM 7) with every character's box, confidence and alternatives (lstm_choice_mode 2)
  let mode = 'block';
  async function setMode(m) { if (mode === m) return; const w = await engine();
    await w.setParameters(m === 'line' ? { tessedit_char_whitelist: WL, tessedit_pageseg_mode: '7', lstm_choice_mode: '2' } : m === 'char' ? { tessedit_char_whitelist: WL, tessedit_pageseg_mode: '10', lstm_choice_mode: '2' } : { tessedit_char_whitelist: WL, tessedit_pageseg_mode: '6', lstm_choice_mode: '0' }); mode = m; }
  async function ocrSymbols(canvas, m) {
    await setMode(m || 'line'); const w = await engine(), r = await w.recognize(canvas, {}, { blocks: true, text: true }), out = [];
    for (const b of r.data.blocks || []) for (const pa of b.paragraphs || []) for (const ln of pa.lines || []) for (const wd of ln.words || []) for (const sy of wd.symbols || [])
      out.push({ text: sy.text, conf: sy.confidence, x0: sy.bbox.x0, x1: sy.bbox.x1, choices: (sy.choices || []).filter(c => c.text && c.text !== sy.text).map(c => ({ text: c.text, conf: c.confidence })) });
    return out.sort((a, b) => a.x0 - b.x0);
  }
  async function ocr(canvas, whitelist) {
    const w = await engine();
    if (whitelist === false) await w.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' });
    else await setMode('block');
    try { const r = await w.recognize(canvas); return r.data.text || ''; }
    finally { if (whitelist === false) { mode = ''; await setMode('block'); } }
  }
  // ---------- R7.2.1 geometric MRZ reading (MiriVision): locate -> straighten -> 2 lines -> 44 fixed positions -> vote -> check digits ----
  const DIGIT_POS = new Set([9, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24, 25, 26, 27, 42, 43]);   // line 2 positions that are always digits
  const FIELD_OF_L2 = i => i < 10 ? 'documentNumber' : i < 13 ? 'nationality' : i < 20 ? 'birthDate' : i === 20 ? 'gender' : i < 28 ? 'documentExpiry' : null;
  async function readLines(g) {
    const sp = window.MiriVision.splitLines(g); if (!sp) return null; const out = [];
    for (const ln of sp) {
      const P = 16, pc = window.MiriVision.toCanvas(window.MiriVision.padWhite(ln, P)), sy = (await ocrSymbols(pc)).map(x => ({ ...x, x0: x.x0 - P, x1: x.x1 - P })); pc.width = 0;
      const sl = window.MiriVision.slots(ln, sy);
      // a position with ink but no character: read that one cell on its own (single-character mode)
      for (let i = 0; i < 44; i++) if (sl.pos[i].ch === '?') {
        const a = Math.max(0, Math.round(sl.left + (i - 0.15) * sl.pitch)), b = Math.min(ln.w, Math.round(sl.left + (i + 1.15) * sl.pitch)), cell = { w: b - a, h: ln.h, d: new Uint8ClampedArray((b - a) * ln.h) };
        for (let y = 0; y < ln.h; y++) cell.d.set(ln.d.subarray(y * ln.w + a, y * ln.w + b), y * cell.w);
        const cc = window.MiriVision.toCanvas(window.MiriVision.padWhite(cell, 12)), one = await ocrSymbols(cc, 'char'); cc.width = 0;
        if (one.length && one[0].text) sl.pos[i] = { ch: one[0].text[0], conf: one[0].conf / 100 * 0.8, alts: one[0].choices.map(c => c.text[0]), cell: true };
      }
      out.push(sl);
    }
    return out;
  }
  // every image treatment votes per position; the vote keeps each position's best alternatives for the check-digit repair
  function vote(votes, lines) {
    if (!votes) votes = [Array.from({ length: 44 }, () => ({})), Array.from({ length: 44 }, () => ({}))];
    lines.forEach((ln, li) => ln.pos.forEach((p, i) => { const v = votes[li][i]; v[p.ch] = (v[p.ch] || 0) + Math.max(0.05, p.conf); for (const a of p.alts || []) v[a] = (v[a] || 0) + 0.02; if (p.inferred) v._inf = (v._inf || 0) + 1; v._n = (v._n || 0) + 1; }));
    return votes;
  }
  function decide(votes) {
    return votes.map(line => line.map(v => { const e = Object.entries(v).filter(([k]) => k.length === 1).sort((a, b) => b[1] - a[1]), tot = e.reduce((s, x) => s + x[1], 0) || 1;
      return { ch: e.length ? e[0][0] : '<', conf: e.length ? e[0][1] / tot * Math.min(1, e[0][1] / Math.max(1, v._n || 1)) : 0, alts: e.slice(1, 4).map(x => x[0]), inferred: (v._inf || 0) >= (v._n || 1) }; }));
  }
  const SWAP = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', Z: '2', S: '5', G: '6', B: '8', A: '4', 0: 'O', 1: 'I', 2: 'Z', 4: 'A', 5: 'S', 6: 'G', 8: 'B' };
  // a failing check: change at most two weak positions of that field to one of their alternatives; accepted only if exactly ONE
  // combination makes the check digit agree (otherwise the field stays as read, and is flagged: no guessing)
  function repair(l2, pos, lookupOpts) {
    const parse = x => window.MiriMRZ.parseTD3(lookupOpts.l1, x, lookupOpts), base = parse(l2), fixedAt = [];
    let cur = l2;
    for (const [field, a, b] of [['documentNumber', 0, 10], ['birthDate', 13, 20], ['expiryDate', 21, 28], ['personalNumber', 28, 43], ['composite', 0, 44]]) {
      const r0 = parse(cur); if (r0.checks[field]) continue;
      // only characters the reader itself was unsure of may change: a crisp, confident digit is never "corrected" (a wrong check digit
      // on a clear print means the passport, not the reading, does not add up: it stays as read and the field is flagged)
      const weak = []; for (let i = a; i < b; i++) { const p = pos[i]; if (!(p.conf < 0.8 || p.inferred)) continue; const alts = new Set([...(p.alts || []), SWAP[p.ch]].filter(c => c && c !== p.ch && (!DIGIT_POS.has(i) || /[0-9]/.test(c)))); if (alts.size) weak.push({ i, alts: [...alts], conf: p.conf }); }
      weak.sort((x, y) => x.conf - y.conf); const W = weak.slice(0, 7), hits = [];
      const tryStr = str => { const r = parse(str); if (r.checks[field] && r.checksPassed >= r0.checksPassed) hits.push(str); };
      for (let x = 0; x < W.length; x++) for (const c of W[x].alts) { tryStr(cur.slice(0, W[x].i) + c + cur.slice(W[x].i + 1));
        for (let y = x + 1; y < W.length; y++) for (const d of W[y].alts) { let t = cur.slice(0, W[x].i) + c + cur.slice(W[x].i + 1); t = t.slice(0, W[y].i) + d + t.slice(W[y].i + 1); tryStr(t); } }
      const uniq = Array.from(new Set(hits)); if (uniq.length !== 1) continue;
      for (let i = 0; i < 44; i++) if (uniq[0][i] !== cur[i]) fixedAt.push(i); cur = uniq[0];
    }
    return { l2: cur, fixedAt, base };
  }
  function evaluate(dec, opts, reliable) {
    const l1a = dec[0].map(p => p.ch).join(''), l2a = dec[1].map(p => p.ch).join(''), o = { lookup: opts.lookup, now: opts.now, l1: l1a };
    // line 1 may still carry one extra glyph before the issuer (P<?IRQ): let the existing alignment repair compare both
    // country codes have no check digit: an unknown code is replaced only when the OCR alternatives give exactly ONE real code (flagged)
    const fixCode = (line, li, a) => { const code = line.slice(a, a + 3).replace(/<+$/, ''), L = opts.lookup && opts.lookup(code); if (L && (L.a2 || L.special)) return line;
      const opt = [0, 1, 2].map(k => [line[a + k], ...(dec[li][a + k].alts || []), SWAP[line[a + k]]].filter(c => c && /[A-Z<]/.test(c))), hits = new Set();
      for (const x of opt[0]) for (const y of opt[1]) for (const z of opt[2]) { const c = (x + y + z).replace(/<+$/, ''), r = opts.lookup && opts.lookup(c); if (r && r.a2) hits.add(x + y + z); }
      if (hits.size !== 1) return line; const h = [...hits][0]; codeFixed.add(li ? 'nationality' : 'documentCountry'); return line.slice(0, a) + h + line.slice(a + 3); };
    const codeFixed = new Set(); let l1b = fixCode(l1a, 0, 2), l2b = fixCode(l2a, 1, 10); o.l1 = l1b;
    // when every one of the 44 positions was found on both lines the alignment is known: the older "one glyph too many" repair
    // would only invent a shift (IRQ read as IRA then became IRN + a shortened name). It is used only when glyphs were missing.
    const rp = repair(l2b, dec[1], o), res = reliable ? window.MiriMRZ.parseTD3(l1b, rp.l2, { lookup: opts.lookup, now: opts.now }) : window.MiriMRZ.parseBest(l1b, rp.l2, { lookup: opts.lookup, now: opts.now });
    if (codeFixed.size) { res.warnings.push('COUNTRY_CODE_REPAIRED'); for (const f of codeFixed) res.review.push(f); }
    const review = new Set(res.review), l1a2 = l1b, weakAt = (li, i) => dec[li][i].conf < 0.6 || dec[li][i].inferred && dec[li][i].ch !== '<';
    for (const i of rp.fixedAt) { const f = FIELD_OF_L2(i); if (f) review.add(f); }
    if (rp.fixedAt.length) res.warnings.push('CHARACTER_REPAIRED_BY_CHECK_DIGIT');
    for (let i = 0; i < 44; i++) if (weakAt(1, i)) { const f = FIELD_OF_L2(i); if (f && !(res.checks[f === 'documentExpiry' ? 'expiryDate' : f] === true && !dec[1][i].inferred)) review.add(f); }
    const nameEnd = l1a2.indexOf('<<', 5);
    for (let i = 2; i < 44; i++) if (weakAt(0, i)) { if (i < 5) review.add('documentCountry'); else review.add(nameEnd < 0 || i < nameEnd ? 'lastName' : 'firstName'); }
    res.review = Array.from(review); res.lineConfidence = [dec[0], dec[1]].map(l => Math.round(100 * l.reduce((s, p) => s + p.conf, 0) / 44) / 100);
    return res;
  }
  async function readGeometric(full, work, opts, prog) {
    const V = window.MiriVision; if (!V) return null; prog('locate', 0.38);
    const locs = V.locate(work), f = full.width / work.width; if (!locs.length) return { found: false };
    let best = null, attempts = 0;
    for (const loc of locs.slice(0, 2)) {
      const L = { ...loc, quad: loc.quad.map(([x, y]) => [x * f, y * f]) }, raw = V.warpMrz(full, L), base = V.normalize(raw);
      const variants = [() => base, () => V.bradley(base), () => V.sharpen(base), () => V.normalize(V.sharpen(raw))];
      let votes = null, flip = null;
      for (let vi = 0; vi < variants.length; vi++) {
        prog('mrz', 0.45 + 0.4 * (vi + 1) / variants.length);
        let g = variants[vi](); if (flip) g = V.rotate180(g);
        let lines = await readLines(g); attempts++;
        if (flip === null) {   // first pass decides the orientation (an upside-down photo reads as nonsense the first way)
          // judged by the check digits and the document type letter: upside-down '>' marks can look like digits, never like passing checks
          const score = ls => { if (!ls) return -1; const r = window.MiriMRZ.parseTD3(ls[0].text, ls[1].text, { lookup: opts.lookup }); return r.checksPassed * 2 + (ls[0].text[0] === 'P' ? 3 : 0) + (ls[0].text[1] === '<' ? 1 : 0); };
          const up = score(lines);
          if (up < 11) { const l2 = await readLines(V.rotate180(g)); attempts++; if (score(l2) > up) { lines = l2; flip = true; } else flip = false; } else flip = false;
        }
        if (!lines) continue;
        votes = vote(votes, lines); const res = evaluate(decide(votes), opts, lines[0].glyphs >= 42 && lines[1].glyphs >= 42);
        res.diag = { glyphs1: lines[0].glyphs, glyphs2: lines[1].glyphs, unreadable1: (lines[0].text.match(/\?/g) || []).length, unreadable2: (lines[1].text.match(/\?/g) || []).length, angle: Math.round(loc.angle * 10) / 10 }; res.orientation = flip ? 180 : 0; res.variant = vi; res.located = true; res.pageQuad = V.pageQuad(flip ? { quad: [L.quad[2], L.quad[3], L.quad[0], L.quad[1]] } : L); res.mrzQuad = L.quad;   // upside down: the page lies on the other side
        if (!best || res.checksPassed > best.checksPassed || (res.checksPassed === best.checksPassed && res.review.length < best.review.length)) best = res;
        if (best.ok && best.checksPassed === 5 && best.lineConfidence[0] > 0.8 && vi >= 1) break;   // two treatments agree on a full reading
      }
      if (best && (best.ok && best.checksPassed === 5 || best.checksPassed >= 3)) break;   // the first strip pair is the MRZ: a second one is the printed text
    }
    return { found: !!best, result: best, attempts };
  }
  // printed page (visual zone) from the page quad: number, surname, given names and dates are compared with the MRZ
  async function readPrinted(full, quad) {
    const V = window.MiriVision, W = 1500, H = Math.round(W * 88 / 125), g = V.normalize(V.warpQuad(full, quad, W, H)), c = V.toCanvas(g);
    try { return await ocr(c, false); } finally { c.width = 0; }
  }
  // ---------- read a passport ----------
  // src: File | HTMLCanvasElement ; opts: { lookup, now, onStage(stage), budgetMs, crossCheck }
  async function read(src, opts = {}) {
    const t0 = Date.now(), budget = opts.budgetMs || 30000, stage = s => { if (opts.onStage) opts.onStage(s); };
    const prog = (s, p) => { if (opts.onStage) opts.onStage(s, p); };
    prog('decode', 0.04); const full = await toCanvas(src, FULL_SIDE), k = Math.min(1, WORK_SIDE / Math.max(full.width, full.height)), page = document.createElement('canvas');
    page.width = Math.round(full.width * k); page.height = Math.round(full.height * k); page.getContext('2d', { willReadFrequently: true }).drawImage(full, 0, 0, page.width, page.height);
    const work = page, q = quality(page);   // `page` (<= 2000 px) is used for detection and the older search; `full` for the MRZ warp
    prog('engine', 0.1); await engine((s, p) => prog('engine', 0.1 + 0.25 * (p || 0)));
    // R7.2.1: the geometric reader first; the older whole-image search only when it found nothing usable
    const geo = await readGeometric(full, work, opts, prog);
    if (geo && geo.found && geo.result.checksPassed >= 4) {
      const out = { found: true, quality: q, attempts: geo.attempts, ms: Date.now() - t0, result: geo.result, method: 'geometric', size: [full.width, full.height] };
      if (opts.crossCheck !== false && geo.result.ok) { prog('visual', 0.92); try { out.visual = window.MiriMRZ.visualCrossCheck(await readPrinted(full, geo.result.pageQuad), geo.result.fields); } catch (_) { out.visual = null; } }
      full.width = 0; page.width = 0; prog('done', 1); return out;
    }
    stage('mrz');
    const orders = page.height > page.width * 1.15 ? [90, 270, 0, 180] : [0, 180, 90, 270], tilts = [0, -3, 3, -6, 6];
    let best = null, attempts = 0;
    const tryOne = async (deg, band, mode) => {
      const r0 = deg ? rotated(page, deg) : page, y0 = Math.round(r0.height * (1 - band));
      const region = crop(r0, 0, y0, r0.width, r0.height - y0); if (r0 !== page) r0.width = 0;
      const img = prep(region, 1800, mode); region.width = 0; attempts++;
      const text = await ocr(img); img.width = 0;
      const lines = window.MiriMRZ.findTD3(text, true); if (!lines) return null;
      const res = window.MiriMRZ.parseBest(lines[0], lines[1], { lookup: opts.lookup, now: opts.now });
      res.orientation = deg; return res;
    };
    // stop at the first reading where every check digit agrees; otherwise keep the best one found inside the time budget
    // tilts outside, orientations inside: an upside-down page is found on the first pass. When no orientation shows even the shape
    // of two MRZ lines, tilt corrections are tried only for the two main orientations; a photo far too blurred to read stops at once.
    let anySeen = false;
    outer: for (const t of tilts) {
      if (t !== 0 && q.sharpness < 15) break;
      const os = t !== 0 && !anySeen ? orders.slice(0, 2) : orders, bands = t !== 0 && !anySeen ? [0.55] : [0.36, 0.55];
      for (const o of os) for (const band of bands) {
        let seen = false;
        for (const mode of ['pad', 'up']) {
          if (Date.now() - t0 > budget) break outer; stage('mrz');
          const r = await tryOne(o + t, band, mode);
          if (r && (!best || r.checksPassed > best.checksPassed || (r.checksPassed === best.checksPassed && r.warnings.length < best.warnings.length))) best = r;
          if (best && best.ok && best.checksPassed === 5) break outer;
          if (r) seen = anySeen = true;
        }
        if (seen) break;   // the two lines were found in this band: a taller band will not read them better
      }
    }
    if (geo && geo.found && (!best || geo.result.checksPassed >= best.checksPassed)) { best = geo.result; attempts += geo.attempts; }
    const out = { found: !!best, quality: q, attempts, ms: Date.now() - t0, result: best, method: best ? (best.located ? 'geometric' : 'search') : 'none', size: [full.width, full.height], located: !!(geo && geo.found) };
    // printed page cross-check (document number + surname must also appear in the visual zone); a "not_found" only asks for review
    if (best && best.ok && opts.crossCheck !== false && Date.now() - t0 < budget) {
      stage('visual');
      try { const r0 = best.orientation ? rotated(page, best.orientation) : page, top = crop(r0, 0, 0, r0.width, Math.round(r0.height * 0.72)); if (r0 !== page) r0.width = 0;
        const v = prep(top, 1600); top.width = 0; const vt = await ocr(v, false); v.width = 0;
        out.visual = window.MiriMRZ.visualCrossCheck(vt, best.fields);
      } catch (_) { out.visual = null; }
    }
    page.width = 0; page.height = 0; full.width = 0; prog('done', 1); return out;
  }
  // a keyboard-wedge MRZ reader (or a person) types/pastes the two lines: same checks, no image at all
  function readText(text, opts = {}) { const lines = window.MiriMRZ.findTD3(text, true); if (!lines) return { found: false }; return { found: true, result: window.MiriMRZ.parseBest(lines[0], lines[1], opts), quality: null }; }
  window.MiriPassportOCR = Object.freeze({ sniff, toCanvas, read, readText, quality, release, rotated, crop, _prep: prep, _engine: engine, _ocrSymbols: ocrSymbols });
})();
