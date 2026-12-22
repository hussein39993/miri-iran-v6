'use strict';
// R6.6 hotel catalogue (assisted requests, no payment) + customer notifications box. Shown only when the server provides the data
// (candidate API); on the static preview it adds nothing. Texts in Arabic, Persian and English; numbers formatted per language.
(() => {
  const T = {
    ar: { title: 'فنادق متاحة للطلب', assisted: 'طلب بمساعدة فريق ميري إيران: لا يُخصم أي مبلغ الآن، ونتواصل معك لتأكيد الحجز.', night: 'لليلة', guests: 'الضيوف', in: 'الدخول', out: 'الخروج', note: 'ملاحظة (اختياري)', send: 'إرسال الطلب', login: 'سجّل الدخول لإرسال طلب.', sent: 'تم استلام طلبك', mine: 'طلباتي', retry: 'لم يصل الرد. أعد المحاولة (لن يتكرر الطلب).', stars: 'نجوم', notif: 'الإشعارات', none: 'لا توجد إشعارات.', markRead: 'تعليم الكل كمقروء',
      st: { new: 'جديد', contacting: 'جارٍ التواصل', confirmed_offline: 'مؤكد', declined: 'غير متاح', cancelled: 'ملغى' },
      k: { hotel_request_received: 'استلمنا طلب الفندق {requestNo}', hotel_request_status: 'تحديث طلب الفندق {requestNo}: {status}', vpn_delivered: 'اشتراك VPN {orderNo} جاهز', vpn_failed: 'تعذّر تنفيذ طلب VPN {orderNo} وأُعيد المبلغ', vpn_refunded: 'أُعيد مبلغ طلب VPN {orderNo} إلى محفظتك', booking_resolved: 'تحديث الحجز {bookingNo}: {status}' } },
    fa: { title: 'هتل‌های قابل درخواست', assisted: 'درخواست با کمک تیم میری ایران: اکنون مبلغی کسر نمی‌شود و برای تأیید رزرو با شما تماس می‌گیریم.', night: 'هر شب', guests: 'مهمان‌ها', in: 'ورود', out: 'خروج', note: 'توضیح (اختیاری)', send: 'ارسال درخواست', login: 'برای ارسال درخواست وارد شوید.', sent: 'درخواست شما دریافت شد', mine: 'درخواست‌های من', retry: 'پاسخی نرسید. دوباره بفرستید (تکراری ثبت نمی‌شود).', stars: 'ستاره', notif: 'اعلان‌ها', none: 'اعلانی نیست.', markRead: 'همه خوانده شد',
      st: { new: 'جدید', contacting: 'در حال تماس', confirmed_offline: 'تأیید شد', declined: 'موجود نیست', cancelled: 'لغو شد' },
      k: { hotel_request_received: 'درخواست هتل {requestNo} دریافت شد', hotel_request_status: 'به‌روزرسانی درخواست هتل {requestNo}: {status}', vpn_delivered: 'اشتراک VPN {orderNo} آماده است', vpn_failed: 'سفارش VPN {orderNo} انجام نشد و مبلغ برگشت', vpn_refunded: 'مبلغ سفارش VPN {orderNo} به کیف پول برگشت', booking_resolved: 'به‌روزرسانی رزرو {bookingNo}: {status}' } },
    en: { title: 'Hotels you can request', assisted: 'Assisted request by the Miri Iran team: nothing is charged now; we contact you to confirm the booking.', night: 'per night', guests: 'Guests', in: 'Check-in', out: 'Check-out', note: 'Note (optional)', send: 'Send request', login: 'Sign in to send a request.', sent: 'Request received', mine: 'My requests', retry: 'No answer received. Retry (it will not be duplicated).', stars: 'stars', notif: 'Notifications', none: 'No notifications.', markRead: 'Mark all as read',
      st: { new: 'New', contacting: 'Contacting', confirmed_offline: 'Confirmed', declined: 'Not available', cancelled: 'Cancelled' },
      k: { hotel_request_received: 'Hotel request {requestNo} received', hotel_request_status: 'Hotel request {requestNo}: {status}', vpn_delivered: 'VPN subscription {orderNo} is ready', vpn_failed: 'VPN order {orderNo} failed and was refunded', vpn_refunded: 'VPN order {orderNo} was refunded to your wallet', booking_resolved: 'Booking {bookingNo}: {status}' } }
  };
  // R7.1 extra texts: country, price ceiling, rooms, photos, map, cancel, booking document
  const X = {
    ar: { country: 'الدولة', all: 'الكل', IR: 'إيران', IQ: 'العراق', maxPrice: 'أعلى سعر لليلة (دينار)', rooms: 'عدد الغرف', photos: 'صور الفندق', onMap: 'الموقع على الخريطة', cancel: 'إلغاء الطلب',
      cancelQ: 'إلغاء هذا الطلب؟', cancelled: 'تم إلغاء الطلب', doc: 'مستند الحجز (PDF)', none: 'لا توجد فنادق مطابقة للبحث.', total: 'السعر التقديري', test: 'حجز تجريبي: لا يُخصم أي مبلغ.' },
    fa: { country: 'کشور', all: 'همه', IR: 'ایران', IQ: 'عراق', maxPrice: 'حداکثر قیمت هر شب (دینار)', rooms: 'تعداد اتاق', photos: 'تصاویر هتل', onMap: 'موقعیت روی نقشه', cancel: 'لغو درخواست',
      cancelQ: 'این درخواست لغو شود؟', cancelled: 'درخواست لغو شد', doc: 'سند رزرو (PDF)', none: 'هتلی مطابق جست‌وجو پیدا نشد.', total: 'قیمت تقریبی', test: 'رزرو آزمایشی: مبلغی کسر نمی‌شود.' },
    en: { country: 'Country', all: 'All', IR: 'Iran', IQ: 'Iraq', maxPrice: 'Max price per night (IQD)', rooms: 'Rooms', photos: 'Hotel photos', onMap: 'Location on the map', cancel: 'Cancel request',
      cancelQ: 'Cancel this request?', cancelled: 'Request cancelled', doc: 'Booking document (PDF)', none: 'No hotels match your search.', total: 'Estimated price', test: 'Test booking: nothing is charged.' }
  };
  const cur = () => { const l = (window.UI && UI.S && UI.S.lang) || document.documentElement.lang || 'ar'; return T[l] ? l : 'ar'; };
  const L = () => T[cur()], nf = n => n == null ? '—' : new Intl.NumberFormat(cur()).format(n);
  const mk = (tag, text, cls, attrs) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  const newKey = () => 'hotel-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
  const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

  async function mount(root) {
    const head0 = root.querySelector('.svc-head');
    const r = await Api.get('/api/hotels', { retries: 1 });
    if (!r.ok) { if (head0 && root.contains(head0) && window.MiriTestPhase && r.status !== 0 && r.status < 500) MiriTestPhase.notice(root, r); return; }   // R7.1
    if (!r.data || !Array.isArray(r.data.hotels) || !r.data.hotels.length) { if (head0 && root.contains(head0) && window.MiriTestPhase && r.data && Array.isArray(r.data.hotels)) MiriTestPhase.notice(root, 'none'); return; }
    if (head0 && !root.contains(head0)) return;   // the page changed while loading
    const t = L(), lang = cur(), box = mk('section', null, 'card', { 'data-hotels': '' });
    box.append(mk('h2', t.title), mk('p', t.assisted, 'note'));
    const mine = mk('div', null, null, { 'data-hotel-requests': '' });
    // R7.0 search filters: city, minimum stars, name; each hotel links to its location on the map (OpenStreetMap search, opens outside)
    const CITY = { mashhad: ['مشهد', 'مشهد', 'Mashhad'], tehran: ['طهران', 'تهران', 'Tehran'], qom: ['قم', 'قم', 'Qom'], isfahan: ['أصفهان', 'اصفهان', 'Isfahan'], shiraz: ['شيراز', 'شیراز', 'Shiraz'], tabriz: ['تبريز', 'تبریز', 'Tabriz'], kish: ['كيش', 'کیش', 'Kish'], karbala: ['كربلاء', 'کربلا', 'Karbala'], najaf: ['النجف', 'نجف', 'Najaf'], baghdad: ['بغداد', 'بغداد', 'Baghdad'], other: ['أخرى', 'دیگر', 'Other'] };
    const LX = { ar: 0, fa: 1, en: 2 }[lang] ?? 0, FL = { city: ['المدينة', 'شهر', 'City'], stars: ['النجوم (على الأقل)', 'ستاره (حداقل)', 'Stars (at least)'], q: ['اسم الفندق', 'نام هتل', 'Hotel name'], all: ['الكل', 'همه', 'All'], map: ['على الخريطة', 'روی نقشه', 'On the map'] };
    const fsel = (opts) => { const s = mk('select'); for (const [v, t] of opts) { const o = mk('option', t); o.value = v; s.append(o); } return s; };
    const cities = Array.from(new Set(r.data.hotels.map(h => h.city)));
    const fCity = fsel([['', FL.all[LX]]].concat(cities.map(c => [c, (CITY[c] || [c, c, c])[LX]]))), fStars = fsel([['0', FL.all[LX]], ['3', '3+'], ['4', '4+'], ['5', '5']]), fQ = mk('input', null, null, { type: 'search', maxlength: '60' });
    fCity.setAttribute('data-hotel-filter-city', ''); fStars.setAttribute('data-hotel-filter-stars', ''); fQ.setAttribute('data-hotel-filter-q', '');
    const ff = (t, c) => { const d = mk('div', null, 'field'), l = mk('label', t); const id = 'hf-' + Math.random().toString(36).slice(2, 8); c.id = id; l.htmlFor = id; d.append(l, c); return d; };
    const x = X[lang] || X.ar, countries = Array.from(new Set(r.data.hotels.map(h => h.country).filter(Boolean)));
    const fCountry = fsel([['', x.all]].concat(countries.map(c => [c, x[c] || c]))), fMax = mk('input', null, null, { type: 'number', min: '0', step: '1000', inputmode: 'numeric', 'data-hotel-filter-max': '' });
    fCountry.setAttribute('data-hotel-filter-country', '');
    const fbox = mk('div', null, 'fields', { 'data-hotel-filters': '' }); fbox.append(ff(x.country, fCountry), ff(FL.city[LX], fCity), ff(FL.stars[LX], fStars), ff(x.maxPrice, fMax), ff(FL.q[LX], fQ)); box.append(fbox);
    const OCC = occupancyPanel(lang); box.append(OCC.el);
    const noMatch = mk('p', x.none, 'muted', { 'data-hotel-none': '', role: 'status' }); noMatch.hidden = true; box.append(noMatch);
    const applyFilters = () => { let shown = 0; const max = Number(fMax.value) || 0;
      for (const el of box.querySelectorAll('[data-hotel]')) { const h = r.data.hotels.find(y => y.slug === el.getAttribute('data-hotel')); const q = fQ.value.trim().toLowerCase();
        el.hidden = !!((fCountry.value && h.country !== fCountry.value) || (fCity.value && h.city !== fCity.value) || h.stars < Number(fStars.value) || (q && !Object.values(h.name).some(n => String(n || '').toLowerCase().includes(q)))
          || (max && !h.rooms.some(rm => rm.priceIqd != null && rm.priceIqd <= max)) || (OCC.filterFit() && !h.rooms.some(rm => OCC.state().rooms.every(q => OCC.beds(q) <= rm.capacity))));
        if (!el.hidden) shown++; }
      noMatch.hidden = shown > 0; };
    fCountry.onchange = fCity.onchange = fStars.onchange = applyFilters; fQ.oninput = fMax.oninput = applyFilters; OCC.on(applyFilters);
    r.data.hotels.forEach(h => {
      const card = mk('div', null, 'note', { 'data-hotel': h.slug }); card.append(mk('strong', h.name[lang] || h.name.en), mk('p', '★'.repeat(h.stars) + ' · ' + (CITY[h.city] || [h.city, h.city, h.city])[LX] + (h.address ? ' · ' + h.address : ''), 'muted'));
      if (h.images && h.images.length) { const g = mk('div', null, 'hotel-photos', { 'data-hotel-photos': '', 'aria-label': x.photos, role: 'group' });
        h.images.slice(0, 4).forEach((src, k) => g.append(mk('img', null, null, { src, alt: (h.name[lang] || h.name.en) + ' ' + (k + 1), loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }))); card.append(g); }
      const dsc = h.description && (h.description[lang] || h.description.en); if (dsc) card.append(mk('p', dsc, 'muted'));
      const mapHref = h.location ? 'https://www.openstreetmap.org/?mlat=' + h.location.lat + '&mlon=' + h.location.lng + '#map=16/' + h.location.lat + '/' + h.location.lng
        : 'https://www.openstreetmap.org/search?query=' + encodeURIComponent((h.name.en || '') + ' ' + (CITY[h.city] || ['', '', h.city])[2]);
      const map = mk('a', h.location ? x.onMap : FL.map[LX], 'ghost2 small', { href: mapHref, target: '_blank', rel: 'noopener noreferrer', 'data-hotel-map': h.slug }); card.append(map);
      h.rooms.forEach(rm => {
        const msg = mk('p', '', 'muted', { role: 'status', 'aria-live': 'polite' }), fit = mk('p', '', 'muted', { 'data-hotel-fit': h.slug + ':' + rm.code });
        card.append(mk('p', (rm.name[lang] || rm.name.en) + ' · ' + t.guests + ': ' + nf(rm.capacity), null), mk('p', nf(rm.priceToman) + ' T · ' + nf(rm.priceIqd) + ' IQD ' + t.night, 'muted'), fit);
        if (!Api.token.get()) { const a = mk('a', t.login, 'ghost2 linkbtn'); a.href = '#/profile'; card.append(a); return; }
        const note = mk('input', null, null, { type: 'text', maxlength: '500' }), nid = 'h-' + h.slug + '-' + rm.code + '-note', nl = mk('label', t.note); note.id = nid; nl.htmlFor = nid;
        const nd = mk('div', null, 'field'); nd.append(nl, note);
        const b = mk('button', t.send, 'cta', { type: 'button', 'data-hotel-send': h.slug + ':' + rm.code }); let key = null;
        // R7.2 price and capacity follow the search panel; every change is recomputed (the server checks again)
        const upd = () => { const o = OCC.state(), ok = o.rooms.every(r => OCC.beds(r) <= rm.capacity), n = o.nights;
          fit.textContent = !ok ? OCC.tx('noFit') : n < 1 ? OCC.tx('badDates') : OCC.tx('forStay').replace('{n}', nf(n)).replace('{r}', nf(o.rooms.length)) + ': ' + nf(rm.priceToman == null ? null : rm.priceToman * n * o.rooms.length) + ' T · ' + nf(rm.priceIqd == null ? null : rm.priceIqd * n * o.rooms.length) + ' IQD';
          fit.className = ok && n >= 1 ? 'note' : 'err'; b.disabled = !ok || n < 1; card.dataset.fits = String(ok); };
        OCC.on(upd); upd();
        b.onclick = async () => {
          const o = OCC.state(); b.disabled = true; key = key || newKey();
          const x = await Api.post('/api/hotels/requests', { hotelSlug: h.slug, roomCode: rm.code, checkIn: o.checkIn, checkOut: o.checkOut, occupancy: o.rooms, note: note.value || null }, { idempotencyKey: key, timeout: 20000 });
          b.disabled = false; if (x.status === 0 || x.status >= 500) { msg.textContent = t.retry; return; }
          key = null; msg.textContent = x.ok ? t.sent + ': ' + x.data.requestNo : (x.error.message || x.error.code); if (x.ok) loadMine();
        };
        card.append(nd, b, msg);
      });
      box.append(card);
    });
    async function loadMine() {
      if (!Api.token.get()) return; const q = await Api.get('/api/hotels/requests', { retries: 1 }); if (!q.ok || !q.data.requests.length) { mine.replaceChildren(); return; }
      mine.replaceChildren(mk('h3', t.mine), ...q.data.requests.map(rq => {
        const row = mk('div', null, 'note', { 'data-hotel-request': rq.request_no }), m = mk('p', '', 'muted', { role: 'status' });
        row.append(mk('p', rq.request_no + ' · ' + (rq['name_' + lang] || rq.name_en) + ' · ' + rq.check_in + ' → ' + rq.check_out + ' · ' + (t.st[rq.status] || rq.status)));
        if (rq.quoted_iqd != null || rq.quoted_toman != null) row.append(mk('p', x.total + ': ' + nf(rq.quoted_iqd == null ? null : Number(rq.quoted_iqd)) + ' IQD · ' + nf(rq.quoted_toman == null ? null : Number(rq.quoted_toman)) + ' T', 'muted'));
        if (rq.status === 'confirmed_offline') for (const l of ['ar', 'fa', 'en']) {   // booking document in the three languages
          const d = mk('button', x.doc + ' ' + ({ ar: 'ع', fa: 'ف', en: 'EN' })[l], 'ghost2 small', { type: 'button', 'data-hotel-doc': rq.request_no + ':' + l });
          d.onclick = async () => { const res = await fetch('/api/hotels/requests/' + rq.request_no + '/voucher?lang=' + l, { headers: { Authorization: 'Bearer ' + Api.token.get() } });
            if (!res.ok) { const j = await res.json().catch(() => ({})); m.textContent = (j.error && j.error.message) || '?'; return; }
            const u = URL.createObjectURL(await res.blob()), a = document.createElement('a'); a.href = u; a.download = 'miri-hotel-' + rq.request_no + '-' + l + '.pdf'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
          row.append(d);
        }
        if (['new', 'contacting', 'confirmed_offline'].includes(rq.status)) {
          const c = mk('button', x.cancel, 'ghost2 small', { type: 'button', 'data-hotel-cancel': rq.request_no });
          c.onclick = async () => { if (!confirm(x.cancelQ)) return; c.disabled = true; const z = await Api.post('/api/hotels/requests/cancel', { requestNo: rq.request_no }); c.disabled = false;
            m.textContent = z.ok ? x.cancelled : (z.error.message || z.error.code); if (z.ok) loadMine(); };
          row.append(c);
        }
        row.append(m); return row;
      }));
    }
    box.append(mine); loadMine();
    root.append(box);
  }
  // R7.2 stay + rooms panel: check-in/out (nights), 1-5 rooms, adults 1-6 and children 0-4 per room with each child's age.
  // A child under 2 takes no bed. Changing anything after the results recomputes prices and room fit at once.
  const OT = { stay: ['الإقامة والغرف', 'اقامت و اتاق‌ها', 'Stay and rooms'], nights: ['ليالٍ', 'شب', 'nights'], room: ['الغرفة', 'اتاق', 'Room'], adults: ['البالغون', 'بزرگسال', 'Adults'], children: ['الأطفال', 'کودک', 'Children'],
    age: ['عمر الطفل', 'سن کودک', 'Child age'], under1: ['أقل من سنة', 'زیر یک سال', 'Under 1'], addRoom: ['إضافة غرفة', 'افزودن اتاق', 'Add room'], delRoom: ['حذف الغرفة', 'حذف اتاق', 'Remove room'],
    onlyFit: ['أظهر الفنادق التي تتسع فقط', 'فقط هتل‌هایی که جا دارند', 'Show only hotels that fit'], noFit: ['هذه الغرفة لا تتسع لعدد الضيوف في كل غرفة.', 'این اتاق برای تعداد مهمان هر اتاق جا ندارد.', 'This room does not fit the guests of each room.'],
    badDates: ['تاريخ الخروج يجب أن يكون بعد تاريخ الدخول.', 'تاریخ خروج باید بعد از ورود باشد.', 'Check-out must be after check-in.'], forStay: ['السعر لـ {n} ليالٍ و{r} غرف', 'قیمت برای {n} شب و {r} اتاق', 'Price for {n} nights, {r} room(s)'],
    sim: ['بيانات فنادق تجريبية: لا تعني توفراً حقيقياً.', 'داده هتل آزمایشی است و موجودی واقعی را نشان نمی‌دهد.', 'Test hotel data: this is not real availability.'] };
  function occupancyPanel(lang) {
    const LX = { ar: 0, fa: 1, en: 2 }[lang] ?? 0, tx = k => OT[k][LX], subs = [];
    const st = { checkIn: day(7), checkOut: day(9), rooms: [{ adults: 1, childAges: [] }], onlyFit: true };
    const el = mk('fieldset', null, 'note', { 'data-hotel-occupancy': '' }), body = mk('div');
    const emit = () => { for (const f of subs) f(); };
    const stepper = (label, val, min, max, set, attr) => { const d = mk('div', null, 'field stepper'), id = 'oc-' + Math.random().toString(36).slice(2, 8), l = mk('label', label), minus = mk('button', '−', 'ghost2 small', { type: 'button', 'aria-label': label + ' −' }), out = mk('output', String(val), null, { id, 'data-step': attr }), plus = mk('button', '+', 'ghost2 small', { type: 'button', 'aria-label': label + ' +', 'data-step-plus': attr });
      l.htmlFor = id; minus.disabled = val <= min; plus.disabled = val >= max; minus.onclick = () => set(val - 1); plus.onclick = () => set(val + 1); const row = mk('div', null, 'row'); row.append(minus, out, plus); d.append(l, row); return d; };
    function draw() {
      const ci = mk('input', null, null, { type: 'date', value: st.checkIn, min: day(0), 'data-hotel-in': '' }), co = mk('input', null, null, { type: 'date', value: st.checkOut, min: day(1), 'data-hotel-out': '' });
      ci.onchange = () => { st.checkIn = ci.value; if (st.checkOut <= st.checkIn) { st.checkOut = new Date(Date.parse(st.checkIn) + 86400000).toISOString().slice(0, 10); co.value = st.checkOut; } nightsOut.textContent = nf(state().nights) + ' ' + tx('nights'); emit(); };
      co.onchange = () => { st.checkOut = co.value; nightsOut.textContent = nf(state().nights) + ' ' + tx('nights'); emit(); };
      const ff = (t, c) => { const d = mk('div', null, 'field'), l = mk('label', t), id = 'oc-' + Math.random().toString(36).slice(2, 8); c.id = id; l.htmlFor = id; d.append(l, c); return d; };
      const nightsOut = mk('strong', nf(state().nights) + ' ' + tx('nights'), null, { 'data-hotel-nights': '' });
      const top = mk('div', null, 'fields'); top.append(ff(L().in, ci), ff(L().out, co)); top.append(nightsOut);
      const rooms = mk('div', null, 'occ-rooms');
      st.rooms.forEach((r, i) => {
        const rb = mk('div', null, 'occ-room', { 'data-occ-room': String(i) }); rb.append(mk('strong', tx('room') + ' ' + nf(i + 1)));
        const g = mk('div', null, 'fields');
        g.append(stepper(tx('adults'), r.adults, 1, 6, v => { r.adults = v; draw(); emit(); }, 'adults-' + i), stepper(tx('children'), r.childAges.length, 0, 4, v => { if (v > r.childAges.length) r.childAges.push(5); else r.childAges.pop(); draw(); emit(); }, 'children-' + i));
        r.childAges.forEach((a, k) => { const s = mk('select', null, null, { 'data-child-age': i + '-' + k }); for (let y = 0; y <= 17; y++) { const o = mk('option', y === 0 ? tx('under1') : nf(y)); o.value = String(y); if (y === a) o.selected = true; s.append(o); } s.onchange = () => { r.childAges[k] = Number(s.value); emit(); }; g.append(ff(tx('age') + ' ' + nf(k + 1), s)); });
        rb.append(g);
        if (st.rooms.length > 1) { const del = mk('button', tx('delRoom'), 'ghost2 small', { type: 'button', 'data-occ-del': String(i) }); del.onclick = () => { st.rooms.splice(i, 1); draw(); emit(); }; rb.append(del); }
        rooms.append(rb);
      });
      const add = mk('button', tx('addRoom'), 'ghost2 small', { type: 'button', 'data-occ-add': '' }); add.disabled = st.rooms.length >= 5; add.onclick = () => { st.rooms.push({ adults: 1, childAges: [] }); draw(); emit(); };
      const of = mk('input', null, null, { type: 'checkbox', 'data-hotel-only-fit': '' }); of.checked = st.onlyFit; of.onchange = () => { st.onlyFit = of.checked; emit(); };
      const ofl = mk('label', null, 'row'); ofl.append(of, mk('span', ' ' + tx('onlyFit')));
      body.replaceChildren(top, rooms, add, ofl, mk('p', tx('sim'), 'muted small'));
    }
    function state() { const n = Math.round((Date.parse(st.checkOut + 'T00:00:00Z') - Date.parse(st.checkIn + 'T00:00:00Z')) / 86400000); return { checkIn: st.checkIn, checkOut: st.checkOut, nights: Number.isFinite(n) ? n : 0, rooms: st.rooms.map(r => ({ adults: r.adults, childAges: r.childAges.slice() })) }; }
    el.append(mk('legend', tx('stay')), body); draw();
    return { el, state, on: f => subs.push(f), beds: r => r.adults + r.childAges.filter(a => a >= 2).length, filterFit: () => st.onlyFit, tx };
  }
  // Notifications box for the signed-in customer (profile page).
  function notifyBox() {
    const t = L(), box = mk('section', null, 'card', { 'data-notifications': '' }), list = mk('div'), mark = mk('button', t.markRead, 'ghost2', { type: 'button' });
    box.append(mk('h3', t.notif), list, mark);
    const fill = (s, p) => s.replace(/\{(\w+)\}/g, (_, k) => k === 'status' ? (t.st[p.status] || p.status || '') : (p[k] == null ? '' : String(p[k])));
    let ids = [];
    async function load() {
      const r = await Api.get('/api/me/notifications', { retries: 1 }); if (!r.ok) { box.hidden = true; return; }
      const n = r.data.notifications; ids = n.filter(x => !x.read_at).map(x => x.id); mark.hidden = !ids.length;
      list.replaceChildren(...(n.length ? n.map(x => mk('p', fill(t.k[x.kind] || x.kind, x.params || {}), x.read_at ? 'muted' : 'note', { 'data-notification': x.kind })) : [mk('p', t.none, 'muted')]));
    }
    mark.onclick = async () => { if (!ids.length) return; await Api.post('/api/me/notifications/read', { ids }); load(); };
    load(); return box;
  }
  window.MiriHotels = { mount }; window.MiriNotify = { box: notifyBox };
})();
