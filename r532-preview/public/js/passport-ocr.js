'use strict';
// R7.2 passport reading IN THE BROWSER (window.MiriPassportOCR). Nothing leaves the device: no upload, no external OCR, no AI service.
// Engine: Tesseract.js 5 (Apache-2.0) + eng LSTM model, self-hosted under /vendor/ocr-5.1.1/, loaded only when a person presses "scan".
// Pipeline: file check (real content, size, dimensions) -> decode (JPEG/PNG/WebP; HEIC/HEIF where the browser can decode it; single-page
// PDF via the self-hosted PDF.js) -> quality hints (blur, glare, darkness) -> MRZ search over 4 orientations and small tilt corrections
// -> ICAO check digits (MiriMRZ) -> optional printed-text cross-check. Images live only in memory; wipe() clears canvases and the worker.
(() => {
  const BASE = '/vendor/ocr-5.1.1/', PDFJS = '/vendor/pdfjs-4.10.38/';
  const MAX_BYTES = 15 * 1024 * 1024, MIN_W = 600, MIN_H = 400, MAX_SIDE = 12000, WORK_SIDE = 2000;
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
  // ---------- decode to a canvas (EXIF orientation applied by the browser) ----------
  async function toCanvas(src) {
    let bmp;
    if (src instanceof HTMLCanvasElement) bmp = src;
    else {
      const kind = await sniff(src);
      if (kind === 'pdf') bmp = await pdfFirstPage(src);
      else { try { bmp = await createImageBitmap(src, { imageOrientation: 'from-image' }); } catch (e) { throw err(kind === 'heic' ? 'HEIC_NOT_SUPPORTED_HERE' : 'CORRUPTED_IMAGE'); } }
    }
    const w = bmp.width, h = bmp.height;
    if (!w || !h) throw err('CORRUPTED_IMAGE'); if (w > MAX_SIDE || h > MAX_SIDE) throw err('IMAGE_TOO_LARGE');
    if (Math.max(w, h) < MIN_W || Math.min(w, h) < MIN_H) throw err('IMAGE_TOO_SMALL');
    const k = Math.min(1, WORK_SIDE / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, c.width, c.height); if (bmp.close) bmp.close();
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
  async function ocr(canvas, whitelist) {
    const w = await engine();
    if (whitelist === false) await w.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' });
    try { const r = await w.recognize(canvas); return r.data.text || ''; }
    finally { if (whitelist === false) await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<', tessedit_pageseg_mode: '6' }); }
  }
  // ---------- read a passport ----------
  // src: File | HTMLCanvasElement ; opts: { lookup, now, onStage(stage), budgetMs, crossCheck }
  async function read(src, opts = {}) {
    const t0 = Date.now(), budget = opts.budgetMs || 30000, stage = s => { if (opts.onStage) opts.onStage(s); };
    stage('decode'); const page = await toCanvas(src), q = quality(page); stage('engine'); await engine((s, p) => opts.onStage && opts.onStage('engine', p));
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
    const out = { found: !!best, quality: q, attempts, ms: Date.now() - t0, result: best };
    // printed page cross-check (document number + surname must also appear in the visual zone); a "not_found" only asks for review
    if (best && best.ok && opts.crossCheck !== false && Date.now() - t0 < budget) {
      stage('visual');
      try { const r0 = best.orientation ? rotated(page, best.orientation) : page, top = crop(r0, 0, 0, r0.width, Math.round(r0.height * 0.72)); if (r0 !== page) r0.width = 0;
        const v = prep(top, 1600); top.width = 0; const vt = await ocr(v, false); v.width = 0;
        out.visual = window.MiriMRZ.visualCrossCheck(vt, best.fields);
      } catch (_) { out.visual = null; }
    }
    page.width = 0; page.height = 0; return out;
  }
  // a keyboard-wedge MRZ reader (or a person) types/pastes the two lines: same checks, no image at all
  function readText(text, opts = {}) { const lines = window.MiriMRZ.findTD3(text, true); if (!lines) return { found: false }; return { found: true, result: window.MiriMRZ.parseBest(lines[0], lines[1], opts), quality: null }; }
  window.MiriPassportOCR = Object.freeze({ sniff, toCanvas, read, readText, quality, release, rotated, crop, _prep: prep, _engine: engine });
})();
