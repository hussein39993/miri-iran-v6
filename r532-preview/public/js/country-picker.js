'use strict';
// R7.2 searchable country picker (window.MiriCountries). One data file for the whole site: /data/countries.json (ISO 3166-1, 249
// countries + Kosovo, names in Arabic / Persian / English, ICAO MRZ codes). Flags are local SVG files (flag-icons, MIT) so they look the
// same on Windows, Android and iOS (Windows has no emoji flags). Search: Arabic, Persian or English name, other common names, ISO
// alpha-2 / alpha-3 code; Arabic and Persian letter forms are folded (ي/ی، ك/ک، ة/ه، أ/إ/آ/ا). Keyboard: arrows, Enter, Escape, Home/End.
(() => {
  let data = null, loading = null;
  const lang = () => { const l = (window.UI && UI.S && UI.S.lang) || document.documentElement.lang || 'ar'; return ['ar', 'fa', 'en'].includes(l) ? l : 'ar'; };
  const T = { search: ['اكتب اسم البلد أو رمزه', 'نام یا کد کشور را بنویسید', 'Type a country name or code'], popular: ['الأكثر استخداماً', 'پرکاربرد', 'Most used'], all: ['كل البلدان', 'همه کشورها', 'All countries'],
    none: ['لا يوجد بلد بهذا الاسم', 'کشوری با این نام نیست', 'No country matches'], clear: ['مسح', 'پاک کردن', 'Clear'] };
  const tx = k => T[k][({ ar: 0, fa: 1, en: 2 })[lang()]];
  function load() {
    if (data) return Promise.resolve(data);
    if (!loading) loading = fetch('/data/countries.json', { credentials: 'same-origin' }).then(r => { if (!r.ok) throw new Error('countries ' + r.status); return r.json(); })
      .then(d => { d.by2 = new Map(d.countries.map(c => [c.a2, c])); d.by3 = new Map(d.countries.map(c => [c.a3, c])); d.byIcao = new Map(d.countries.map(c => [c.icao, c])); data = d; return d; })
      .catch(e => { loading = null; throw e; });
    return loading;
  }
  // fold letters so that "عراق", "العراق", "IRQ", "iraq" all find Iraq
  const fold = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640\u200c\u200d]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/[يىی]/g, 'ي').replace(/[كک]/g, 'ك').replace(/ة/g, 'ه').replace(/[ؤ]/g, 'و').replace(/[ئ]/g, 'ي').replace(/^ال(?=\S{2})/, '').replace(/\s+/g, ' ').trim();
  const keys = c => { if (!c._k) c._k = [c.n.ar, c.n.fa, c.n.en].concat(c.aka || []).map(fold).concat(fold('ال' + c.n.ar).replace(/^ال/, ''), c.a2.toLowerCase(), c.a3.toLowerCase()); return c._k; };
  function match(c, q) { if (!q) return 1; const k = keys(c); if (q.length <= 3 && (k.includes(q))) return 3; if (k.some(x => x.startsWith(q))) return 2; return k.some(x => x.includes(q)) ? 1 : 0; }
  // the label shown in a list and in the box: Arabic page "العراق — Iraq", Persian page "عراق — Iraq", English page "Iraq"
  const label = c => { const l = lang(); return l === 'en' ? c.n.en : c.n[l] + ' — ' + c.n.en; };
  const nameOf = a2 => { const c = data && data.by2.get(a2); return c ? label(c) : a2 || ''; };
  // ICAO code (from a passport MRZ) -> { a2, special } ; a2 null when the code is not a country (stateless XXA, refugee XXB/XXC, UN ...)
  function fromIcao(code) {
    if (!data) return null; const k = String(code || '').toUpperCase().replace(/<+$/, '');
    if (Object.prototype.hasOwnProperty.call(data.icaoSpecial, k)) return { a2: data.icaoSpecial[k], special: true };
    const c = data.byIcao.get(k) || data.by3.get(k); return c ? { a2: c.a2, special: false } : null;
  }
  const flag = a2 => { const i = document.createElement('img'); i.alt = ''; i.width = 22; i.height = 16; i.loading = 'lazy'; i.decoding = 'async'; i.className = 'cp-flag'; i.src = '/flags/' + a2.toLowerCase() + '.svg'; return i; };
  let seq = 0;
  // picker({ value, onChange(a2, how), name }) -> { el, input, value(), set(a2, how), touched() }. "how" is 'user' | 'mrz' | 'suggest' | 'saved'
  function picker(opts = {}) {
    const id = 'cp' + (++seq), wrap = document.createElement('div'), box = document.createElement('div'), input = document.createElement('input'), list = document.createElement('ul'), shown = document.createElement('span');
    wrap.className = 'cp'; wrap.setAttribute('data-country-picker', opts.name || ''); box.className = 'cp-box';
    Object.assign(input, { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: tx('search') }); input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false'); input.setAttribute('aria-controls', id + '-l'); input.setAttribute('data-country-input', opts.name || '');
    list.id = id + '-l'; list.className = 'cp-list'; list.setAttribute('role', 'listbox'); list.hidden = true; shown.className = 'cp-shown';
    box.append(shown, input); wrap.append(box, list);
    let value = '', how = '', active = -1, items = [], userTouched = false;
    const paint = () => { shown.replaceChildren(); if (value && data) shown.append(flag(value)); input.value = value ? nameOf(value) : ''; wrap.dataset.value = value; };
    function set(a2, h) { a2 = String(a2 || '').toUpperCase(); if (a2 && data && !data.by2.has(a2)) return false; value = a2; how = h || 'user'; if (how === 'user') userTouched = true; paint(); close(); if (opts.onChange) opts.onChange(value, how); return true; }
    function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; }
    function open() {
      if (!data) return; const q = fold(input.value === nameOf(value) ? '' : input.value), L = lang(), coll = new Intl.Collator(L);
      const scored = data.countries.map(c => [c, match(c, q)]).filter(x => x[1] > 0);
      let pop = [], rest;
      if (!q) { const P = new Set(data.popular); pop = data.popular.map(a => data.by2.get(a)).filter(Boolean); rest = scored.map(x => x[0]).filter(c => !P.has(c.a2)); rest.sort((a, b) => coll.compare(a.n[L], b.n[L])); }
      else rest = scored.sort((a, b) => b[1] - a[1] || coll.compare(a[0].n[L], b[0].n[L])).map(x => x[0]);
      list.replaceChildren(); items = []; active = -1; input.removeAttribute('aria-activedescendant');
      const group = t => { const g = document.createElement('li'); g.className = 'cp-group'; g.setAttribute('role', 'presentation'); g.textContent = t; list.append(g); };
      const add = c => { const li = document.createElement('li'); li.id = id + '-' + c.a2; li.setAttribute('role', 'option'); li.setAttribute('data-a2', c.a2); li.setAttribute('aria-selected', String(c.a2 === value));
        const s = document.createElement('span'); s.textContent = label(c); const code = document.createElement('small'); code.textContent = c.a2; li.append(flag(c.a2), s, code);
        li.onpointerdown = e => e.preventDefault(); li.onclick = () => { set(c.a2, 'user'); input.focus(); }; list.append(li); items.push(li); };
      if (pop.length) { group(tx('popular')); pop.forEach(add); group(tx('all')); }
      rest.forEach(add);
      if (!items.length) { const li = document.createElement('li'); li.className = 'cp-none'; li.setAttribute('role', 'presentation'); li.textContent = tx('none'); list.append(li); }
      list.hidden = false; input.setAttribute('aria-expanded', 'true'); if (q && items.length) move(0);
    }
    function move(i) { if (!items.length) return; if (active >= 0 && items[active]) items[active].classList.remove('on'); active = Math.max(0, Math.min(items.length - 1, i)); const it = items[active]; it.classList.add('on'); input.setAttribute('aria-activedescendant', it.id); it.scrollIntoView({ block: 'nearest' }); }
    input.addEventListener('focus', () => { load().then(() => { if (document.activeElement === input) { input.select(); open(); } }).catch(() => {}); });
    input.addEventListener('input', () => { load().then(open).catch(() => {}); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) open(); else move(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(active - 1); }
      else if (e.key === 'Home' && !list.hidden) { e.preventDefault(); move(0); } else if (e.key === 'End' && !list.hidden) { e.preventDefault(); move(items.length - 1); }
      else if (e.key === 'Enter') { if (!list.hidden && active >= 0) { e.preventDefault(); set(items[active].getAttribute('data-a2'), 'user'); } }
      else if (e.key === 'Escape') { if (!list.hidden) { e.preventDefault(); close(); paint(); } }
    });
    input.addEventListener('blur', () => setTimeout(() => { close(); paint(); }, 120));
    load().then(() => { if (opts.value) set(opts.value, opts.how || 'saved'); else paint(); }).catch(() => { input.placeholder = 'ISO (IQ, IR, TR …)'; });
    return { el: wrap, input, value: () => value, how: () => how, touched: () => userTouched, set };
  }
  window.MiriCountries = { load, picker, fromIcao, nameOf, fold, label: a2 => nameOf(a2) };
})();
