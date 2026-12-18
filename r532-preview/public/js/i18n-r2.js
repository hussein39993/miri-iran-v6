'use strict';
// Stage 3C M3 UI (Revision 2): translation REFINEMENTS and provider-name neutralisation, as an override layer.
// It loads after js/i18n*.js and replaces the VALUE of existing keys only; the pinned i18n files are untouched (tests/test_preservation.js
// pins them), and nothing here adds or removes a key, so key sets stay identical in ar / fa / en (tests/test_wallet_i18n.js still holds).
// Each row is [key, ar, fa, en]; null = leave that language as it was. window.MI_R2_I18N lists every change (the docs table is generated from it).
//
// A. PROVIDER NAMES (requirement: hide the taxi, travel-booking and flight-supplier company names until official agreements are confirmed). The seven existing strings
//    that named a company now say "taxi company" / "company" instead. Hardcoded strings inside js/wizard.js are covered by js/mi-names.js.
// B. NATURALNESS: Arabic for Iraqi travellers (Modern Standard Arabic with everyday Iraqi vocabulary such as "موبايل"), Persian for Iranian
//    travellers (polite, current phrasing). Wording only: no placeholder, number or meaning was changed.
(function () {
  const T = window.T; if (!T) return;
  const ROWS = [
    // ---- A. provider names -> generic ----
    ['snappIntro', 'عرض تجريبي لشاشة طلب سيارة أجرة. غير تابع لأي شركة سيارات أجرة ولا معتمد منها.', 'نمایش آزمایشی صفحهٔ درخواست تاکسی. وابسته به هیچ شرکت تاکسی‌رانی نیست و از طرف آن تأیید نشده است.', 'Demo of a taxi request screen. Not affiliated with or endorsed by any taxi company.'],
    ['estLabel', 'تقدير تجريبي، وليس عرض سعر من أي شركة.', 'برآورد آزمایشی؛ قیمت رسمی هیچ شرکتی نیست.', 'Demo estimate, not a company quote.'],
    ['openSnapp', 'افتح موقع شركة سيارات الأجرة', 'باز کردن وب‌سایت شرکت تاکسی‌رانی', "Open a taxi company's website"],
    ['openSnappNote', 'يفتح الموقع الرسمي للشركة في تبويب جديد. لا تُنقل نقطة الانطلاق ولا الوجهة، ويتم الحجز والدفع داخل موقع الشركة.', 'وب‌سایت رسمی شرکت را در تب جدید باز می‌کند. مبدأ و مقصد منتقل نمی‌شود و رزرو و پرداخت در وب‌سایت خود شرکت انجام می‌شود.', "Opens the company's official website in a new tab. Your pickup and destination are NOT transferred; booking and payment happen on the company's site."],
    ['tx_roadEst', 'مسار طرق تقديري (OSRM). وليس تقدير أي شركة.', 'برآورد مسیر جاده‌ای (OSRM). برآورد رسمی هیچ شرکتی نیست.', 'Road route estimate (OSRM). Not a company estimate.'],
    ['tx_fareDemo', 'سعر مثال تجريبي، وليس عرض سعر من أي شركة.', 'قیمت نمونهٔ آزمایشی؛ قیمت رسمی هیچ شرکتی نیست.', 'Example demo fare, not a company quote.'],
    // ---- B. Arabic (Iraqi travellers) ----
    ['heroText', 'ابحث عن رحلات الطيران والفنادق والقطارات والخدمات الرقمية في مكان واحد. كل ما يظهر هنا بيانات تجريبية.', 'پرواز، هتل، قطار و خدمات دیجیتال را یک‌جا جست‌وجو کنید. همهٔ داده‌های این صفحه آزمایشی است.', null],
    ['phone', 'رقم الموبايل الإيراني', null, null],
    ['badPhone', 'أدخل رقم موبايل إيرانياً صحيحاً: 11 رقماً يبدأ بـ 09.', null, null],
    ['err_phone', 'أدخل رقم موبايل إيرانياً صحيحاً: 11 رقماً يبدأ بـ 09.', null, null],
    ['operator', 'شركة الاتصالات', null, null],
    ['pax', 'عدد المسافرين', null, null],
    ['st_search', 'البحث', null, null],
    ['st_details', 'بيانات المسافر', 'مشخصات مسافر', null],
    ['r_fare', 'نوع التذكرة', null, null],
    ['fictional', 'بيانات تجريبية افتراضية، وليست من أي شركة طيران أو جهة حقيقية.', null, null],
    ['driver', 'السائق (افتراضي)', null, null],
    ['nfNote', 'إشعارات تجريبية فقط. لا تُرسل أي رسالة نصية (SMS) أو بريد إلكتروني.', null, null],
    ['a_e_RATE_LIMITED', 'عدد المحاولات كبير جداً. انتظر قليلاً ثم حاول مرة أخرى.', 'تعداد تلاش‌ها بیش از حد است. کمی صبر کنید و دوباره تلاش کنید.', null],
    ['w3_e_RATE_LIMITED', 'عدد الطلبات كبير جداً. انتظر قليلاً ثم حاول.', 'تعداد درخواست‌ها بیش از حد است. کمی صبر کنید و دوباره تلاش کنید.', null],
    // ---- B. Persian (Iranian travellers) ----
    ['statusDemo', null, 'آزمایشی؛ برای هیچ‌جا ارسال نشده است', null],
    ['r_baggage', null, 'بار مجاز', null],
    ['stopNone', null, 'ندارد', null],
    ['o2t', null, 'سفر خود را برنامه‌ریزی کنید', null],
    ['tx_noResults', null, 'نتیجه‌ای یافت نشد. عبارت دیگری امتحان کنید یا نقشه را جابه‌جا کنید.', null],
    ['banksNote', null, 'نام بانک‌ها فقط برای انتخاب است و به معنای اتصال یا همکاری نیست. هرگز شماره کارت، رمز کارت یا گذرواژه وارد نکنید.', null],
    ['a_pwHint', null, 'رمز عبور باید دست‌کم ۱۰ کاراکتر باشد و رایج نباشد.', null]
  ];
  // nested object: the service name shown on the home directory and as the page title
  const SVC_SNAPP = ['طلب سيارة أجرة', 'درخواست تاکسی', 'Book a Taxi'];
  const LI = { ar: 0, fa: 1, en: 2 }, changes = [];
  for (const [key, ...vals] of ROWS) for (const l of Object.keys(LI)) {
    const v = vals[LI[l]]; if (v === null || v === undefined) continue;
    if (typeof T[l][key] !== 'string') continue;   // never create keys: only refine existing ones
    changes.push([key, l, T[l][key], v]); T[l][key] = v;
  }
  for (const l of Object.keys(LI)) if (T[l].svc && typeof T[l].svc.snapp === 'string') { changes.push(['svc.snapp', l, T[l].svc.snapp, SVC_SNAPP[LI[l]]]); T[l].svc.snapp = SVC_SNAPP[LI[l]]; }
  window.MI_R2_I18N = Object.freeze(changes.map(c => Object.freeze({ key: c[0], lang: c[1], before: c[2], after: c[3] })));
})();
