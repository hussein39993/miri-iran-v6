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
  const cur = () => { const l = (window.UI && UI.S && UI.S.lang) || document.documentElement.lang || 'ar'; return T[l] ? l : 'ar'; };
  const L = () => T[cur()], nf = n => n == null ? '—' : new Intl.NumberFormat(cur()).format(n);
  const mk = (tag, text, cls, attrs) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  const newKey = () => 'hotel-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
  const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

  async function mount(root) {
    const head0 = root.querySelector('.svc-head');
    const r = await Api.get('/api/hotels', { retries: 1 }); if (!r.ok || !r.data || !Array.isArray(r.data.hotels) || !r.data.hotels.length) return;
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
    const fbox = mk('div', null, 'fields', { 'data-hotel-filters': '' }); fbox.append(ff(FL.city[LX], fCity), ff(FL.stars[LX], fStars), ff(FL.q[LX], fQ)); box.append(fbox);
    const applyFilters = () => { for (const el of box.querySelectorAll('[data-hotel]')) { const h = r.data.hotels.find(x => x.slug === el.getAttribute('data-hotel')); const q = fQ.value.trim().toLowerCase();
      el.hidden = !!((fCity.value && h.city !== fCity.value) || h.stars < Number(fStars.value) || (q && !Object.values(h.name).some(n => String(n).toLowerCase().includes(q)))); } };
    fCity.onchange = fStars.onchange = applyFilters; fQ.oninput = applyFilters;
    r.data.hotels.forEach(h => {
      const card = mk('div', null, 'note', { 'data-hotel': h.slug }); card.append(mk('strong', h.name[lang] || h.name.en), mk('p', '★'.repeat(h.stars) + ' · ' + (CITY[h.city] || [h.city, h.city, h.city])[LX] + (h.address ? ' · ' + h.address : ''), 'muted'));
      const map = mk('a', FL.map[LX], 'ghost2 small', { href: 'https://www.openstreetmap.org/search?query=' + encodeURIComponent((h.name.en || '') + ' ' + (CITY[h.city] || ['', '', h.city])[2]), target: '_blank', rel: 'noopener noreferrer', 'data-hotel-map': h.slug }); card.append(map);
      h.rooms.forEach(rm => {
        const msg = mk('p', '', 'muted', { role: 'status', 'aria-live': 'polite' });
        card.append(mk('p', (rm.name[lang] || rm.name.en) + ' · ' + t.guests + ': ' + nf(rm.capacity), null), mk('p', nf(rm.priceToman) + ' T · ' + nf(rm.priceIqd) + ' IQD ' + t.night, 'muted'));
        if (!Api.token.get()) { const a = mk('a', t.login, 'ghost2 linkbtn'); a.href = '#/profile'; card.append(a); return; }
        const uid = 'h-' + h.slug + '-' + rm.code, lab = (id, text, ctrl) => { ctrl.id = id; const d = mk('div', null, 'field'), l = mk('label', text); l.htmlFor = id; d.append(l, ctrl); return d; };
        const ci = mk('input', null, null, { type: 'date', 'aria-label': t.in, value: day(7), min: day(0) }), co = mk('input', null, null, { type: 'date', 'aria-label': t.out, value: day(9), min: day(1) });
        const g = mk('input', null, null, { type: 'number', min: '1', max: String(rm.capacity), value: '1', 'aria-label': t.guests, inputmode: 'numeric' }), note = mk('input', null, null, { type: 'text', maxlength: '500' });
        const b = mk('button', t.send, 'cta', { type: 'button', 'data-hotel-send': h.slug + ':' + rm.code }); let key = null;
        b.onclick = async () => {
          b.disabled = true; key = key || newKey();
          const x = await Api.post('/api/hotels/requests', { hotelSlug: h.slug, roomCode: rm.code, checkIn: ci.value, checkOut: co.value, guests: Number(g.value), note: note.value || null }, { idempotencyKey: key, timeout: 20000 });
          b.disabled = false; if (x.status === 0 || x.status >= 500) { msg.textContent = t.retry; return; }
          key = null; msg.textContent = x.ok ? t.sent + ': ' + x.data.requestNo : (x.error.message || x.error.code); if (x.ok) loadMine();
        };
        const row = mk('div', null, 'fields'); row.append(lab(uid + '-in', t.in, ci), lab(uid + '-out', t.out, co), lab(uid + '-g', t.guests, g), lab(uid + '-note', t.note, note));
        card.append(row, b, msg);
      });
      box.append(card);
    });
    async function loadMine() {
      if (!Api.token.get()) return; const q = await Api.get('/api/hotels/requests', { retries: 1 }); if (!q.ok || !q.data.requests.length) { mine.replaceChildren(); return; }
      mine.replaceChildren(mk('h3', t.mine), ...q.data.requests.map(x => mk('p', x.request_no + ' · ' + (x['name_' + lang] || x.name_en) + ' · ' + x.check_in + ' → ' + x.check_out + ' · ' + (t.st[x.status] || x.status), 'muted', { 'data-hotel-request': x.request_no })));
    }
    box.append(mine); loadMine();
    root.append(box);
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
