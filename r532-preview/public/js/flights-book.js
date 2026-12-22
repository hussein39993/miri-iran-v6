'use strict';
// R6.8 customer flight booking (Snapp Trip provider path; on staging its transport is a labelled SIMULATOR, nothing is real).
// search -> pick -> quote -> passengers -> pay from the SANDBOX wallet -> ticket -> my bookings -> cancel (refund to the wallet).
// Mounted on #/s/flight only when the server has bookings switched on (GET /api/bookings answers 200 or 401, not 404/405).
(() => {
  const AIR = ['THR', 'IKA', 'MHD', 'SYZ', 'IFN', 'TBZ', 'KIH', 'AWZ', 'KSH', 'NJF', 'BGW', 'BSR', 'EBL'];
  const CITY = { THR: ['طهران (مهرآباد)', 'تهران (مهرآباد)', 'Tehran Mehrabad'], IKA: ['طهران (الإمام)', 'تهران (امام)', 'Tehran IKA'], MHD: ['مشهد', 'مشهد', 'Mashhad'], SYZ: ['شيراز', 'شیراز', 'Shiraz'],
    IFN: ['أصفهان', 'اصفهان', 'Isfahan'], TBZ: ['تبريز', 'تبریز', 'Tabriz'], KIH: ['كيش', 'کیش', 'Kish'], AWZ: ['الأهواز', 'اهواز', 'Ahvaz'], KSH: ['كرمانشاه', 'کرمانشاه', 'Kermanshah'],
    NJF: ['النجف', 'نجف', 'Najaf'], BGW: ['بغداد', 'بغداد', 'Baghdad'], BSR: ['البصرة', 'بصره', 'Basra'], EBL: ['أربيل', 'اربیل', 'Erbil'] };
  const T = {
    title: ['حجز طيران', 'رزرو پرواز', 'Book a flight'], simShort: ['محاكاة', 'شبیه‌سازی', 'Simulated'], sort: ['الترتيب', 'مرتب‌سازی', 'Sort'], cheap: ['الأرخص', 'ارزان‌ترین', 'Cheapest'], early: ['الأبكر', 'زودترین', 'Earliest'], direct: ['مباشر فقط', 'فقط مستقیم', 'Direct only'], airline: ['شركة الطيران', 'ایرلاین', 'Airline'], all: ['الكل', 'همه', 'All'], maxPrice: ['أقصى سعر (تومان)', 'حداکثر قیمت (تومان)', 'Max price (toman)'], shown: ['رحلات معروضة', 'پرواز نمایش داده شده', 'flights shown'], pdf: ['التذكرة PDF', 'بلیت PDF', 'Ticket PDF'], withPrice: ['مع السعر', 'با قیمت', 'with price'], noPriceT: ['بدون سعر', 'بدون قیمت', 'without price'], sim: ['محاكاة لـ Snapp Trip: رحلات وأسعار وهمية، لا تُصدر تذاكر حقيقية، والدفع من رصيد تجريبي.', 'شبیه‌سازی Snapp Trip: پروازها و قیمت‌ها ساختگی است، بلیت واقعی صادر نمی‌شود و پرداخت از موجودی آزمایشی است.', 'Snapp Trip simulation: fictional flights and prices, no real tickets, paid from a sandbox balance.'],
    login: ['سجّل الدخول لحجز رحلة.', 'برای رزرو وارد شوید.', 'Sign in to book a flight.'], from: ['من', 'مبدأ', 'From'], to: ['إلى', 'مقصد', 'To'], date: ['تاريخ الذهاب', 'تاریخ رفت', 'Departure'], back: ['تاريخ العودة', 'تاریخ برگشت', 'Return'],
    oneway: ['ذهاب فقط', 'یک طرفه', 'One way'], ret: ['ذهاب وعودة', 'رفت و برگشت', 'Return'], adult: ['بالغون', 'بزرگسال', 'Adults'], child: ['أطفال (2-11)', 'کودک (۲-۱۱)', 'Children (2-11)'], infant: ['رضّع (<2)', 'نوزاد (<۲)', 'Infants (<2)'],
    cabin: ['الدرجة', 'کلاس', 'Cabin'], eco: ['اقتصادية', 'اکونومی', 'Economy'], bus: ['رجال أعمال', 'بیزینس', 'Business'], search: ['ابحث', 'جستجو', 'Search'], none: ['لا توجد رحلات.', 'پروازی یافت نشد.', 'No flights found.'],
    pick: ['اختر', 'انتخاب', 'Select'], stops0: ['مباشر', 'مستقیم', 'Direct'], stops: ['توقف', 'توقف', 'stop(s)'], fare: ['سعر التذاكر', 'قیمت بلیت', 'Fare'], fee: ['رسوم الخدمة', 'کارمزد خدمات', 'Service fee'],
    total: ['المجموع', 'مجموع', 'Total'], balance: ['رصيد محفظتك', 'موجودی کیف پول', 'Your wallet balance'], noFunds: ['الرصيد غير كافٍ.', 'موجودی کافی نیست.', 'Insufficient balance.'],
    pax: ['المسافر', 'مسافر', 'Passenger'], first: ['الاسم الأول (كما في الجواز)', 'نام (مطابق گذرنامه)', 'First name (as on passport)'], last: ['اسم العائلة', 'نام خانوادگی', 'Last name'],
    birth: ['تاريخ الميلاد', 'تاریخ تولد', 'Date of birth'], gender: ['الجنس', 'جنسیت', 'Gender'], male: ['ذكر', 'مرد', 'Male'], female: ['أنثى', 'زن', 'Female'], nat: ['الجنسية', 'ملیت', 'Nationality'],
    nid: ['الرقم الوطني الإيراني (10 أرقام)', 'کد ملی (۱۰ رقم)', 'Iranian national ID (10 digits)'], doc: ['رقم الجواز', 'شماره گذرنامه', 'Passport number'], exp: ['انتهاء الجواز', 'انقضای گذرنامه', 'Passport expiry'],
    issue: ['تاريخ إصدار الجواز', 'تاریخ صدور گذرنامه', 'Passport issue date'], dcountry: ['بلد إصدار الجواز', 'کشور صادرکننده', 'Passport country'], phone: ['رقم الهاتف للتواصل', 'شماره تماس', 'Contact phone'],
    accept: ['قرأت شروط الإلغاء والاسترداد وأوافق عليها.', 'شرایط لغو و استرداد را خواندم و می‌پذیرم.', 'I have read and accept the cancellation and refund terms.'],
    pay: ['ادفع من المحفظة واحجز', 'پرداخت از کیف پول و رزرو', 'Pay from wallet and book'], working: ['جارٍ الحجز…', 'در حال رزرو…', 'Booking…'], retry: ['لم يصل الرد. اضغط مرة أخرى؛ لن يتكرر الخصم.', 'پاسخی نرسید. دوباره بزنید؛ دوبار کسر نمی‌شود.', 'No answer. Press again; you will not be charged twice.'],
    mine: ['حجوزاتي', 'رزروهای من', 'My bookings'], ticket: ['رقم التذكرة', 'شماره بلیت', 'Ticket'], cancel: ['إلغاء الحجز', 'لغو رزرو', 'Cancel booking'], confirmCancel: ['تأكيد إلغاء الحجز؟ تُخصم غرامة شركة الطيران.', 'لغو رزرو تأیید شود؟ جریمه ایرلاین کسر می‌شود.', 'Cancel this booking? The airline penalty applies.'],
    refunded: ['أُعيد إلى محفظتك', 'به کیف پول برگشت', 'Refunded to your wallet'], penalty: ['غرامة الإلغاء', 'جریمه لغو', 'Cancellation penalty'], newSearch: ['بحث جديد', 'جستجوی جدید', 'New search'],
    st: { ticketed: ['صدرت التذكرة', 'بلیت صادر شد', 'Ticket issued'], cancelled: ['ملغى', 'لغو شد', 'Cancelled'], failed: ['فشل (أُعيد المبلغ)', 'ناموفق (مبلغ برگشت)', 'Failed (refunded)'], ticket_unknown: ['قيد التأكيد (المبلغ محجوز)', 'در انتظار تأیید (مبلغ مسدود)', 'Being confirmed (amount held)'], provider_unknown: ['قيد التأكيد (المبلغ محجوز)', 'در انتظار تأیید (مبلغ مسدود)', 'Being confirmed (amount held)'], reserved: ['محجوز', 'رزرو شد', 'Reserved'], partially_cancelled: ['ملغى جزئياً', 'لغو جزئی', 'Partly cancelled'], expired: ['انتهت المهلة', 'منقضی', 'Expired'], awaiting_operator: ['لدى الموظف', 'نزد اپراتور', 'With an operator'], cancel_unknown: ['الإلغاء قيد التأكيد', 'لغو در انتظار تأیید', 'Cancellation being confirmed'] },
    err: { PRICE_INCREASED: ['ارتفع السعر. راجع السعر الجديد.', 'قیمت افزایش یافت.', 'The price went up.'], INSUFFICIENT_FUNDS: ['الرصيد غير كافٍ.', 'موجودی کافی نیست.', 'Insufficient balance.'], OFFER_NOT_FOUND: ['انتهت صلاحية العرض. ابحث مجدداً.', 'پیشنهاد منقضی شد. دوباره جستجو کنید.', 'The offer expired. Search again.'], VALIDATION_ERROR: ['تحقق من البيانات المظللة.', 'اطلاعات مشخص‌شده را بررسی کنید.', 'Check the highlighted fields.'], CANCEL_REFUSED: ['رفض المزوّد الإلغاء. لم يتغير شيء.', 'لغو توسط تأمین‌کننده رد شد. چیزی تغییر نکرد.', 'The provider refused the cancellation. Nothing changed.'], PROVIDER_SEARCH_FAILED: ['تعذّر البحث. حاول مجدداً.', 'جستجو ناموفق بود.', 'Search failed. Try again.'] }
  };
  const lang = () => { const l = (window.UI && UI.S && UI.S.lang) || document.documentElement.lang || 'ar'; return ['ar', 'fa', 'en'].includes(l) ? l : 'ar'; };
  const LI = () => ({ ar: 0, fa: 1, en: 2 })[lang()], tx = k => (T[k] || [k])[LI()], nf = n => new Intl.NumberFormat(lang()).format(n);
  const mk = (tag, text, cls, attrs) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  let uid = 0; const field = (label, ctrl) => { const id = 'fb-' + (++uid); ctrl.id = id; const d = mk('div', null, 'field'), l = mk('label', label); l.htmlFor = id; const e = mk('small', '', 'err', { role: 'alert' }); d.append(l, ctrl, e); d._err = e; return d; };
  const select = (opts, val) => { const s = mk('select'); for (const [v, t] of opts) { const o = mk('option', t); o.value = v; if (v === val) o.selected = true; s.append(o); } return s; };
  const input = (type, attrs) => mk('input', null, null, Object.assign({ type }, attrs || {}));
  const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const city = c => (CITY[c] || [c, c, c])[LI()] + ' (' + c + ')';
  const errText = e => { const m = T.err[e && e.code]; return m ? m[LI()] : (e && e.message) || (e && e.code) || '?'; };
  const time = iso => String(iso || '').slice(11, 16), newKey = () => 'flt-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));

  let lastAvail = null;
  async function available() { const r = await Api.get('/api/bookings', { retries: 0 }); lastAvail = r; return r.ok || r.status === 401; }
  async function mount(root) {
    const head0 = root.querySelector('.svc-head');   // the page may change while we wait: never insert into another page
    if (!(await available())) { if (head0 && root.contains(head0) && window.MiriTestPhase) MiriTestPhase.notice(root, lastAvail); return; }   // R7.1 clear message, no fake demo
    if (head0 && !root.contains(head0)) return;
    const box = mk('section', null, 'card', { 'data-flight-booking': '' }); box.append(mk('h2', tx('title')), mk('p', tx('sim'), 'banner', { 'data-simulation-notice': '' }));
    // Real booking replaces the old demo wizard on this page: place the card under the page title and hide the demo parts.
    const head = root.querySelector('.svc-head'); const demo = head ? Array.from(root.children).filter(x => x !== head) : [];
    if (head) head.after(box); else root.prepend(box);
    for (const d of demo) d.hidden = true;
    if (!Api.token.get()) { const a = mk('a', tx('login'), 'ghost2 linkbtn'); a.href = '#/profile'; box.append(a); return; }
    const stage = mk('div'), mine = mk('div', null, null, { 'data-my-bookings': '' }); box.append(stage, mine);
    searchForm(stage); loadMine(mine);
  }
  // ---------- 1) search ----------
  function searchForm(stage) {
    const trip = select([['ONE_WAY', tx('oneway')], ['RETURN', tx('ret')]], 'ONE_WAY'), from = select(AIR.map(c => [c, city(c)]), 'THR'), to = select(AIR.map(c => [c, city(c)]), 'MHD');
    const d1 = input('date', { value: day(14), min: day(0) }), d2 = input('date', { value: day(21), min: day(1) }), cab = select([['ECONOMY', tx('eco')], ['BUSINESS', tx('bus')]], 'ECONOMY');
    const num = v => input('number', { min: '0', max: '9', value: String(v), inputmode: 'numeric' }), ad = num(1), ch = num(0), inf = num(0);
    const backF = field(tx('back'), d2), out = mk('p', '', 'err', { role: 'alert' }), go = mk('button', tx('search'), 'cta', { type: 'button', 'data-flight-search': '' });
    const sync = () => { backF.hidden = trip.value !== 'RETURN'; }; trip.onchange = sync; sync();
    const g = mk('div', null, 'fields'); g.append(field(tx('oneway') + ' / ' + tx('ret'), trip), field(tx('from'), from), field(tx('to'), to), field(tx('date'), d1), backF, field(tx('cabin'), cab), field(tx('adult'), ad), field(tx('child'), ch), field(tx('infant'), inf));
    stage.replaceChildren(g, go, out);
    go.onclick = async () => {
      out.textContent = ''; go.disabled = true;
      const legs = [{ origin: from.value, destination: to.value, date: d1.value }]; if (trip.value === 'RETURN') legs.push({ origin: to.value, destination: from.value, date: d2.value });
      const q = { adult: Number(ad.value), child: Number(ch.value), infant: Number(inf.value), tripType: trip.value, cabin: cab.value, legs };
      const r = await Api.post('/api/bookings/search', q, { timeout: 40000 }); go.disabled = false;
      if (!r.ok) { out.textContent = errText(r.error); return; }
      results(stage, r.data.offers, q);
    };
  }
  // ---------- 2) results ----------
  function results(stage, offers, q) {
    const back = mk('button', tx('newSearch'), 'ghost2', { type: 'button' }); back.onclick = () => searchForm(stage);
    const list = mk('div', null, null, { 'data-flight-results': '' });
    // R7.0 filters + sorting (client side on the offers already returned)
    const carriers = Array.from(new Set(offers.flatMap(o => o.carriers || []))).sort();
    const sortS = select([['price', tx('cheap')], ['time', tx('early')]], 'price'), airS = select([['', tx('all')]].concat(carriers.map(c => [c, c])), ''), direct = input('checkbox', { 'data-filter-direct': '' }), maxP = input('number', { min: '0', inputmode: 'numeric', 'data-filter-max': '' });
    sortS.setAttribute('data-sort', ''); airS.setAttribute('data-filter-airline', '');
    const dl = mk('label', null, 'row'); dl.append(direct, mk('span', ' ' + tx('direct')));
    const fl = mk('div', null, 'fields', { 'data-flight-filters': '' }); fl.append(field(tx('sort'), sortS), field(tx('airline'), airS), field(tx('maxPrice'), maxP), dl);
    const count = mk('p', '', 'muted', { 'data-shown': '' });
    const draw = () => {
      let xs = offers.filter(o => (!direct.checked || o.stops === 0) && (!airS.value || (o.carriers || []).includes(airS.value)) && (!maxP.value || o.totalFareToman <= Number(maxP.value)));
      xs = xs.slice().sort((a, b) => sortS.value === 'time' ? String(a.departureAt).localeCompare(String(b.departureAt)) : a.totalFareToman - b.totalFareToman);
      list.replaceChildren(); count.textContent = nf(xs.length) + ' ' + tx('shown'); render(xs);
    };
    sortS.onchange = airS.onchange = direct.onchange = draw; maxP.oninput = draw;
    stage.replaceChildren(back, fl, count, list); draw();
    function render(xs) {
    if (!xs.length) list.append(mk('p', tx('none'), 'muted'));
    for (const o of xs) {
      const c = mk('div', null, 'note', { 'data-offer': o.offerId });
      c.append(mk('strong', city(o.from) + ' → ' + city(o.to)), mk('p', time(o.departureAt) + ' – ' + time(o.arrivalAt) + ' · ' + o.carriers.join(' / ') + ' ' + (o.flightNumbers || []).join(' / ') + ' · ' + (o.stops ? o.stops + ' ' + tx('stops') : tx('stops0')) + (o.baggage ? ' · ' + o.baggage : ''), 'muted'),
        mk('p', nf(o.totalFareToman) + ' T · ' + nf(o.passengerCount) + ' ' + tx('pax'), null));
      if (o.simulated) c.append(mk('span', tx('simShort'), 'badge'));
      const b = mk('button', tx('pick'), 'cta small', { type: 'button', 'data-pick': o.offerId }); b.onclick = () => quote(stage, o, q); c.append(b); list.append(c);
    }
    }
  }
  // R7.0 e-ticket PDF download (the API needs the Bearer token, so the file is fetched and saved through a blob link)
  async function downloadTicket(no, lang, withPrice) {
    const r = await fetch('/api/bookings/' + no + '/ticket?lang=' + lang + '&price=' + (withPrice ? '1' : '0'), { headers: { Authorization: 'Bearer ' + Api.token.get() } });
    if (!r.ok) return false; const url = URL.createObjectURL(await r.blob()), a = document.createElement('a');
    a.href = url; a.download = 'miri-ticket-' + no + '-' + lang + '.pdf'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); return true;
  }
  function ticketButtons(no) {
    const d = mk('div', null, 'row', { 'data-ticket-pdf': no }); d.append(mk('small', tx('pdf') + ':', 'muted'));
    for (const [l, name] of [['ar', 'العربية'], ['fa', 'فارسی'], ['en', 'English']]) for (const wp of [true, false]) {
      const b = mk('button', name + ' · ' + (wp ? tx('withPrice') : tx('noPriceT')), 'ghost2 small', { type: 'button', 'data-pdf': l + (wp ? '-p' : '-n') }); b.onclick = () => downloadTicket(no, l, wp); d.append(b);
    }
    return d;
  }
  // ---------- 3) quote + passengers + pay ----------
  async function quote(stage, o, q) {
    const out = mk('p', '', 'err', { role: 'alert' }); stage.replaceChildren(mk('p', '…', 'muted'));
    const [r, w] = await Promise.all([Api.post('/api/bookings/quote', { offerId: o.offerId, passengerCount: o.passengerCount }), Api.get('/api/wallet/me', { retries: 1 })]);
    if (!r.ok) { stage.replaceChildren(mk('p', errText(r.error), 'err')); const b = mk('button', tx('newSearch'), 'ghost2', { type: 'button' }); b.onclick = () => searchForm(stage); stage.append(b); return; }
    const p = r.data, bal = w.ok && w.data && w.data.wallet ? Number(w.data.wallet.availableToman ?? w.data.wallet.available ?? 0) : p.availableToman;
    const sum = mk('div', null, 'note', { 'data-quote': '' });
    sum.append(mk('p', tx('fare') + ': ' + nf(p.fareToman) + ' T'), mk('p', tx('fee') + ': ' + nf(p.platformFeeToman) + ' T'), mk('strong', tx('total') + ': ' + nf(p.totalToman) + ' T'), mk('p', tx('balance') + ': ' + nf(bal) + ' T', p.sufficientFunds ? 'muted' : 'err'));
    const intl = !(AIR.slice(0, 9).includes(o.from) && AIR.slice(0, 9).includes(o.to));
    const types = [].concat(Array(q.adult).fill('ADULT'), Array(q.child).fill('CHILD'), Array(q.infant).fill('INFANT')), forms = types.map((t, i) => paxForm(i, t, intl));
    const acc = input('checkbox', { 'data-accept': '' }), accL = mk('label', null, 'row'); accL.append(acc, mk('span', ' ' + tx('accept')));
    const pay = mk('button', tx('pay'), 'cta', { type: 'button', 'data-pay': '' }); let key = null;
    if (!p.sufficientFunds) { pay.disabled = true; out.textContent = tx('noFunds'); }
    pay.onclick = async () => {
      out.textContent = ''; for (const f of forms) f.clear(); if (!acc.checked) { out.textContent = tx('accept'); return; }
      pay.disabled = true; pay.textContent = tx('working'); key = key || newKey();
      const body = { offerId: o.offerId, expectedFareToman: p.fareToman, refundPolicy: p.refundPolicy, acceptedRefundPolicy: true, passengers: forms.map(f => f.value()) };
      const x = await Api.post('/api/bookings', body, { idempotencyKey: key, timeout: 60000 }); pay.disabled = false; pay.textContent = tx('pay');
      if (x.status === 0 || x.status >= 500) { out.textContent = tx('retry'); return; }
      if (!x.ok) { key = null; out.textContent = errText(x.error); if (x.error.fields) for (const [k, v] of Object.entries(x.error.fields)) { const m = /^passengers\[(\d+)\]\.(.+)$/.exec(k); if (m && forms[+m[1]]) forms[+m[1]].mark(m[2], v); } return; }
      done(stage, x.data.booking || x.data);
    };
    stage.replaceChildren(sum, ...forms.map(f => f.el), accL, pay, out);
  }
  function paxForm(i, type, intl) {
    const first = input('text', { autocomplete: 'given-name', maxlength: '60' }), last = input('text', { autocomplete: 'family-name', maxlength: '60' }), birth = input('date', { max: day(0) });
    const gender = select([['MALE', tx('male')], ['FEMALE', tx('female')]], 'MALE'), nat = select([['IR', 'Iran / إيران'], ['IQ', 'Iraq / العراق'], ['AF', 'Afghanistan'], ['TR', 'Türkiye'], ['OTHER', '…']], 'IQ');
    const natOther = input('text', { maxlength: '2', placeholder: 'ISO (e.g. SY)' }), nid = input('text', { inputmode: 'numeric', maxlength: '10' });
    const doc = input('text', { maxlength: '20', autocapitalize: 'characters' }), exp = input('date', { min: day(1) }), iss = input('date', { max: day(0) }), dc = input('text', { maxlength: '2', placeholder: 'IQ' }), phone = input('tel', { inputmode: 'tel', maxlength: '16', placeholder: '+964…' });
    const F = { firstName: field(tx('first'), first), lastName: field(tx('last'), last), birthDate: field(tx('birth'), birth), gender: field(tx('gender'), gender), nationality: field(tx('nat'), nat), natOther: field('ISO', natOther),
      nationalId: field(tx('nid'), nid), documentNumber: field(tx('doc'), doc), documentExpiry: field(tx('exp'), exp), documentIssueDate: field(tx('issue'), iss), documentCountry: field(tx('dcountry'), dc), phoneNumber: field(tx('phone'), phone) };
    const natVal = () => nat.value === 'OTHER' ? natOther.value.trim().toUpperCase() : nat.value;
    const sync = () => { F.natOther.hidden = nat.value !== 'OTHER'; F.nationalId.hidden = natVal() !== 'IR'; const pp = intl || natVal() !== 'IR'; F.documentIssueDate.hidden = !pp; F.documentCountry.hidden = !pp; if (!dc.value && pp) dc.placeholder = natVal() || 'IQ'; };
    nat.onchange = sync; natOther.oninput = sync; sync(); if (i !== 0) F.phoneNumber.hidden = true;
    const el = mk('fieldset', null, 'note', { 'data-passenger': String(i) }); el.append(mk('legend', tx('pax') + ' ' + nf(i + 1) + ' · ' + tx(type === 'ADULT' ? 'adult' : type === 'CHILD' ? 'child' : 'infant')));
    const g = mk('div', null, 'fields'); g.append(...Object.values(F)); el.append(g);
    return { el, clear: () => Object.values(F).forEach(f => { f._err.textContent = ''; }), mark: (k, v) => { const f = F[k.replace(/^profile\./, '')]; if (f) f._err.textContent = String(v); },
      value: () => { const pp = !F.documentIssueDate.hidden, prof = { gender: gender.value, nationality: natVal() };
        if (natVal() === 'IR') prof.nationalId = nid.value.trim(); if (pp) { prof.documentIssueDate = iss.value; prof.documentCountry = (dc.value || natVal()).trim().toUpperCase(); } if (i === 0) prof.phoneNumber = phone.value.trim();
        return { firstName: first.value.trim(), lastName: last.value.trim(), birthDate: birth.value, documentNumber: doc.value.trim().toUpperCase(), documentExpiry: exp.value, profile: prof }; } };
  }
  // ---------- 4) result + my bookings + cancel ----------
  function done(stage, b) {
    const c = mk('div', null, 'note', { 'data-booking-result': b.bookingNo }), back = mk('button', tx('newSearch'), 'ghost2', { type: 'button' }); back.onclick = () => searchForm(stage);
    c.append(mk('strong', b.bookingNo + ' · ' + ((T.st[b.status] || [b.status])[LI()])), mk('p', tx('total') + ': ' + nf(b.totalToman) + ' T'));
    if (b.ticketNo) c.append(mk('p', tx('ticket') + ': ' + b.ticketNo, null, { 'data-ticket': '' }));
    stage.replaceChildren(c, back); const mine = stage.parentNode.querySelector('[data-my-bookings]'); if (mine) loadMine(mine);
  }
  async function loadMine(mine) {
    const r = await Api.get('/api/bookings', { retries: 1 }); if (!r.ok) return;
    const list = r.data.bookings || []; if (!list.length) { mine.replaceChildren(); return; }
    mine.replaceChildren(mk('h3', tx('mine')), ...list.map(b => {
      const row = mk('div', null, 'note', { 'data-my-booking': b.bookingNo }), msg = mk('p', '', 'muted', { role: 'status' });
      row.append(mk('strong', b.bookingNo + ' · ' + ((T.st[b.status] || [b.status])[LI()])), mk('p', String(b.departureAt || '').slice(0, 16).replace('T', ' ') + ' · ' + nf(b.totalToman) + ' T' + (b.simulated ? ' · ' + tx('simShort') : ''), 'muted'));
      if (b.ticketNo) row.append(mk('p', tx('ticket') + ': ' + b.ticketNo), ticketButtons(b.bookingNo));
      if (['ticketed', 'reserved'].includes(b.status)) {
        const cb = mk('button', tx('cancel'), 'ghost2', { type: 'button', 'data-cancel': b.bookingNo }); let key = null;
        cb.onclick = async () => {
          if (!confirm(tx('confirmCancel'))) return; cb.disabled = true; key = key || newKey();
          const x = await Api.post('/api/bookings/' + b.bookingNo + '/cancel', { passengerIds: b.passengers.filter(p => !p.cancelled).map(p => p.id) }, { idempotencyKey: key, timeout: 60000 }); cb.disabled = false;
          if (x.status === 0 || x.status >= 500) { msg.textContent = tx('retry'); return; }
          if (!x.ok) { key = null; msg.textContent = errText(x.error); return; }
          const v = x.data.booking || x.data, rf = v.refund || x.data.refund; cb.hidden = true;
          msg.textContent = rf ? tx('refunded') + ': ' + nf(rf.refundToman) + ' T · ' + tx('penalty') + ': ' + nf(rf.airlineFeeToman) + ' T' : (T.st[v.status] || [v.status])[LI()];
          const top = mine.parentNode.querySelector('[data-booking-result="' + b.bookingNo + '"]'); if (top) top.hidden = true;
          setTimeout(() => loadMine(mine), 1500);
        };
        row.append(cb);
      }
      row.append(msg); return row;
    }));
  }
  window.MiriFlights = { mount };
})();
