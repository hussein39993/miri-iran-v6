'use strict';
// Stage 3C M3 UI: homepage translations (keys prefixed h_). Every key has exactly [ar, fa, en], so the languages cannot drift apart.
// A separate file with its own prefix on purpose: it never touches the existing i18n*.js files, and it cannot collide with other
// work on the same codebase (tests/test_home_ui_static.js fails if an h_ key ever duplicates an existing key).
// Placeholders: {d} = a localized duration such as "30 minutes"; {author}, {license} = photo credit.
(function () {
  const D = {
    // hero
    h_ctaFlights: ['ابحث عن رحلة طيران', 'جست‌وجوی پرواز', 'Search flights'],
    h_ctaBrowse: ['استعرض الخدمات', 'مشاهدهٔ همهٔ خدمات', 'Browse services'],
    h_artLabel: ['رسم توضيحي لقبة ذهبية تحت سماء الغروب', 'تصویرسازی گنبد طلایی در آسمان غروب', 'Illustration of a golden dome under a dusk sky'],
    h_photoAlt: ['منظر ليلي مضاء للقبة الذهبية والمنارتين في حرم الإمام الرضا (عليه السلام) في مشهد', 'نمای شبانهٔ روشن گنبد طلایی و گلدسته‌های حرم امام رضا (ع) در مشهد', 'Night view of the lit golden dome and minarets of the Imam Reza Shrine in Mashhad'],
    // {work}, {author}, {license} become links; the sentence also records that the photo was changed (CC BY-SA "indicate changes")
    h_photoCredit: ['الصورة: {work} للمصوّر {author}، بترخيص {license}. جرى تصغير حجمها وضغطها دون اقتصاص.', 'عکس: {work} اثر {author}، با پروانهٔ {license}. اندازه و حجم آن کاهش یافته و برش داده نشده است.', 'Photo: {work} by {author}, licensed {license}. Resized and compressed; not cropped.'],
    // clocks
    h_clocksLabel: ['الوقت الآن في بغداد وطهران', 'ساعت اکنون در بغداد و تهران', 'Current time in Baghdad and Tehran'],
    h_baghdad: ['بغداد', 'بغداد', 'Baghdad'],
    h_tehran: ['طهران', 'تهران', 'Tehran'],
    h_iraq: ['العراق', 'عراق', 'Iraq'],
    h_iran: ['إيران', 'ایران', 'Iran'],
    h_diffAhead: ['طهران تسبق بغداد بـ {d}', 'تهران {d} از بغداد جلوتر است', 'Tehran is {d} ahead of Baghdad'],
    h_diffBehind: ['طهران تتأخر عن بغداد بـ {d}', 'تهران {d} از بغداد عقب‌تر است', 'Tehran is {d} behind Baghdad'],
    h_diffSame: ['بغداد وطهران على التوقيت نفسه', 'بغداد و تهران ساعت یکسان دارند', 'Baghdad and Tehran show the same time'],
    h_clockFail: ['تعذّر عرض الوقت على هذا الجهاز.', 'نمایش ساعت در این دستگاه ممکن نشد.', 'The time could not be shown on this device.'],
    // core services
    h_coreTitle: ['ماذا تحتاج لرحلتك؟', 'برای سفرتان به چه چیزی نیاز دارید؟', 'What do you need for your trip?'],
    h_coreSub: ['اختر خدمة وابدأ. كل الخدمات في هذه النسخة تجريبية.', 'یک خدمت را انتخاب کنید. همهٔ خدمات این نسخه آزمایشی است.', 'Pick a service to start. Every service in this version is a demo.'],
    h_taxi: ['سيارة أجرة', 'تاکسی', 'Taxi'],
    h_dFlight: ['رحلات طيران داخلية ودولية', 'پروازهای داخلی و بین‌المللی', 'Domestic and international flights'],
    h_dHotel: ['قارن بين الفنادق وأماكن الإقامة', 'مقایسهٔ هتل‌ها و اقامتگاه‌ها', 'Hotels and stays to compare'],
    h_dTaxi: ['اطلب سيارة من الخريطة', 'درخواست خودرو از روی نقشه', 'Request a car from the map'],
    h_dTopup: ['شحن رصيد الموبايل وباقات الإنترنت', 'شارژ موبایل و بسته‌های اینترنت', 'Mobile recharge and internet packages'],
    h_dWallet: ['رصيدك وسجل عملياتك في مكان واحد', 'موجودی و تراکنش‌های شما در یک جا', 'Your balance and history in one place'],
    h_dBookings: ['تابع حجوزاتك وطلباتك', 'پیگیری رزروها و درخواست‌ها', 'Follow your reservations and requests'],
    h_dOffers: ['عروض وأفكار للسفر', 'پیشنهادها و ایده‌های سفر', 'Offers and trip ideas'],
    h_dSupport: ['مركز المساعدة وإرسال رسالة', 'مرکز راهنما و ارسال پیام', 'Help center and message form'],
    // status chips (honest labels: nothing here says "live")
    h_stDemo: ['تجريبي', 'آزمایشی', 'Demo'],
    h_stSandbox: ['بيئة تجريبية', 'محیط آزمایشی', 'Sandbox'],
    h_stPartner: ['يحتاج إلى شريك', 'نیازمند شریک', 'Needs a partner'],
    h_stPlanned: ['غير مرتبط بعد', 'هنوز متصل نیست', 'Not connected yet'],
    // directory, offers
    h_allTitle: ['كل الخدمات', 'همهٔ خدمات', 'All services'],
    h_offersTitle: ['عروض وأفكار', 'پیشنهادها و ایده‌ها', 'Offers and ideas'],
    // provider readiness (generic categories only: no company names until official agreements are confirmed)
    h_partnersTitle: ['ربط مخطَّط مع مزوّدي الخدمة', 'اتصال برنامه‌ریزی‌شده با ارائه‌دهندگان خدمات', 'Planned provider connections'],
    h_partnersNote: ['هذه الأماكن مهيّأة للربط لاحقاً بعد الحصول على اتفاقيات ووصول رسمي. لا شيء مرتبط اليوم، وظهور أي اسم هنا لا يعني وجود شراكة.', 'این بخش‌ها برای اتصال در آینده، پس از توافق رسمی و دسترسی مجاز، آماده شده‌اند. امروز هیچ‌چیز متصل نیست و نمایش نام در اینجا به معنای همکاری نیست.', 'These slots are prepared for future connections once official agreements and access exist. Nothing is connected today, and a name shown here never implies a partnership.'],
    h_provSlot: ['مخصّص لمزوّد رسمي في المستقبل', 'برای ارائه‌دهندهٔ رسمی در آینده کنار گذاشته شده است', 'Reserved for a future official provider'],
    h_pkTaxi: ['سيارات الأجرة', 'تاکسی', 'Taxi rides'],
    h_pkTravel: ['حجوزات السفر', 'رزرو سفر', 'Travel bookings'],
    h_pkFlights: ['تذاكر الطيران', 'بلیط پرواز', 'Flight tickets']
  };
  const TT = window.T, LI = { ar: 0, fa: 1, en: 2 };
  for (const key of Object.keys(D)) for (const l of Object.keys(LI)) TT[l][key] = D[key][LI[l]];
  window.HOME_I18N_KEYS = Object.keys(D);
})();
