'use strict';
// Client-side boot status. A Render wake page shown before this HTML arrives is outside frontend control.
(function () {
  const seen = new Set();
  let ready = false;
  const main = () => document.getElementById('view');
  function status(message, failed) {
    const root = main(); if (!root || ready) return;
    const loading = document.getElementById('app-loading');
    if (loading) { loading.replaceChildren(Object.assign(document.createElement('p'), { textContent: message })); }
    root.setAttribute('aria-busy', failed ? 'false' : 'true'); root.dataset.bootState = failed ? 'error' : 'loading';
  }
  window.MiriBoot = {
    ready() { ready = true; const root = main(); if (root) { root.removeAttribute('aria-busy'); root.removeAttribute('data-boot-state'); } const shell = document.getElementById('app-loading'); if (shell) shell.remove(); },
    retry() { try { location.reload(); } catch (_) { /* best effort */ } },
    status
  };
  function show(msg) {
    if (seen.has(msg) || seen.size > 4) return; seen.add(msg);
    try { console.warn('Frontend boot diagnostic:', msg); } catch (_) { /* diagnostics must never block UI */ }
    const safe = 'تعذّر تحميل جزء من الواجهة. أعد المحاولة / بخشی از رابط بارگذاری نشد. دوباره تلاش کنید / A part of the interface could not load. Please retry.';
    const put = () => {
      let bar = document.getElementById('miri-diag');
      if (!bar) {
        bar = document.createElement('div'); bar.id = 'miri-diag'; bar.setAttribute('role', 'alert'); bar.dir = 'ltr';
        bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:#b00020;color:#fff;font:13px/1.4 monospace;padding:8px 12px;max-height:35vh;overflow:auto';
        const x = document.createElement('button'); x.type = 'button'; x.textContent = 'x'; x.style.cssText = 'float:right;margin-left:8px';
        x.onclick = () => bar.remove(); bar.append(x); document.body.append(bar);
      }
      const p = document.createElement('div'); p.textContent = safe; bar.append(p);
    };
    if (document.body) put(); else document.addEventListener('DOMContentLoaded', put);
  }
  window.addEventListener('error', e => {
    const t = e.target;
    if (t && t !== window && t.tagName === 'SCRIPT') show('Script failed to load: ' + (t.getAttribute('src') || '?') + '  (file missing or wrong folder)');
    else if (e.message) show('JavaScript error: ' + e.message + (e.filename ? '  @ ' + e.filename.split('/').slice(-2).join('/') + ':' + e.lineno : ''));
  }, true);
  window.addEventListener('unhandledrejection', e => show('Unhandled promise error: ' + (e.reason && e.reason.message || e.reason)));
  window.setTimeout(() => {
    if (!ready) status('تعذّر تحميل الواجهة. أعد المحاولة / بارگذاری رابط ناموفق بود / The interface did not finish loading.', true);
    const root = main();
    if (root && !ready && !document.getElementById('boot-retry')) {
      const b = document.createElement('button'); b.id = 'boot-retry'; b.type = 'button'; b.textContent = 'إعادة المحاولة / تلاش دوباره / Retry'; b.className = 'cta small'; b.onclick = () => window.MiriBoot.retry();
      const shell = document.getElementById('app-loading'); if (shell) shell.append(b);
    }
  }, 8000);
})();
