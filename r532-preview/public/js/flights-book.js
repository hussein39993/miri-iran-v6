'use strict';
// R6.8 customer flight booking (Snapp Trip provider path; on staging its transport is a labelled SIMULATOR, nothing is real).
// search -> pick -> quote -> passengers -> pay from the SANDBOX wallet -> ticket -> my bookings -> cancel (refund to the wallet).
// R7.2: passenger counter (adults / children / infants with the airline rules), "modify search" on the results, price details computed
// by the server, add / remove a passenger after choosing (same flight priced again, new price must be confirmed, nothing is booked or
// charged by "add"), passport scan per passenger (on the device only), searchable country lists, saved travellers (with consent),
// who is told about flight changes, and the ticket actions (preview, download, print, share, e-mail; per passenger or all).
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
    dcountry: ['بلد إصدار الجواز', 'کشور صادرکننده گذرنامه', 'Passport issuing country'], phone: ['رقم الهاتف للتواصل', 'شماره تماس', 'Contact phone'],
    accept: ['قرأت شروط الإلغاء والاسترداد وأوافق عليها.', 'شرایط لغو و استرداد را خواندم و می‌پذیرم.', 'I have read and accept the cancellation and refund terms.'],
    pay: ['ادفع من المحفظة واحجز', 'پرداخت از کیف پول و رزرو', 'Pay from wallet and book'], working: ['جارٍ الحجز…', 'در حال رزرو…', 'Booking…'], retry: ['لم يصل الرد. اضغط مرة أخرى؛ لن يتكرر الخصم.', 'پاسخی نرسید. دوباره بزنید؛ دوبار کسر نمی‌شود.', 'No answer. Press again; you will not be charged twice.'],
    mine: ['حجوزاتي', 'رزروهای من', 'My bookings'], ticket: ['رقم التذكرة', 'شماره بلیت', 'Ticket'], cancel: ['إلغاء الحجز', 'لغو رزرو', 'Cancel booking'], confirmCancel: ['تأكيد إلغاء الحجز؟ تُخصم غرامة شركة الطيران.', 'لغو رزرو تأیید شود؟ جریمه ایرلاین کسر می‌شود.', 'Cancel this booking? The airline penalty applies.'],
    refunded: ['أُعيد إلى محفظتك', 'به کیف پول برگشت', 'Refunded to your wallet'], penalty: ['غرامة الإلغاء', 'جریمه لغو', 'Cancellation penalty'], newSearch: ['بحث جديد', 'جستجوی جدید', 'New search'],
    // R7.2
    paxN: ['المسافرون', 'مسافران', 'Passengers'], adultS: ['بالغ (12+)', 'بزرگسال (۱۲+)', 'Adult (12+)'], childS: ['طفل (2-11)', 'کودک (۲-۱۱)', 'Child (2-11)'], infantS: ['رضيع (أقل من 2)', 'نوزاد (زیر ۲)', 'Infant (under 2)'],
    paxRule: ['حتى 9 مسافرين، ورضيع واحد لكل بالغ (يجلس في حضنه).', 'حداکثر ۹ مسافر و یک نوزاد برای هر بزرگسال.', 'Up to 9 travellers; one infant per adult (on the lap).'], done2: ['تم', 'تأیید', 'Done'],
    modify: ['تعديل البحث', 'ویرایش جستجو', 'Modify search'], update: ['تحديث البحث', 'بروزرسانی جستجو', 'Update search'],
    priceH: ['تفاصيل السعر', 'جزئیات قیمت', 'Price details'], each: ['للفرد', 'هر نفر', 'each'], taxes: ['منها ضرائب ورسوم المطار', 'شامل مالیات و عوارض', 'of which taxes and airport fees'], miri: ['عمولة ميري إيران', 'کارمزد میری ایران', 'Miri Iran fee'],
    iqd: ['ما يعادل بالدينار العراقي', 'معادل دینار عراق', 'Equivalent in Iraqi dinar'], rate: ['سعر الصرف المستخدم', 'نرخ تبدیل', 'Exchange rate used'], noRate: ['سعر الصرف غير متاح حالياً؛ المبلغ بالتومان فقط.', 'نرخ تبدیل فعلاً در دسترس نیست؛ مبلغ فقط به تومان است.', 'No exchange rate is published right now; the amount is in toman only.'],
    due: ['المبلغ المطلوب', 'مبلغ قابل پرداخت', 'Amount due'], short: ['ينقص رصيدك', 'کسری موجودی', 'Your balance is short by'], serverCalc: ['الأسعار محسوبة في الخادم.', 'قیمت‌ها در سرور محاسبه شده است.', 'Prices are calculated by the server.'],
    addPax: ['إضافة مسافر', 'افزودن مسافر', 'Add passenger'], removePax: ['حذف هذا المسافر', 'حذف این مسافر', 'Remove this passenger'], repricing: ['جارٍ التحقق من المقاعد والسعر الجديد…', 'بررسی صندلی و قیمت جدید…', 'Checking seats and the new price…'],
    dupPax: ['هذا المسافر مُضاف مسبقاً في هذا الحجز (نفس رقم الجواز وبلد الإصدار). احذف التكرار أو صحّح الرقم.', 'این مسافر قبلاً در همین رزرو اضافه شده است (همان شماره گذرنامه و کشور صادرکننده). تکرار را حذف کنید یا شماره را اصلاح کنید.', 'This traveller is already in this booking (same passport number and issuing country). Remove the duplicate or correct the number.'],
    dupBlock: ['لا يمكن متابعة الحجز: يوجد مسافر مكرر.', 'ادامه رزرو ممکن نیست: یک مسافر تکراری است.', 'The booking cannot continue: a traveller is listed twice.'],
    newPrice: ['تغيّر السعر بعد تعديل المسافرين. راجع التفاصيل ثم أكّد السعر الجديد.', 'قیمت پس از تغییر مسافران عوض شد. بررسی و تأیید کنید.', 'The price changed after the passenger change. Review it and confirm the new price.'], confirmPrice: ['أؤكد السعر الجديد', 'قیمت جدید را تأیید می‌کنم', 'I confirm the new price'],
    samePrice: ['تم تحديث المسافرين. راجع السعر قبل الدفع.', 'مسافران به‌روز شد. قیمت را بررسی کنید.', 'Passengers updated. Check the price before paying.'],
    noSeats: ['لا توجد مقاعد كافية في هذه الرحلة للعدد الجديد. بيانات المسافرين محفوظة؛ اختر رحلة بديلة أو أعد العدد السابق.', 'برای تعداد جدید صندلی کافی نیست. اطلاعات مسافران حفظ شد؛ پرواز دیگری انتخاب کنید.', 'Not enough seats on this flight for the new number. Passenger data is kept; pick another flight or go back.'],
    alt: ['رحلات بديلة', 'پروازهای جایگزین', 'Alternative flights'], undo: ['أعد العدد السابق', 'بازگشت به تعداد قبلی', 'Go back to the previous number'], minOne: ['يجب أن يبقى بالغ واحد على الأقل.', 'حداقل یک بزرگسال لازم است.', 'At least one adult must stay.'], infRule: ['لكل رضيع يجب وجود بالغ.', 'برای هر نوزاد یک بزرگسال لازم است.', 'Each infant needs an adult.'], max9: ['الحد الأقصى 9 مسافرين.', 'حداکثر ۹ مسافر.', 'At most 9 passengers.'],
    scan: ['مسح الجواز', 'اسکن گذرنامه', 'Scan passport'], scanned: ['عُبّئت من الجواز — راجعها', 'از گذرنامه پر شد — بررسی کنید', 'Filled from the passport — check it'], suggested: ['مقترح من الجنسية', 'پیشنهاد بر اساس ملیت', 'Suggested from the nationality'],
    savedSel: ['اختر من مسافريّ المحفوظين', 'انتخاب از مسافران ذخیره‌شده', 'Choose a saved traveller'], saveMe: ['احفظ بيانات هذا المسافر لحجوزاتي القادمة (بموافقتي، مشفّرة، بدون صورة الجواز)', 'اطلاعات این مسافر برای رزروهای بعدی ذخیره شود (با رضایت من، رمزگذاری‌شده، بدون تصویر)', 'Save this traveller for my next bookings (with my consent, encrypted, no passport image)'],
    savedOk: ['حُفظ المسافرون المختارون.', 'مسافران انتخاب‌شده ذخیره شدند.', 'The chosen travellers were saved.'], savedTitle: ['مسافريّ المحفوظون', 'مسافران ذخیره‌شده', 'My saved travellers'], del: ['حذف', 'حذف', 'Delete'], delQ: ['حذف هذا المسافر من القائمة؟ لا تتأثر الحجوزات السابقة.', 'این مسافر از فهرست حذف شود؟ رزروهای قبلی تغییر نمی‌کنند.', 'Delete this traveller from the list? Past bookings are not affected.'],
    expiredSaved: ['جواز هذا المسافر المحفوظ منتهٍ أو ينتهي قبل السفر. حدّثه.', 'گذرنامه این مسافر منقضی است یا پیش از سفر منقضی می‌شود.', 'This saved traveller\'s passport has expired or expires before travel. Update it.'], typeSaved: ['عمر المسافر المحفوظ لا يطابق فئة هذا المقعد.', 'سن مسافر ذخیره‌شده با این گروه نمی‌خواند.', 'The saved traveller\'s age does not match this passenger type.'],
    notifyH: ['إشعارات تغيير الرحلة', 'اطلاع‌رسانی تغییرات پرواز', 'Flight change notifications'], notifyMe: ['أبلغني أنا', 'اطلاع به خودم', 'Notify me'], notifyOther: ['أبلغ شخصاً آخر أيضاً', 'اطلاع به دیگری', 'Notify someone else too'],
    oName: ['اسم الشخص', 'نام شخص', 'Name'], oEmail: ['بريده الإلكتروني', 'ایمیل', 'E-mail'], oPhone: ['هاتفه', 'تلفن', 'Phone'], notifyNote: ['تصل رسائل التأكيد والإلغاء والتغيير والتأخير عند صدورها من شركة الطيران (في مرحلة الاختبار تُرسل لعناوين الاختبار المعتمدة فقط).', 'پیام‌های تأیید، لغو، تغییر و تأخیر هنگام اعلام ایرلاین فرستاده می‌شود (در مرحله آزمایشی فقط به نشانی‌های آزمایشی).', 'Confirmation, cancellation, change and delay messages are sent when the airline reports them (in the test stage only to the approved test addresses).'],
    tkLang: ['لغة التذكرة', 'زبان بلیت', 'Ticket language'], tkPrice: ['إظهار السعر', 'نمایش قیمت', 'Show the price'], tkPax: ['المسافر', 'مسافر', 'Passenger'], tkAll: ['كل المسافرين في ملف واحد', 'همه مسافران در یک فایل', 'All passengers in one file'],
    preview: ['معاينة', 'پیش‌نمایش', 'Preview'], download: ['تنزيل', 'دانلود', 'Download'], print: ['طباعة A4', 'چاپ A4', 'Print A4'], share: ['مشاركة (واتساب…)', 'اشتراک (واتساپ…)', 'Share (WhatsApp…)'], emailT: ['إرسال إلى بريدي', 'ارسال به ایمیل من', 'E-mail to me'],
    emailSent: ['أُرسلت التذكرة إلى بريدك.', 'بلیت به ایمیل شما فرستاده شد.', 'The ticket was e-mailed to you.'], shareNo: ['هذا الجهاز لا يدعم مشاركة الملفات؛ نزّل التذكرة ثم أرسلها.', 'این دستگاه اشتراک فایل را پشتیبانی نمی‌کند؛ بلیت را دانلود و ارسال کنید.', 'This device cannot share files; download the ticket and send it.'], tkFail: ['تعذّر تجهيز التذكرة.', 'بلیت آماده نشد.', 'The ticket could not be prepared.'],
    st: { ticketed: ['صدرت التذكرة', 'بلیت صادر شد', 'Ticket issued'], cancelled: ['ملغى', 'لغو شد', 'Cancelled'], failed: ['فشل (أُعيد المبلغ)', 'ناموفق (مبلغ برگشت)', 'Failed (refunded)'], ticket_unknown: ['قيد التأكيد (المبلغ محجوز)', 'در انتظار تأیید (مبلغ مسدود)', 'Being confirmed (amount held)'], provider_unknown: ['قيد التأكيد (المبلغ محجوز)', 'در انتظار تأیید (مبلغ مسدود)', 'Being confirmed (amount held)'], reserved: ['محجوز', 'رزرو شد', 'Reserved'], partially_cancelled: ['ملغى جزئياً', 'لغو جزئی', 'Partly cancelled'], expired: ['انتهت المهلة', 'منقضی', 'Expired'], awaiting_operator: ['لدى الموظف', 'نزد اپراتور', 'With an operator'], cancel_unknown: ['الإلغاء قيد التأكيد', 'لغو در انتظار تأیید', 'Cancellation being confirmed'] },
    err: { PRICE_INCREASED: ['ارتفع السعر. راجع السعر الجديد.', 'قیمت افزایش یافت.', 'The price went up.'], INSUFFICIENT_FUNDS: ['الرصيد غير كافٍ.', 'موجودی کافی نیست.', 'Insufficient balance.'], OFFER_NOT_FOUND: ['انتهت صلاحية العرض. ابحث مجدداً.', 'پیشنهاد منقضی شد. دوباره جستجو کنید.', 'The offer expired. Search again.'], VALIDATION_ERROR: ['تحقق من البيانات المظللة.', 'اطلاعات مشخص‌شده را بررسی کنید.', 'Check the highlighted fields.'], CANCEL_REFUSED: ['رفض المزوّد الإلغاء. لم يتغير شيء.', 'لغو توسط تأمین‌کننده رد شد. چیزی تغییر نکرد.', 'The provider refused the cancellation. Nothing changed.'], PROVIDER_SEARCH_FAILED: ['تعذّر البحث. حاول مجدداً.', 'جستجو ناموفق بود.', 'Search failed. Try again.'], PASSENGER_COUNT_MISMATCH: ['عدد المسافرين لا يطابق السعر. حدّث المسافرين.', 'تعداد مسافران با قیمت نمی‌خواند.', 'The passenger count does not match the price.'] }
  };
  const lang = () => { const l = (window.UI && UI.S && UI.S.lang) || document.documentElement.lang || 'ar'; return ['ar', 'fa', 'en'].includes(l) ? l : 'ar'; };
  const LI = () => ({ ar: 0, fa: 1, en: 2 })[lang()], tx = k => (T[k] || [k])[LI()], nf = n => new Intl.NumberFormat(lang()).format(n);
  const mk = (tag, text, cls, attrs) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  let uid = 0; const field = (label, ctrl, target) => { const id = 'fb-' + (++uid), inp = target || ctrl; inp.id = id; const d = mk('div', null, 'field'), l = mk('label', label); l.htmlFor = id; const e = mk('small', '', 'err', { role: 'alert' }); d.append(l, ctrl, e); d._err = e; return d; };
  const select = (opts, val) => { const s = mk('select'); for (const [v, t] of opts) { const o = mk('option', t); o.value = v; if (v === val) o.selected = true; s.append(o); } return s; };
  const input = (type, attrs) => mk('input', null, null, Object.assign({ type }, attrs || {}));
  const btn = (text, cls, attrs) => mk('button', text, cls || 'ghost2', Object.assign({ type: 'button' }, attrs || {}));
  const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const city = c => (CITY[c] || [c, c, c])[LI()] + ' (' + c + ')';
  const errText = e => { const m = T.err[e && e.code]; return m ? m[LI()] : (e && e.message) || (e && e.code) || '?'; };
  const time = iso => String(iso || '').slice(11, 16), newKey = () => 'flt-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
  const TYPE_KEY = { ADULT: 'adultS', CHILD: 'childS', INFANT: 'infantS' };
  const typesOf = m => [].concat(Array(m.adult).fill('ADULT'), Array(m.child).fill('CHILD'), Array(m.infant).fill('INFANT'));
  const intlOf = o => !(AIR.slice(0, 9).includes(o.from) && AIR.slice(0, 9).includes(o.to));

  let lastAvail = null;
  async function available() { const r = await Api.get('/api/bookings', { retries: 0 }); lastAvail = r; return r.ok || r.status === 401; }
  async function mount(root) {
    const head0 = root.querySelector('.svc-head');   // the page may change while we wait: never insert into another page
    if (!(await available())) { if (head0 && root.contains(head0) && window.MiriTestPhase) MiriTestPhase.notice(root, lastAvail); return; }   // R7.1 clear message, no fake demo
    if (head0 && !root.contains(head0)) return;
    const box = mk('section', null, 'card', { 'data-flight-booking': '' }); box.append(mk('h2', tx('title')), mk('p', tx('sim'), 'banner', { 'data-simulation-notice': '' }));
    const head = root.querySelector('.svc-head'); const demo = head ? Array.from(root.children).filter(x => x !== head) : [];
    if (head) head.after(box); else root.prepend(box);
    for (const d of demo) d.hidden = true;
    if (!Api.token.get()) { const a = mk('a', tx('login'), 'ghost2 linkbtn'); a.href = '#/profile'; box.append(a); return; }
    const stage = mk('div'), mine = mk('div', null, null, { 'data-my-bookings': '' }), saved = mk('div', null, null, { 'data-saved-passengers': '' }); box.append(stage, mine, saved);
    searchForm(stage); loadMine(mine); loadSaved(saved);
  }
  // ---------- R7.2 passenger counter: adults 1-9, children 0-8, infants <= adults, total <= 9 ----------
  function paxCounter(m, onChange) {
    const wrap = mk('div', null, 'pax-counter', { 'data-pax-counter': '' }), summary = btn('', 'ghost2 pax-summary', { 'aria-expanded': 'false', 'data-pax-summary': '' }), panel = mk('div', null, 'pax-panel', { role: 'group' });
    panel.hidden = true; const rules = { adult: [1, 9], child: [0, 8], infant: [0, 9] };
    const okMix = x => x.adult >= 1 && x.adult + x.child + x.infant <= 9 && x.infant <= x.adult;
    function draw() {
      const n = m.adult + m.child + m.infant; summary.textContent = nf(n) + ' ' + tx('paxN') + ' · ' + nf(m.adult) + ' ' + tx('adult') + (m.child ? ' · ' + nf(m.child) + ' ' + tx('childS') : '') + (m.infant ? ' · ' + nf(m.infant) + ' ' + tx('infantS') : '');
      panel.replaceChildren();
      for (const k of ['adult', 'child', 'infant']) {
        const row = mk('div', null, 'row pax-row'), lab = mk('span', tx(k + 'S')), out = mk('output', nf(m[k]), null, { 'data-pax-count': k, 'aria-live': 'polite' });
        const minus = btn('−', 'ghost2 small', { 'aria-label': tx(k + 'S') + ' −', 'data-pax-minus': k }), plus = btn('+', 'ghost2 small', { 'aria-label': tx(k + 'S') + ' +', 'data-pax-plus': k });
        const tryv = v => { const x = { ...m, [k]: v }; return v >= rules[k][0] && v <= rules[k][1] && okMix(x) ? x : null; };
        minus.disabled = !tryv(m[k] - 1); plus.disabled = !tryv(m[k] + 1);
        minus.onclick = () => { const x = tryv(m[k] - 1); if (x) { Object.assign(m, x); draw(); onChange && onChange(m); } };
        plus.onclick = () => { const x = tryv(m[k] + 1); if (x) { Object.assign(m, x); draw(); onChange && onChange(m); } };
        row.append(lab, minus, out, plus); panel.append(row);
      }
      const ok = btn(tx('done2'), 'ghost2 small'); ok.onclick = () => toggle(false); panel.append(mk('p', tx('paxRule'), 'muted small'), ok);
    }
    const toggle = v => { panel.hidden = !v; summary.setAttribute('aria-expanded', String(v)); };
    summary.onclick = () => toggle(panel.hidden); wrap.append(summary, panel); draw(); return wrap;
  }
  // ---------- 1) search (also the "modify search" panel: same form, filled with the previous criteria) ----------
  function searchForm(stage, prev, opts = {}) {
    const p = prev || {}, l0 = (p.legs && p.legs[0]) || {}, l1 = (p.legs && p.legs[1]) || {};
    const trip = select([['ONE_WAY', tx('oneway')], ['RETURN', tx('ret')]], p.tripType || 'ONE_WAY'), from = select(AIR.map(c => [c, city(c)]), l0.origin || 'THR'), to = select(AIR.map(c => [c, city(c)]), l0.destination || 'MHD');
    const d1 = input('date', { value: l0.date || day(14), min: day(0) }), d2 = input('date', { value: l1.date || day(21), min: day(1) }), cab = select([['ECONOMY', tx('eco')], ['BUSINESS', tx('bus')]], p.cabin || 'ECONOMY');
    const mix = { adult: p.adult || 1, child: p.child || 0, infant: p.infant || 0 }, counter = paxCounter(mix);
    const backF = field(tx('back'), d2), out = mk('p', '', 'err', { role: 'alert' }), go = btn(opts.compact ? tx('update') : tx('search'), 'cta', { 'data-flight-search': '' });
    const sync = () => { backF.hidden = trip.value !== 'RETURN'; }; trip.onchange = sync; sync();
    const pf = mk('div', null, 'field'); pf.append(mk('span', tx('paxN'), 'label'), counter);
    const g = mk('div', null, 'fields'); g.append(field(tx('oneway') + ' / ' + tx('ret'), trip), field(tx('from'), from), field(tx('to'), to), field(tx('date'), d1), backF, field(tx('cabin'), cab), pf);
    const wrap = mk('div', null, opts.compact ? 'note' : null, opts.compact ? { 'data-modify-search': '' } : {}); wrap.append(g, go, out);
    if (!opts.compact) stage.replaceChildren(wrap);
    go.onclick = async () => {
      out.textContent = ''; go.disabled = true;
      const legs = [{ origin: from.value, destination: to.value, date: d1.value }]; if (trip.value === 'RETURN') legs.push({ origin: to.value, destination: from.value, date: d2.value });
      const q = { adult: mix.adult, child: mix.child, infant: mix.infant, tripType: trip.value, cabin: cab.value, legs };
      const r = await Api.post('/api/bookings/search', q, { timeout: 40000 }); go.disabled = false;
      if (!r.ok) { out.textContent = errText(r.error); return; }
      results(stage, r.data.offers, q);
    };
    return wrap;
  }
  // ---------- 2) results ----------
  function results(stage, offers, q, keep) {
    const back = btn(tx('newSearch'), 'ghost2'); back.onclick = () => searchForm(stage);
    const modBtn = btn(tx('modify'), 'ghost2', { 'data-modify': '', 'aria-expanded': 'false' }), modBox = mk('div'); modBox.hidden = true;
    modBtn.onclick = () => { const open = modBox.hidden; modBox.hidden = !open; modBtn.setAttribute('aria-expanded', String(open)); if (open && !modBox.firstChild) modBox.append(searchForm(stage, q, { compact: true })); };
    const sumLine = mk('p', city(q.legs[0].origin) + ' → ' + city(q.legs[0].destination) + ' · ' + q.legs.map(l => l.date).join(' / ') + ' · ' + nf(q.adult + q.child + q.infant) + ' ' + tx('paxN'), 'muted', { 'data-search-summary': '' });
    const list = mk('div', null, null, { 'data-flight-results': '' });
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
    const top = mk('div', null, 'row'); top.append(back, modBtn); stage.replaceChildren(top, sumLine, modBox, fl, count, list); draw();
    function render(xs) {
      if (!xs.length) list.append(mk('p', tx('none'), 'muted'));
      for (const o of xs) list.append(offerCard(o, () => quote(stage, o, { ...q, adult: o.mix ? o.mix.adult : q.adult, child: o.mix ? o.mix.child : q.child, infant: o.mix ? o.mix.infant : q.infant }, keep)));
    }
  }
  function offerCard(o, onPick) {
    const c = mk('div', null, 'note', { 'data-offer': o.offerId });
    c.append(mk('strong', city(o.from) + ' → ' + city(o.to)), mk('p', time(o.departureAt) + ' – ' + time(o.arrivalAt) + ' · ' + o.carriers.join(' / ') + ' ' + (o.flightNumbers || []).join(' / ') + ' · ' + (o.stops ? o.stops + ' ' + tx('stops') : tx('stops0')) + (o.baggage ? ' · ' + o.baggage : ''), 'muted'),
      mk('p', nf(o.totalFareToman) + ' T · ' + nf(o.passengerCount) + ' ' + tx('pax'), null));
    if (o.simulated) c.append(mk('span', tx('simShort'), 'badge'));
    const b = btn(tx('pick'), 'cta small', { 'data-pick': o.offerId }); b.onclick = onPick; c.append(b); return c;
  }
  // ---------- price details: every figure comes from the server's quote ----------
  function priceDetails(p, bal) {
    const d = p.breakdown, sum = mk('div', null, 'note', { 'data-quote': '' });
    sum.append(mk('h3', tx('priceH')));
    if (d) {
      const tb = mk('table', null, 'price-table', { 'data-price-breakdown': '' }), tbody = mk('tbody');
      for (const x of d.byType) { const tr = mk('tr', null, null, { 'data-price-type': x.type }); tr.append(mk('td', tx(TYPE_KEY[x.type]) + ' × ' + nf(x.count)), mk('td', nf(x.unitToman) + ' T ' + tx('each')), mk('td', nf(x.totalToman) + ' T')); tbody.append(tr); }
      const row = (a, b, attr, cls) => { const tr = mk('tr', null, cls || null, attr ? { [attr]: '' } : {}); tr.append(mk('td', a), mk('td', ''), mk('td', b)); tbody.append(tr); };
      if (d.taxesToman != null) row(tx('taxes'), nf(d.taxesToman) + ' T', 'data-price-taxes', 'muted');
      row(tx('fare'), nf(d.fareToman) + ' T'); row(tx('miri'), nf(d.miriCommissionToman) + ' T', 'data-price-fee'); row(tx('total'), nf(d.totalToman) + ' T', 'data-price-total', 'strong');
      tb.append(tbody); sum.append(tb);
      if (d.fx && d.fx.status === 'ok') sum.append(mk('p', tx('iqd') + ': ' + nf(d.fx.totalIqd) + ' IQD · ' + tx('rate') + ': 1,000 T = ' + nf(d.fx.iqdPerThousandToman) + ' IQD', 'muted', { 'data-price-iqd': '' }));
      else sum.append(mk('p', tx('noRate'), 'muted', { 'data-price-iqd': 'none' }));
      sum.append(mk('p', tx('balance') + ': ' + nf(bal) + ' T', p.sufficientFunds ? 'muted' : 'err'), mk('strong', tx('due') + ': ' + nf(d.dueToman) + ' T'));
      if (d.shortfallToman > 0) sum.append(mk('p', tx('short') + ': ' + nf(d.shortfallToman) + ' T', 'err', { 'data-price-short': '' }));
      sum.append(mk('p', tx('serverCalc'), 'muted small'));
    } else sum.append(mk('p', tx('fare') + ': ' + nf(p.fareToman) + ' T'), mk('p', tx('fee') + ': ' + nf(p.platformFeeToman) + ' T'), mk('strong', tx('total') + ': ' + nf(p.totalToman) + ' T'), mk('p', tx('balance') + ': ' + nf(bal) + ' T', p.sufficientFunds ? 'muted' : 'err'));
    return sum;
  }
  // R7.0 e-ticket PDF download (the API needs the Bearer token, so the file is fetched and handled through a blob)
  async function ticketBlob(no, l, withPrice, pax) {
    const r = await fetch('/api/bookings/' + no + '/ticket?lang=' + l + '&price=' + (withPrice ? '1' : '0') + (pax != null && pax !== '' ? '&pax=' + encodeURIComponent(pax) : ''), { headers: { Authorization: 'Bearer ' + Api.token.get() } });
    if (!r.ok) return null; return r.blob();
  }
  const fileName = (no, l, wp, pax) => 'miri-ticket-' + no + '-' + l + (wp ? '' : '-noprice') + (pax != null && pax !== '' ? '-p' + (Number(pax) + 1) : '') + '.pdf';
  async function downloadTicket(no, l, withPrice, pax) {
    const b = await ticketBlob(no, l, withPrice, pax); if (!b) return false; const url = URL.createObjectURL(b), a = document.createElement('a');
    a.href = url; a.download = fileName(no, l, withPrice, pax); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); return true;
  }
  function ticketButtons(no, b) {
    const d = mk('div', null, 'ticket-box', { 'data-ticket-pdf': no }); d.append(mk('small', tx('pdf') + ':', 'muted'));
    const quick = mk('div', null, 'row');
    for (const [l, name] of [['ar', 'العربية'], ['fa', 'فارسی'], ['en', 'English']]) for (const wp of [true, false]) {
      const x = btn(name + ' · ' + (wp ? tx('withPrice') : tx('noPriceT')), 'ghost2 small', { 'data-pdf': l + (wp ? '-p' : '-n') }); x.onclick = () => downloadTicket(no, l, wp); quick.append(x);
    }
    // R7.2 one ticket per passenger or all in one file; preview, print A4, share (Web Share with the PDF where the device allows), e-mail
    const ls = select([['ar', 'العربية'], ['fa', 'فارسی'], ['en', 'English']], lang()), ps = select([['1', tx('withPrice')], ['0', tx('noPriceT')]], '1');
    const pax = select([['', tx('tkAll')]].concat(((b && b.passengers) || []).map((p, i) => [String(i), nf(i + 1) + ' · ' + p.firstName + ' ' + p.lastName])), ''); pax.setAttribute('translate', 'no');
    ls.setAttribute('data-tk-lang', ''); ps.setAttribute('data-tk-price', ''); pax.setAttribute('data-tk-pax', '');
    const msg = mk('p', '', 'muted', { role: 'status' }), get = async () => { msg.textContent = ''; const x = await ticketBlob(no, ls.value, ps.value === '1', pax.value); if (!x) msg.textContent = tx('tkFail'); return x; };
    const pv = btn(tx('preview'), 'ghost2 small', { 'data-tk-preview': '' }), dl = btn(tx('download'), 'ghost2 small', { 'data-tk-download': '' }), pr = btn(tx('print'), 'ghost2 small', { 'data-tk-print': '' }), sh = btn(tx('share'), 'ghost2 small', { 'data-tk-share': '' }), em = btn(tx('emailT'), 'ghost2 small', { 'data-tk-email': '' });
    const frame = mk('iframe', null, 'ticket-preview', { title: tx('preview'), 'data-tk-frame': '' }); frame.hidden = true;
    pv.onclick = async () => { const x = await get(); if (!x) return; if (frame._u) URL.revokeObjectURL(frame._u); frame._u = URL.createObjectURL(x); frame.src = frame._u; frame.hidden = false; };
    dl.onclick = () => downloadTicket(no, ls.value, ps.value === '1', pax.value).then(ok => { if (!ok) msg.textContent = tx('tkFail'); });
    pr.onclick = async () => { const x = await get(); if (!x) return; const u = URL.createObjectURL(x), f = mk('iframe', null, 'print-frame', { 'aria-hidden': 'true' }); f.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0'; f.src = u; document.body.append(f);
      f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (_) { window.open(u, '_blank', 'noopener'); } setTimeout(() => { f.remove(); URL.revokeObjectURL(u); }, 60000); }; };
    sh.onclick = async () => { const x = await get(); if (!x) return; const f = new File([x], fileName(no, ls.value, ps.value === '1', pax.value), { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: 'Miri Iran ' + no }); } catch (_) { /* the person closed the share sheet */ } } else msg.textContent = tx('shareNo'); };
    em.onclick = async () => { em.disabled = true; const r = await Api.post('/api/bookings/' + no + '/ticket/email', { lang: ls.value, price: ps.value === '1', pax: pax.value === '' ? null : Number(pax.value) }); em.disabled = false; msg.textContent = r.ok ? tx('emailSent') : errText(r.error); };
    const opts = mk('div', null, 'fields'); opts.append(field(tx('tkLang'), ls), field(tx('tkPrice'), ps), field(tx('tkPax'), pax));
    const acts = mk('div', null, 'row'); acts.append(pv, dl, pr, sh, em);
    d.append(quick, opts, acts, msg, frame); return d;
  }
  // ---------- 3) quote + passengers + pay ----------
  let savedCache = null;
  async function savedList() { if (savedCache) return savedCache; const r = await Api.get('/api/bookings/saved-passengers', { retries: 1 }); savedCache = r.ok ? r.data.passengers : []; return savedCache; }
  async function quote(stage, o, q, keep) {
    stage.replaceChildren(mk('p', '…', 'muted'));
    if (window.MiriCountries) MiriCountries.load().catch(() => {});
    const [r, w, sv] = await Promise.all([Api.post('/api/bookings/quote', { offerId: o.offerId, passengerCount: o.passengerCount }), Api.get('/api/wallet/me', { retries: 1 }), savedList()]);
    if (!r.ok) { stage.replaceChildren(mk('p', errText(r.error), 'err')); const b = btn(tx('newSearch')); b.onclick = () => searchForm(stage); stage.append(b); return; }
    const st = { o, q, p: r.data, needConfirm: false, forms: keep || [] };
    const bal = () => { const x = w.ok && w.data && w.data.wallet ? Number(w.data.wallet.availableToman ?? w.data.wallet.available ?? 0) : st.p.availableToman; return x; };
    const trip = () => ({ departureDate: String(st.o.departureAt || '').slice(0, 10), lastDate: String(st.o.lastDepartureAt || st.o.departureAt || '').slice(0, 10), international: intlOf(st.o) });
    // forms are kept by passenger: changing the mix never wipes what was typed; a removed passenger's form is dropped
    const types = typesOf({ adult: st.q.adult, child: st.q.child, infant: st.q.infant }), pool = { ADULT: [], CHILD: [], INFANT: [] };
    for (const f of st.forms) pool[f.type].push(f);
    st.forms = types.map(t => pool[t].shift() || paxForm(t, trip, sv));
    const out = mk('p', '', 'err', { role: 'alert' }), info = mk('p', '', 'note', { role: 'status', 'aria-live': 'polite', 'data-reprice-status': '' }); info.hidden = true;
    const priceBox = mk('div'), formsBox = mk('div'), altBox = mk('div', null, null, { 'data-alternatives': '' });
    const acc = input('checkbox', { 'data-accept': '' }), accL = mk('label', null, 'row'); accL.append(acc, mk('span', ' ' + tx('accept')));
    const conf = input('checkbox', { 'data-confirm-price': '' }), confL = mk('label', null, 'row warn'); confL.append(conf, mk('span', ' ' + tx('confirmPrice'))); confL.hidden = true;
    const pay = btn(tx('pay'), 'cta', { 'data-pay': '' }); let key = null;
    const notify = notifyBox();
    // add-passenger control: choose a type, then the SAME flight is priced again on the server
    const addSel = select([['ADULT', tx('adultS')], ['CHILD', tx('childS')], ['INFANT', tx('infantS')]], 'ADULT'), addB = btn('+ ' + tx('addPax'), 'ghost2', { 'data-add-pax': '' });
    addSel.setAttribute('data-add-type', ''); const addRow = mk('div', null, 'row add-pax'); addRow.append(addSel, addB);
    function drawPrice() { priceBox.replaceChildren(priceDetails(st.p, bal())); pay.disabled = !st.p.sufficientFunds; out.textContent = st.p.sufficientFunds ? '' : tx('noFunds'); }
    function drawForms() {
      formsBox.replaceChildren();
      st.forms.forEach((f, i) => { f.setIndex(i, st.forms.length); formsBox.append(f.el); f.onRemove = () => change(st.forms.filter(x => x !== f)); });
    }
    function mixOf(fs) { const m = { adult: 0, child: 0, infant: 0 }; for (const f of fs) m[f.type.toLowerCase()]++; return m; }
    async function change(nextForms) {
      const m = mixOf(nextForms); out.textContent = '';
      if (m.adult < 1) { out.textContent = tx('minOne'); return; } if (m.infant > m.adult) { out.textContent = tx('infRule'); return; } if (m.adult + m.child + m.infant > 9) { out.textContent = tx('max9'); return; }
      info.hidden = false; info.textContent = tx('repricing'); addB.disabled = pay.disabled = true; altBox.replaceChildren();
      const x = await Api.post('/api/bookings/reprice', { offerId: st.o.offerId, ...m }, { timeout: 60000 }); addB.disabled = false;
      if (!x.ok) { info.hidden = true; out.textContent = errText(x.error); pay.disabled = !st.p.sufficientFunds; return; }
      if (!x.data.available) {   // seats ran out: keep everything as it was, offer alternatives that keep the passenger data
        info.textContent = tx('noSeats'); pay.disabled = !st.p.sufficientFunds;
        const undo = btn(tx('undo'), 'ghost2', { 'data-reprice-undo': '' }); undo.onclick = () => { info.hidden = true; altBox.replaceChildren(); };
        altBox.append(mk('h4', tx('alt')), ...x.data.alternatives.map(a => offerCard(a, () => quote(stage, a, { ...st.q, ...m }, nextForms))), undo); return;
      }
      const old = st.p.totalToman; st.o = x.data.offer; st.p = x.data.quote; st.q = { ...st.q, ...m }; st.forms = nextForms; key = null;   // the old price is void: a new offer id
      st.needConfirm = st.p.totalToman !== old; conf.checked = false; confL.hidden = !st.needConfirm; info.textContent = st.needConfirm ? tx('newPrice') : tx('samePrice');
      drawPrice(); drawForms(); dupCheck();
    }
    // R7.3: one passport (number + issuing country) once per booking; the first entry stays, later copies are marked and block paying
    function dupCheck() {
      const seen = []; let any = false;
      for (const f of st.forms) { const k = f.docKey(); const dup = !!k.num && seen.some(s => s.num === k.num && (!s.issuer || !k.issuer || s.issuer === k.issuer)); f.markDup(dup); any = any || dup; if (k.num) seen.push(k); }
      dupMsg.hidden = !any;
      if (any && !pay.disabled) { pay.disabled = true; dupOff = true; } else if (!any && dupOff) { pay.disabled = false; dupOff = false; }   // only undo what this check did
      return any;
    }
    let dupOff = false;
    const dupMsg = mk('p', tx('dupBlock'), 'err', { role: 'alert', 'data-dup-block': '', hidden: '' });
    let dupT = 0; const dupSoon = () => { clearTimeout(dupT); dupT = setTimeout(dupCheck, 120); };
    formsBox.addEventListener('mi-pax-changed', dupSoon); formsBox.addEventListener('input', dupSoon); formsBox.addEventListener('change', dupSoon);
    addB.onclick = () => change(st.forms.concat([paxForm(addSel.value, trip, sv)]));
    pay.onclick = async () => {
      out.textContent = ''; for (const f of st.forms) f.clear(); if (dupCheck()) { out.textContent = tx('dupBlock'); const d = formsBox.querySelector('[data-pax-duplicate] input'); if (d) d.focus(); return; }
      if (!acc.checked) { out.textContent = tx('accept'); return; }
      if (st.needConfirm && !conf.checked) { out.textContent = tx('newPrice'); conf.focus(); return; }
      const nv = notify.value(); if (!nv) return;
      pay.disabled = true; pay.textContent = tx('working'); key = key || newKey();
      const body = { offerId: st.o.offerId, expectedFareToman: st.p.fareToman, refundPolicy: st.p.refundPolicy, acceptedRefundPolicy: true, passengers: st.forms.map(f => f.value()), notify: nv };
      if (st.needConfirm) body.confirmedFareToman = st.p.fareToman;
      const x = await Api.post('/api/bookings', body, { idempotencyKey: key, timeout: 60000 }); pay.disabled = false; pay.textContent = tx('pay');
      if (x.status === 0 || x.status >= 500) { out.textContent = tx('retry'); return; }
      if (!x.ok) { key = null; out.textContent = errText(x.error); if (x.error.fields) for (const [k, v] of Object.entries(x.error.fields)) { const m = /^passengers\[(\d+)\]\.(.+)$/.exec(k); if (m && st.forms[+m[1]]) st.forms[+m[1]].mark(m[2], v); else if (/^notify/.test(k)) notify.mark(v); } return; }
      // saved travellers: only those the customer ticked (explicit consent), after the booking succeeded
      const toSave = st.forms.filter(f => f.wantsSave()); let savedMsg = '';
      for (const f of toSave) { const v = f.savedValue(), s = await (f.savedId ? Api.post('/api/bookings/saved-passengers/' + f.savedId, { passenger: v }) : Api.post('/api/bookings/saved-passengers', { consent: true, passenger: v })); if (s.ok) savedMsg = tx('savedOk'); }
      savedCache = null; done(stage, x.data.booking || x.data, savedMsg);
    };
    const leg = mk('p', city(st.o.from) + ' → ' + city(st.o.to) + ' · ' + String(st.o.departureAt || '').slice(0, 16).replace('T', ' '), 'muted');
    stage.replaceChildren(leg, priceBox, info, altBox, formsBox, addRow, notify.el, accL, confL, dupMsg, pay, out);
    drawPrice(); drawForms(); dupCheck();
  }
  // ---------- who hears about changes to the flight ----------
  function notifyBox() {
    const el = mk('fieldset', null, 'note', { 'data-notify': '' }), nm = 'nt-' + (++uid), me = input('radio', { name: nm, value: 'self', 'data-notify-self': '' }), ot = input('radio', { name: nm, value: 'other', 'data-notify-other': '' }); me.checked = true;
    const l1 = mk('label', null, 'row'), l2 = mk('label', null, 'row'); l1.append(me, mk('span', ' ' + tx('notifyMe'))); l2.append(ot, mk('span', ' ' + tx('notifyOther')));
    const name = input('text', { maxlength: '60', autocomplete: 'name' }), email = input('email', { maxlength: '120', autocomplete: 'email', dir: 'ltr' }), phone = input('tel', { maxlength: '16', inputmode: 'tel', dir: 'ltr', placeholder: '+964…' });
    const F = mk('div', null, 'fields'), fn = field(tx('oName'), name), fe = field(tx('oEmail'), email), fp = field(tx('oPhone'), phone); F.append(fn, fe, fp); F.hidden = true;
    me.onchange = ot.onchange = () => { F.hidden = !ot.checked; };
    el.append(mk('legend', tx('notifyH')), l1, l2, F, mk('p', tx('notifyNote'), 'muted small'));
    return { el, mark: v => { fe._err.textContent = String(v); }, value: () => { fn._err.textContent = fe._err.textContent = ''; if (!ot.checked) return { to: 'self' };
      if (!name.value.trim()) { fn._err.textContent = '!'; name.focus(); return null; } if (!email.value.trim() && !phone.value.trim()) { fe._err.textContent = '!'; email.focus(); return null; }
      const o = { to: 'other', name: name.value.trim() }; if (email.value.trim()) o.email = email.value.trim(); if (phone.value.trim()) o.phone = phone.value.trim(); return o; } };
  }
  // ---------- one passenger ----------
  function paxForm(type, trip, saved) {
    const NOFIX = { autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', autocapitalize: 'characters', dir: 'ltr', lang: 'en', translate: 'no', class: 'notranslate' };   // R7.2.1 names and numbers exactly as on the passport
    const first = input('text', { ...NOFIX, maxlength: '60' }), last = input('text', { ...NOFIX, maxlength: '60' }), birth = input('date', { max: day(0) });
    const gender = select([['MALE', tx('male')], ['FEMALE', tx('female')]], 'MALE'), nid = input('text', { inputmode: 'numeric', maxlength: '10', dir: 'ltr' });
    const doc = input('text', { ...NOFIX, maxlength: '20' }), exp = input('date', { min: day(1) }), phone = input('tel', { inputmode: 'tel', maxlength: '16', placeholder: '+964…', dir: 'ltr' });
    const hasCP = !!window.MiriCountries, natP = hasCP ? MiriCountries.picker({ name: 'nationality', onChange: (v, how) => { if (how !== 'suggest') suggestIssuer(); sync(); } }) : null;
    const dcP = hasCP ? MiriCountries.picker({ name: 'documentCountry', onChange: (v, how) => { dcHint.textContent = how === 'suggest' ? tx('suggested') : ''; } }) : null;
    const natFallback = input('text', { maxlength: '2', placeholder: 'IQ' }), dcFallback = input('text', { maxlength: '2', placeholder: 'IQ' }), dcHint = mk('small', '', 'muted', { 'data-dc-hint': '' });
    const natVal = () => (natP ? natP.value() : natFallback.value.trim().toUpperCase()), dcVal = () => (dcP ? dcP.value() : dcFallback.value.trim().toUpperCase());
    // the issuing country follows the nationality only while the person has not chosen it and no passport reading set it
    function suggestIssuer() { if (!dcP) return; if (!dcP.touched() && dcP.how() !== 'mrz' && dcP.how() !== 'saved' && natVal()) dcP.set(natVal(), 'suggest'); }
    const F = { firstName: field(tx('first'), first), lastName: field(tx('last'), last), birthDate: field(tx('birth'), birth), gender: field(tx('gender'), gender),
      nationality: natP ? field(tx('nat'), natP.el, natP.input) : field(tx('nat'), natFallback), nationalId: field(tx('nid'), nid), documentNumber: field(tx('doc'), doc), documentExpiry: field(tx('exp'), exp),
      documentCountry: dcP ? field(tx('dcountry'), dcP.el, dcP.input) : field(tx('dcountry'), dcFallback), phoneNumber: field(tx('phone'), phone) };
    F.documentCountry.append(dcHint);
    let index = 0, filledBy = mk('p', '', 'ok small', { 'data-scan-filled': '' }); filledBy.hidden = true;
    const sync = () => { const pp = trip().international || natVal() !== 'IR'; F.nationalId.hidden = natVal() !== 'IR'; F.documentCountry.hidden = !pp; F.phoneNumber.hidden = index !== 0;
      if (el.isConnected) el.dispatchEvent(new CustomEvent('mi-pax-changed', { bubbles: true })); };   // R7.3: the booking re-checks duplicates (typed, scanned or saved data)
    const el = mk('fieldset', null, 'note pax-card'), legend = mk('legend'), warn = mk('p', '', 'warn', { 'data-saved-warning': '' }); warn.hidden = true;
    const rm = btn('×', 'ghost2 small pax-remove', { 'data-remove-pax': '' }), scan = btn('📷 ' + tx('scan'), 'ghost2', { 'data-scan-open': '' });
    const sv = (saved || []).length ? select([['', '—']].concat(saved.map(s => [s.id, s.firstName + ' ' + s.lastName + ' · ' + s.birthDate])), '') : null; if (sv) sv.setAttribute('translate', 'no');
    const saveMe = input('checkbox', { 'data-save-pax': '' }), saveL = mk('label', null, 'row small'); saveL.append(saveMe, mk('span', ' ' + tx('saveMe')));
    const api = { type, el, savedId: null, onRemove: null };
    rm.onclick = () => api.onRemove && api.onRemove();
    // fill from a saved traveller: data is checked again against this trip (passport validity, passenger type)
    if (sv) { sv.setAttribute('data-saved-select', ''); sv.onchange = () => { const s = saved.find(x => x.id === sv.value); api.savedId = s ? s.id : null; warn.hidden = true; if (!s) return;
      first.value = s.firstName || ''; last.value = s.lastName || ''; birth.value = s.birthDate || ''; gender.value = s.gender || 'MALE'; doc.value = s.documentNumber || ''; exp.value = s.documentExpiry || ''; nid.value = s.nationalId || '';
      if (natP) natP.set(s.nationality, 'saved'); else natFallback.value = s.nationality || ''; if (dcP && s.documentCountry) dcP.set(s.documentCountry, 'saved'); else if (!dcP) dcFallback.value = s.documentCountry || '';
      const t = trip(), w = []; if (window.MiriMRZ) { for (const c of MiriMRZ.tripChecks({ documentExpiry: s.documentExpiry, birthDate: s.birthDate }, { ...t, expectedType: type })) w.push(c.code === 'TYPE_MISMATCH' ? tx('typeSaved') : tx('expiredSaved')); }
      else if (s.documentExpiry && s.documentExpiry <= t.departureDate) w.push(tx('expiredSaved'));
      if (w.length) { warn.textContent = Array.from(new Set(w)).join(' '); warn.hidden = false; } sync(); }; }
    scan.onclick = () => {
      if (!window.MiriPassportScanner) return;
      const cur = { firstName: first.value.trim(), lastName: last.value.trim(), documentNumber: doc.value.trim(), birthDate: birth.value, documentExpiry: exp.value, nationality: natVal(), documentCountry: dcP && dcP.touched() ? dcVal() : '', gender: first.value || last.value ? gender.value : '' };
      MiriPassportScanner.open({ index, type, current: cur, trip: { ...trip(), expectedType: type, minMonths: 6 }, onApply: (v, meta) => {
        if (v.firstName) first.value = v.firstName; if (v.lastName) last.value = v.lastName; if (v.birthDate) birth.value = v.birthDate; if (v.gender) gender.value = v.gender;
        if (v.documentNumber) doc.value = v.documentNumber; if (v.documentExpiry) exp.value = v.documentExpiry;
        if (v.nationality) { if (natP) natP.set(v.nationality, 'mrz'); else natFallback.value = v.nationality; } if (v.documentCountry) { if (dcP) dcP.set(v.documentCountry, 'mrz'); else dcFallback.value = v.documentCountry; }
        for (const k of Object.keys(F)) F[k].classList.toggle('review', (meta.reviewed || []).includes(k));
        filledBy.textContent = '✓ ' + tx('scanned'); filledBy.hidden = false; sync(); } });
    };
    const g = mk('div', null, 'fields'); g.append(...Object.values(F));
    const head = mk('div', null, 'row pax-head'); head.append(scan); if (sv) head.append(field(tx('savedSel'), sv));
    el.append(legend, rm, head, filledBy, warn, g, saveL);
    sync();
    return Object.assign(api, {
      setIndex(i, total) { index = i; el.setAttribute('data-passenger', String(i)); el.setAttribute('data-pax-type', type); legend.textContent = tx('pax') + ' ' + nf(i + 1) + ' · ' + tx(TYPE_KEY[type]); rm.hidden = total <= 1; rm.setAttribute('aria-label', tx('removePax') + ' ' + nf(i + 1)); sync(); },
      clear: () => Object.values(F).forEach(f => { f._err.textContent = ''; }),
      mark: (k, v) => { const f = F[k.replace(/^profile\./, '')]; if (f) f._err.textContent = v === 'duplicate' ? tx('dupPax') : String(v); },
      wantsSave: () => saveMe.checked,
      // R7.3 duplicate check key: passport number + issuing country (the nationality when no separate issuer is asked)
      docKey: () => ({ num: doc.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), issuer: !F.documentCountry.hidden ? (dcVal() || natVal() || '') : '' }),
      markDup: on => { F.documentNumber.classList.toggle('invalid', on); F.documentNumber._err.textContent = on ? tx('dupPax') : (F.documentNumber._err.textContent === tx('dupPax') ? '' : F.documentNumber._err.textContent); if (on) el.setAttribute('data-pax-duplicate', ''); else el.removeAttribute('data-pax-duplicate'); },
      savedValue: () => { const o = { firstName: first.value.trim(), lastName: last.value.trim(), birthDate: birth.value, gender: gender.value, nationality: natVal() }; if (dcVal()) o.documentCountry = dcVal(); if (doc.value.trim()) o.documentNumber = doc.value.trim().toUpperCase(); if (exp.value) o.documentExpiry = exp.value; if (natVal() === 'IR' && nid.value.trim()) o.nationalId = nid.value.trim(); return o; },
      value: () => { const pp = !F.documentCountry.hidden, prof = { gender: gender.value, nationality: natVal() };
        if (natVal() === 'IR') prof.nationalId = nid.value.trim(); if (pp) prof.documentCountry = dcVal() || natVal(); if (index === 0) prof.phoneNumber = phone.value.trim();
        return { firstName: first.value.trim(), lastName: last.value.trim(), birthDate: birth.value, documentNumber: doc.value.trim().toUpperCase(), documentExpiry: exp.value, profile: prof }; } });
  }
  // ---------- 4) result + my bookings + cancel ----------
  function done(stage, b, extra) {
    const c = mk('div', null, 'note', { 'data-booking-result': b.bookingNo }), back = btn(tx('newSearch')); back.onclick = () => searchForm(stage);
    c.append(mk('strong', b.bookingNo + ' · ' + ((T.st[b.status] || [b.status])[LI()])), mk('p', tx('total') + ': ' + nf(b.totalToman) + ' T'));
    if (b.ticketNo) c.append(mk('p', tx('ticket') + ': ' + b.ticketNo, null, { 'data-ticket': '' }));
    if (extra) c.append(mk('p', extra, 'ok', { 'data-saved-result': '' }));
    stage.replaceChildren(c, back); const box = stage.parentNode, mine = box.querySelector('[data-my-bookings]'); if (mine) loadMine(mine); const sv = box.querySelector('[data-saved-passengers]'); if (sv) loadSaved(sv);
  }
  async function loadMine(mine) {
    const r = await Api.get('/api/bookings', { retries: 1 }); if (!r.ok) return;
    const list = r.data.bookings || []; if (!list.length) { mine.replaceChildren(); return; }
    mine.replaceChildren(mk('h3', tx('mine')), ...list.map(b => {
      const row = mk('div', null, 'note', { 'data-my-booking': b.bookingNo }), msg = mk('p', '', 'muted', { role: 'status' });
      row.append(mk('strong', b.bookingNo + ' · ' + ((T.st[b.status] || [b.status])[LI()])), mk('p', String(b.departureAt || '').slice(0, 16).replace('T', ' ') + ' · ' + nf(b.totalToman) + ' T' + (b.simulated ? ' · ' + tx('simShort') : ''), 'muted'));
      if (b.ticketNo) row.append(mk('p', tx('ticket') + ': ' + b.ticketNo), ticketButtons(b.bookingNo, b));
      if (['ticketed', 'reserved'].includes(b.status)) {
        const cb = btn(tx('cancel'), 'ghost2', { 'data-cancel': b.bookingNo }); let key = null;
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
  // R7.2 saved travellers: list and delete (editing happens by choosing one in a booking and ticking "save" again)
  async function loadSaved(box) {
    savedCache = null; const xs = await savedList(); if (!xs.length) { box.replaceChildren(); return; }
    box.replaceChildren(mk('h3', tx('savedTitle')), ...xs.map(s => { const row = mk('div', null, 'note row', { 'data-saved-passenger': s.id }), del = btn(tx('del'), 'ghost2 small', { 'data-saved-delete': s.id });
      del.onclick = async () => { if (!confirm(tx('delQ'))) return; del.disabled = true; const r = await Api.post('/api/bookings/saved-passengers/' + s.id + '/delete', {}); if (r.ok) loadSaved(box); else del.disabled = false; };
      row.append(mk('span', s.firstName + ' ' + s.lastName + ' · ' + s.birthDate + (s.documentNumber ? ' · ******' + s.documentNumber.slice(-3) : ''), 'notranslate', { translate: 'no', dir: 'ltr' }), del); return row; }));
  }
  window.MiriFlights = { mount };
})();
