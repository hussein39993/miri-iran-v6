'use strict';
// R7.2.1 per-field OCR accuracy on SYNTHETIC passport photos, in a real browser (Chrome) running the site's own scanner code.
//   node tools/ocr-accuracy.js PHOTO_DIR [OUT.json] [--only=substr] [--budget=ms]
// PHOTO_DIR holds photos.json from tests/fixtures/passports/generate_photos.py. For every field it counts:
//   exact      the value read equals the truth
//   flagged    the value is wrong or missing BUT the scanner asked the person to check that field (safe)
//   silent     the value is wrong and NOT flagged (dangerous: the number that must stay at 0)
//   missing    nothing found at all for the image (the person enters it by hand, with guidance)
const http = require('http'), fs = require('fs'), path = require('path');
const pw = (() => { for (const p of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { return require(p); } catch (_) { /* next */ } } throw new Error('playwright not found'); })();
const ROOT = path.join(__dirname, '..', 'r532-preview', 'public'), DIR = process.argv[2], OUT = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : null;
const only = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7), budget = Number((process.argv.find(a => a.startsWith('--budget=')) || '').slice(9)) || 30000;
const T = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
const FIELDS = ['lastName', 'firstName', 'documentNumber', 'nationality', 'documentCountry', 'birthDate', 'documentExpiry', 'gender'];
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]);
  if (u === '/h.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end('<!doctype html><meta charset=utf-8><input type=file id=f><script src="/js/country-picker.js"></script><script src="/js/mrz.js"></script><script src="/js/passport-vision.js"></script><script src="/js/passport-ocr.js"></script>'); }
  const f = path.join(ROOT, u); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
srv.listen(0, '127.0.0.1', async () => {
  const base = 'http://127.0.0.1:' + srv.address().port, b = await pw.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const p = await b.newPage(); p.on('pageerror', e => console.log('PAGEERR', e.message)); await p.goto(base + '/h.html'); await p.evaluate(() => MiriCountries.load());
  const man = JSON.parse(fs.readFileSync(path.join(DIR, 'photos.json'), 'utf8')).filter(x => !only || x.file.includes(only));
  const icao = await p.evaluate(codes => Object.fromEntries(codes.map(c => [c, (MiriCountries.fromIcao(c) || {}).a2 || null])), Array.from(new Set(man.flatMap(m => [m.fields.nationalityCode, m.fields.issuerCode]))));
  const stats = Object.fromEntries(FIELDS.map(f => [f, { exact: 0, flagged: 0, silent: 0, missing: 0 }])), rows = []; let ms = 0, found = 0;
  for (const m of man) {
    await p.setInputFiles('#f', path.join(DIR, m.file));
    const r = await p.evaluate(async bud => { try { const x = await MiriPassportOCR.read(document.getElementById('f').files[0], { lookup: c => MiriCountries.fromIcao(c), budgetMs: bud });
      // the same flags the scan window adds from the printed page (passport-scanner.js review): names not found printed are flagged
      const rv = x.result ? x.result.review.slice() : []; if (x.visual) for (const k of ['lastName', 'firstName']) if (x.visual[k] === 'not_found') rv.push(k);
      return { found: x.found, ms: x.ms, att: x.attempts, cp: x.result && x.result.checksPassed, ok: x.result && x.result.ok, f: x.result && x.result.fields, review: rv, w: x.result ? x.result.warnings : [], v: x.visual || null }; }
      catch (e) { return { error: e.code || e.message }; } }, budget);
    const truth = { ...m.fields, nationality: icao[m.fields.nationalityCode], documentCountry: icao[m.fields.issuerCode] };
    if (m.truncated) truth.firstName = null;   // the MRZ itself cuts the name: only "flagged" counts as right
    const row = { file: m.file, condition: m.condition, ms: r.ms, attempts: r.att, checks: r.cp, error: r.error || null, fields: {} };
    if (r.found) found++; ms += r.ms || 0;
    for (const k of FIELDS) {
      const got = r.f ? r.f[k] : undefined, want = truth[k], flagged = (r.review || []).includes(k);
      let s; if (!r.found || !r.f) s = 'missing'; else if (want !== null && String(got || '') === String(want || '')) s = 'exact'; else s = flagged ? 'flagged' : 'silent';
      if (want === null && r.found && r.f) s = flagged ? 'flagged' : 'silent';
      stats[k][s]++; row.fields[k] = s === 'exact' ? 'ok' : s + (got !== undefined ? ':' + got : '');
    }
    rows.push(row); console.log(m.file.padEnd(34), r.error || (r.found ? 'cp' + r.cp : 'NOMRZ'), (r.ms + 'ms').padStart(8), FIELDS.map(k => row.fields[k] === 'ok' ? '.' : row.fields[k][0].toUpperCase()).join(''));
  }
  const n = man.length, pct = x => (100 * x / n).toFixed(1) + '%';
  console.log('\nimages', n, 'MRZ found', found, '(' + pct(found) + ')', 'avg ms', Math.round(ms / n));
  console.log('field'.padEnd(16), 'exact'.padStart(8), 'flagged'.padStart(8), 'SILENT'.padStart(8), 'missing'.padStart(8));
  for (const k of FIELDS) console.log(k.padEnd(16), pct(stats[k].exact).padStart(8), pct(stats[k].flagged).padStart(8), pct(stats[k].silent).padStart(8), pct(stats[k].missing).padStart(8));
  const byCond = {}; for (const r of rows) { const c = byCond[r.condition] || (byCond[r.condition] = { n: 0, found: 0, exact: 0, silent: 0 }); c.n++; if (r.checks !== null && r.checks !== undefined) c.found++;
    for (const k of FIELDS) { if (r.fields[k] === 'ok') c.exact++; if (String(r.fields[k]).startsWith('silent')) c.silent++; } }
  console.log('\ncondition'.padEnd(20), 'images'.padStart(7), 'found'.padStart(7), 'fields exact'.padStart(13), 'silent'.padStart(7));
  for (const [c, x] of Object.entries(byCond)) console.log(c.padEnd(19), String(x.n).padStart(7), String(x.found).padStart(7), ((100 * x.exact / (x.n * FIELDS.length)).toFixed(1) + '%').padStart(13), String(x.silent).padStart(7));
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), images: n, found, avgMs: Math.round(ms / n), stats, byCondition: byCond, rows }, null, 1));
  await b.close(); srv.close();
});
