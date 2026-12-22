'use strict';
// R7.0 real (sandbox) services when the server provides them; the old demo parts are hidden on those pages.
//  * MiriTelecom: mobile top-up + internet packages for Iran and Iraq, paid from the wallet (#/s/topup).
//  * MiriTaxiReal: the taxi map flow ends in an ASSISTED request (staff arrange the ride; fare paid to the driver), + "my taxi requests".
(() => {
  const T = {
    tel: ['شحن الرصيد وباقات الإنترنت', 'شارژ و بستهٔ اینترنت', 'Top-up and internet packages'], closed: ['البيع غير مفعّل بعد: يظهر الكتالوج فقط.', 'فروش هنوز فعال نیست: فقط فهرست نمایش داده می‌شود.', 'Sales are not open yet: catalogue only.'],
    sandbox: ['بيئة تجريبية: لا يُرسل رصيد حقيقي، والدفع من رصيد تجريبي.', 'محیط آزمایشی: شارژ واقعی ارسال نمی‌شود و پرداخت از موجودی آزمایشی است.', 'Sandbox: no real credit is sent; paid from a sandbox balance.'],
    IR: ['إيران', 'ایران', 'Iran'], IQ: ['العراق', 'عراق', 'Iraq'], topup: ['شحن', 'شارژ', 'Top-up'], data: ['إنترنت', 'اینترنت', 'Internet'], number: ['رقم الهاتف', 'شماره موبایل', 'Mobile number'],
    buy: ['ادفع من المحفظة', 'پرداخت از کیف پول', 'Pay from wallet'], done: ['تم الشحن', 'شارژ انجام شد', 'Top-up done'], failed: ['فشل (أُعيد المبلغ)', 'ناموفق (مبلغ برگشت)', 'Failed (refunded)'],
    unknown: ['قيد التأكيد (المبلغ محجوز)', 'در انتظار تأیید (مبلغ مسدود)', 'Being confirmed (amount held)'], refunded: ['مُسترد', 'برگشت داده شد', 'Refunded'], mine: ['طلباتي', 'سفارش‌های من', 'My orders'],
    retry: ['لم يصل الرد. اضغط مرة أخرى؛ لن يتكرر الخصم.', 'پاسخی نرسید. دوباره بزنید؛ دوبار کسر نمی‌شود.', 'No answer. Press again; you will not be charged twice.'], login: ['سجّل الدخول للشراء.', 'برای خرید وارد شوید.', 'Sign in to buy.'],
    gb: ['غيغا', 'گیگ', 'GB'], days: ['يوماً', 'روز', 'days'], noPrice: ['بلا سعر بعد', 'بدون قیمت', 'no price yet'],
    taxiTitle: ['طلب سيارة أجرة بمساعدة الفريق', 'درخواست تاکسی با کمک تیم', 'Taxi request (assisted)'], taxiNote: ['يتواصل معك فريقنا لترتيب السيارة. الأجرة تُدفع للسائق مباشرة، والسعر تقديري.', 'تیم ما برای هماهنگی خودرو با شما تماس می‌گیرد. کرایه مستقیم به راننده پرداخت می‌شود و قیمت تقریبی است.', 'Our team contacts you to arrange the car. The fare is paid to the driver; the price is an estimate.'],
    city: ['المدينة', 'شهر', 'City'], pax: ['عدد الركاب', 'تعداد مسافر', 'Passengers'], phone: ['هاتف للتواصل', 'تلفن تماس', 'Contact phone'], when: ['وقت الانطلاق (اختياري)', 'زمان حرکت (اختیاری)', 'Pickup time (optional)'],
    send: ['أرسل الطلب', 'ارسال درخواست', 'Send request'], sent: ['تم استلام طلبك', 'درخواست شما ثبت شد', 'Request received'], est: ['تقدير الأجرة', 'کرایهٔ تقریبی', 'Estimated fare'], km: ['كم', 'کیلومتر', 'km'],
    myTaxi: ['طلبات التاكسي', 'درخواست‌های تاکسی', 'My taxi requests'], cancel: ['إلغاء', 'لغو', 'Cancel'],
    back: ['رجوع', 'بازگشت', 'Back'], contact: ['تواصل مع الفريق عبر واتساب', 'تماس با تیم در واتس‌اپ', 'Contact the team on WhatsApp'],
    st: { new: ['جديد', 'جدید', 'New'], assigned: ['تم تعيين سائق', 'راننده تعیین شد', 'Driver assigned'], completed: ['مكتمل', 'انجام شد', 'Completed'], cancelled: ['ملغى', 'لغو شد', 'Cancelled'], declined: ['غير متاح', 'ناموجود', 'Not available'] },
    cities: { tehran: ['طهران', 'تهران', 'Tehran'], mashhad: ['مشهد', 'مشهد', 'Mashhad'], qom: ['قم', 'قم', 'Qom'], isfahan: ['أصفهان', 'اصفهان', 'Isfahan'], shiraz: ['شيراز', 'شیراز', 'Shiraz'], tabriz: ['تبريز', 'تبریز', 'Tabriz'], karbala: ['كربلاء', 'کربلا', 'Karbala'], najaf: ['النجف', 'نجف', 'Najaf'], baghdad: ['بغداد', 'بغداد', 'Baghdad'], other: ['أخرى', 'دیگر', 'Other'] }
  };
  const lang = () => { const l = (window.UI && UI.S && UI.S.lang) || document.documentElement.lang || 'ar'; return ['ar', 'fa', 'en'].includes(l) ? l : 'ar'; };
  const LI = () => ({ ar: 0, fa: 1, en: 2 })[lang()], tx = k => (T[k] || [k])[LI()], nf = n => new Intl.NumberFormat(lang()).format(n);
  const mk = (tag, text, cls, attrs) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  const newKey = p => p + '-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
  const hideDemo = (root, keep) => { for (const x of Array.from(root.children)) if (!x.classList.contains('svc-head') && x !== keep) x.hidden = true; };
  const errText = e => (e && (e.message || e.code)) || '?';

  // ------------------------------ telecom ------------------------------
  async function mountTelecom(root) {
    const head0 = root.querySelector('.svc-head');
    const r = await Api.get('/api/telecom/products', { retries: 1 });
    if (!r.ok) { if (head0 && root.contains(head0) && window.MiriTestPhase && r.status !== 0 && r.status < 500) MiriTestPhase.notice(root, r); return; }   // R7.1
    if (!r.data || !Array.isArray(r.data.products)) return;
    if (!r.data.products.length) { if (head0 && root.contains(head0) && window.MiriTestPhase) MiriTestPhase.notice(root, 'none'); return; }   // R7.1 no fake demo
    if (head0 && !root.contains(head0)) return;   // the page changed while loading
    const box = mk('section', null, 'card', { 'data-telecom': '' }); box.append(mk('h2', tx('tel')), mk('p', r.data.salesOpen ? tx('sandbox') : tx('closed'), 'banner'));
    const head = root.querySelector('.svc-head'); if (head) head.after(box); else root.prepend(box); hideDemo(root, box);
    const country = mk('select', null, null, { 'aria-label': 'country', 'data-tel-country': '' }); for (const c of ['IR', 'IQ']) { const o = mk('option', tx(c)); o.value = c; country.append(o); }
    const list = mk('div', null, null, { 'data-tel-products': '' }), mine = mk('div', null, null, { 'data-tel-orders': '' });
    box.append(country, list, mine);
    const draw = () => {
      list.replaceChildren();
      for (const p of r.data.products.filter(x => x.country === country.value)) {
        const c = mk('div', null, 'note', { 'data-tel-product': p.code }), msg = mk('p', '', 'muted', { role: 'status' });
        const what = p.kind === 'data' ? nf(Math.round(p.dataMb / 1024)) + ' ' + tx('gb') + ' · ' + nf(p.validityDays) + ' ' + tx('days') : nf(p.faceValue) + (p.country === 'IR' ? ' IRR' : ' IQD');
        c.append(mk('strong', p.name[lang()] || p.name.en), mk('p', tx(p.kind) + ' · ' + what + ' · ' + (p.priceToman ? nf(p.priceToman) + ' T' : tx('noPrice')), 'muted'));
        if (r.data.salesOpen && p.priceToman) {
          if (!Api.token.get()) { const a = mk('a', tx('login'), 'ghost2 linkbtn'); a.href = '#/profile'; c.append(a); }
          else {
            const id = 'tel-' + p.code, l = mk('label', tx('number')), inp = mk('input', null, null, { id, type: 'tel', inputmode: 'tel', maxlength: '16', placeholder: p.country === 'IR' ? '09…' : '07…', 'data-tel-msisdn': p.code }); l.htmlFor = id;
            const b = mk('button', tx('buy'), 'cta small', { type: 'button', 'data-tel-buy': p.code }); let key = null;
            b.onclick = async () => {
              b.disabled = true; key = key || newKey('tel');
              const x = await Api.post('/api/telecom/orders', { productCode: p.code, msisdn: inp.value, expectedPriceToman: p.priceToman }, { idempotencyKey: key, timeout: 30000 }); b.disabled = false;
              if (x.status === 0 || x.status >= 500) { msg.textContent = tx('retry'); return; }
              key = null; if (!x.ok) { msg.textContent = errText(x.error); return; }
              const o = x.data.order; msg.textContent = o.orderNo + ' · ' + (o.status === 'fulfilled' ? tx('done') : o.status === 'failed' ? tx('failed') : tx('unknown')); loadMine();
            };
            c.append(l, inp, b);
          }
        }
        c.append(msg); list.append(c);
      }
    };
    async function loadMine() {
      if (!Api.token.get()) return; const x = await Api.get('/api/telecom/orders', { retries: 1 }); if (!x.ok || !x.data.orders.length) { mine.replaceChildren(); return; }
      mine.replaceChildren(mk('h3', tx('mine')), ...x.data.orders.map(o => mk('p', o.orderNo + ' · ' + (o.product ? (o.product.name[lang()] || o.product.name.en) : '') + ' · ****' + o.msisdnLast4 + ' · ' +
        ({ fulfilled: tx('done'), failed: tx('failed'), refunded: tx('refunded') })[o.status] || tx('unknown'), 'muted', { 'data-tel-order': o.orderNo })));
    }
    country.onchange = draw; draw(); loadMine();
  }

  // ------------------------------ taxi (assisted request) ------------------------------
  let taxiOk = null;
  let taxiResp = null;
  async function taxiAvailable() { if (taxiOk === null) { const r = await Api.get('/api/taxi/requests', { retries: 0 }); taxiResp = r; taxiOk = r.ok || r.status === 401; } return taxiOk; }
  // R7.1 contact the team directly (WhatsApp number set by the owner in the admin panel)
  let contact = null; async function whatsapp() { if (contact === null) { const r = await Api.get('/api/contact', { auth: false, retries: 0 }); contact = r.ok && r.data.whatsapp ? r.data.whatsapp : ''; } return contact; }
  async function contactLink(text) { const n = await whatsapp(); if (!n) return null; return mk('a', tx('contact'), 'ghost2 linkbtn', { href: 'https://wa.me/' + n.slice(1) + '?text=' + encodeURIComponent(text), target: '_blank', rel: 'noopener noreferrer', 'data-taxi-contact': '' }); }
  function nearestCity(p) {
    const C = { tehran: [35.69, 51.39], mashhad: [36.30, 59.60], qom: [34.64, 50.88], isfahan: [32.65, 51.67], shiraz: [29.59, 52.58], tabriz: [38.08, 46.29], karbala: [32.62, 44.02], najaf: [32.00, 44.34], baghdad: [33.31, 44.36] };
    let best = 'other', d = 60; for (const [k, [la, lo]] of Object.entries(C)) { const x = Math.hypot(p.lat - la, (p.lon - lo) * Math.cos(la * Math.PI / 180)) * 111; if (x < d) { d = x; best = k; } } return best;
  }
  // Called from taxi.js review step; returns true when it took over (real request), false to keep the demo.
  async function taxiReview(sheet, st, back) {
    if (!(await taxiAvailable())) {   // R7.1: never fall back to the demo ride (it showed a fake driver); say plainly that the service is not open
      const holder = mk('div', null, null, { 'data-taxi-unavailable': '' }), fake = mk('div'); fake.append(mk('div', null, 'svc-head'), holder);
      sheet.replaceChildren(fake); if (window.MiriTestPhase) MiriTestPhase.notice(fake, taxiResp);
      const b = mk('button', tx('back'), 'ghost2', { type: 'button' }); b.onclick = back; sheet.append(b); return true;
    }
    sheet.replaceChildren(mk('h2', tx('taxiTitle')), mk('p', tx('taxiNote'), 'banner', { 'data-taxi-assisted': '' }));
    if (!Api.token.get()) { const a = mk('a', tx('login'), 'ghost2 linkbtn'); a.href = '#/profile'; sheet.append(a); return true; }
    const veh = st.veh === 'van' ? 'van' : st.veh === 'eco' ? 'eco' : 'comfort';
    const city = mk('select', null, null, { id: 'tx_city' }); for (const k of Object.keys(T.cities)) { const o = mk('option', T.cities[k][LI()]); o.value = k; city.append(o); } city.value = nearestCity(st.pickup);
    const pax = mk('input', null, null, { id: 'tx_pax', type: 'number', min: '1', max: veh === 'van' ? '8' : '4', value: '1', inputmode: 'numeric' }), phone = mk('input', null, null, { id: 'tx_phone', type: 'tel', inputmode: 'tel', maxlength: '16' });
    const when = mk('input', null, null, { id: 'tx_when', type: 'datetime-local' }), note = mk('textarea', null, null, { id: 'tx_req_note', maxlength: '500', rows: '2' });
    const f = (lab, ctrl) => { const d = mk('div', null, 'field'), l = mk('label', lab); l.htmlFor = ctrl.id; d.append(l, ctrl); return d; };
    const g = mk('div', null, 'fields'); g.append(f(tx('city'), city), f(tx('pax'), pax), f(tx('phone'), phone), f(tx('when'), when), f('…', note));
    const est = mk('p', '', 'muted', { 'data-taxi-estimate': '' }), out = mk('p', '', 'err', { role: 'alert' }), go = mk('button', tx('send'), 'cta', { type: 'button', 'data-taxi-send': '' });
    const body = () => ({ city: city.value, pickup: { lat: st.pickup.lat, lon: st.pickup.lon, label: st.pickup.label || 'pin' }, dest: { lat: st.dest.lat, lon: st.dest.lon, label: st.dest.label || 'pin' }, passengers: Number(pax.value), vehicle: veh,
      pickupAt: when.value ? new Date(when.value).toISOString() : null, phone: phone.value, note: note.value || null });
    const q = await Api.post('/api/taxi/quote', { ...body(), phone: undefined }); if (q.ok) est.textContent = tx('est') + ': ' + (q.data.estimateToman ? nf(q.data.estimateToman) + ' T' : '—') + ' · ' + nf(q.data.distanceKm) + ' ' + tx('km');
    let key = null;
    go.onclick = async () => {
      go.disabled = true; key = key || newKey('taxi'); const b = body(); if (!b.pickupAt) delete b.pickupAt; if (!b.note) delete b.note;
      const x = await Api.post('/api/taxi/requests', b, { idempotencyKey: key, timeout: 20000 }); go.disabled = false;
      if (x.status === 0 || x.status >= 500) { out.textContent = tx('retry'); return; }
      if (!x.ok) { key = null; out.textContent = errText(x.error) + (x.error.fields ? ' (' + Object.keys(x.error.fields).join(', ') + ')' : ''); return; }
      sheet.replaceChildren(mk('h2', tx('sent')), mk('p', x.data.request.requestNo, null, { 'data-taxi-request': x.data.request.requestNo }), mk('p', tx('taxiNote'), 'muted'));
      const cl = await contactLink('Taxi ' + x.data.request.requestNo); if (cl) sheet.append(cl); myTaxi(sheet);
    };
    const nav = mk('div', null, 'navrow'), b0 = mk('button', '←', 'ghost2', { type: 'button' }); b0.onclick = back; nav.append(b0, go);
    sheet.append(g, est, out, nav); myTaxi(sheet); return true;
  }
  async function myTaxi(sheet) {
    const x = await Api.get('/api/taxi/requests', { retries: 1 }); if (!x.ok || !x.data.requests.length) return;
    const box = mk('div', null, null, { 'data-my-taxi': '' }); box.append(mk('h3', tx('myTaxi')));
    for (const r of x.data.requests.slice(0, 10)) {
      const row = mk('p', r.requestNo + ' · ' + (T.st[r.status] || [r.status])[LI()] + ' · ' + nf(r.distanceKm) + ' ' + tx('km'), 'muted');
      if (['new', 'assigned'].includes(r.status)) { const c = mk('button', tx('cancel'), 'ghost2 small', { type: 'button', 'data-taxi-cancel': r.requestNo }); c.onclick = async () => { const y = await Api.post('/api/taxi/requests/cancel', { requestNo: r.requestNo }); if (y.ok) { c.remove(); row.textContent = r.requestNo + ' · ' + T.st.cancelled[LI()]; } }; row.append(' ', c); }
      box.append(row);
    }
    const old = sheet.querySelector('[data-my-taxi]'); if (old) old.replaceWith(box); else sheet.append(box);
  }
  window.MiriTelecom = { mount: mountTelecom }; window.MiriTaxiReal = { review: taxiReview, available: taxiAvailable };
})();
