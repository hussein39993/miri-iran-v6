'use strict';
// R5.3.2 preview: illustrative airport catalog and same-origin SnappTrip sandbox search only.
// Exposes window.LiveFlights = { airports, search, displayed, normalize, filter, label, apiBase }.
(function () {
  const API = ''; // same-origin sandbox route only

  // Arabic display names (the backend only returns English + Persian). Display labels only; unknown codes fall back to Persian.
  const AR = {
    THR:'طهران',MHD:'مشهد',IFN:'أصفهان',KIH:'كيش',AWZ:'الأهواز',SYZ:'شيراز',TBZ:'تبريز',KSH:'كرمانشاه',HDM:'همدان',PGU:'عسلوية',
    BND:'بندر عباس',KER:'كرمان',GSM:'قشم',NSH:'نوشهر',ADU:'أردبيل',BUZ:'بوشهر',SRY:'ساري',IST:'إسطنبول',DXB:'دبي',EVN:'يريفان',
    BKK:'بانكوك',KUL:'كوالالمبور',NJF:'النجف',BGW:'بغداد',RAS:'رشت',DEF:'دزفول',EBL:'أربيل',AZD:'يزد',OMH:'أرومية',MRX:'ماهشهر',
    ABD:'عبادان',JWN:'زنجان',CQD:'شهركرد',GBT:'جرجان',ISU:'السليمانية',AYT:'أنطاليا',BJV:'بودروم',BSR:'البصرة',TBS:'تبليسي',
    BEY:'بيروت',ZAH:'زاهدان',BJB:'بجنورد',IIL:'إيلام',ESB:'أنقرة',KWI:'الكويت',KHD:'خرم آباد',ZBR:'جابهار',ACZ:'زابل',TCX:'طبس',
    CAN:'غوانغتشو',IHR:'إيرانشهر',BXR:'بم',BDH:'بندر لنجة',KNR:'جم',KHK:'خارك',RZR:'رامسر',RJN:'رفسنجان',SDG:'سنندج',AFZ:'سبزوار',
    SYJ:'سيرجان',GCH:'كچساران',LRR:'لار',LFM:'لامرد',YES:'ياسوج',XBJ:'بيرجند',ECN:'أرجان',GZP:'ألانيا',AJK:'أراك',KBL:'كابول',
    HEA:'هرات',MZR:'مزار شريف',KDH:'قندهار',ACP:'مراغه',FRU:'بيشكيك',PVG:'شنغهاي',PEK:'بكين',CMB:'كولومبو',GZW:'قزوين',HAM:'هامبورغ',
    DEL:'دلهي',BAH:'البحرين',KHY:'خوي',DAM:'دمشق',DYU:'دوشانبي',SHJ:'الشارقة',RUD:'شاهرود',JYR:'جيرفت',GYD:'باكو',ADB:'إزمير',
    KKS:'كاشان',ASF:'أستراخان',VKO:'موسكو (فنوكوفو)',VAR:'فارنا',LED:'سانت بطرسبرغ',BUS:'باتومي',ALA:'ألماتي',KLM:'كلاله',
    DNZ:'أنطاليا (دنيزلي)',MCT:'مسقط',MXP:'ميلانو',CGN:'كولونيا',AMS:'أمستردام',VIE:'فيينا',FCO:'روما',KHI:'كراتشي',CDG:'باريس',
    LHR:'لندن (هيثرو)',FRA:'فرانكفورت',DUS:'دوسلدورف',MUC:'ميونخ',IMQ:'ماكو',LHE:'لاهور',BRU:'بروكسل',XNH:'الناصرية',DPS:'بالي',
    AMM:'عمّان',ISB:'إسلام آباد',BEG:'بلغراد',JAR:'جهرم',PFQ:'بارس آباد مغان',DOH:'الدوحة',BOM:'مومباي',IEV:'كييف',ARN:'ستوكهولم',
    LCA:'لارنكا',GOT:'غوتنبرغ',KZN:'قازان',PYK:'كرج',BCN:'برشلونة',SNX:'سمنان',TTQ:'شانديز',UGT:'طرقبة',TAS:'طشقند',OHS:'صحار',
    JSK:'جاسك',SZF:'سامسون',BHK:'بخارى',SXI:'سيري',AKW:'آغاجاري',VAN:'وان',CAI:'القاهرة',BER:'برلين',LGW:'لندن (غاتويك)',ALP:'حلب',
    MED:'المدينة المنورة',JED:'جدة',DLM:'دالامان',SVO:'موسكو (شيريميتييفو)',SAW:'إسطنبول (صبيحة)',NAJ:'نخجوان',TZX:'طرابزون',
    ISE:'أنطاليا (إسبارطة)',SCO:'أكتاو',RMI:'ريميني',DME:'موسكو (دوموديدوفو)',KIK:'كركوك',HKT:'بوكيت',DWC:'دبي (آل مكتوم)',SKD:'سمرقند',
    AUH:'أبوظبي',GND:'گناباد',SAR:'سراوان',TQZ:'سقز',AER:'سوتشي',SZX:'شنتشن',DMM:'الدمام',MIR:'المنستير (تونس)',UET:'كويتا'
  };

  // Normalise Arabic / Persian / Latin text so that ي/ی, ك/ک, أ/إ/آ/ا, ة/ه, diacritics, ZWNJ and "_" never block a match.
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640\u200c\u200d\u200e\u200f]/g, '')
      .replace(/[يیى]/g, 'ي').replace(/[كک]/g, 'ك').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .replace(/[_\-.,()]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function normalize(list) {
    const seen = new Set(), out = [];
    for (const a of list || []) {
      const code = String(a && a.code || '').trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code) || seen.has(code)) continue;
      seen.add(code);
      const en = String(a.nameEn || '').replace(/_/g, ' ').trim(), fa = String(a.nameFa || '').trim(), ar = String(a.nameAr || AR[code] || '').trim();
      out.push({ code, en, fa, ar, key: norm([code, en, fa, ar, a.nameEn].join(' ')) });
    }
    return out;
  }

  function label(a, lang) {
    const first = lang === 'ar' ? (a.ar || a.fa || a.en) : lang === 'fa' ? (a.fa || a.en) : (a.en || a.fa);
    const second = lang === 'en' ? a.fa : a.en;
    return [first, second && second !== first ? second : ''].filter(Boolean).join(' · ') + ' (' + a.code + ')';
  }

  // Every word typed must appear somewhere in the airport's name(s) or code. Better matches come first.
  function filter(list, query) {
    const q = norm(query);
    if (!q) return list.slice();
    const words = q.split(' '), scored = [];
    for (const a of list) {
      if (!words.every(w => a.key.includes(w))) continue;
      const names = [a.en, a.fa, a.ar].map(norm);
      const score = a.code.toLowerCase() === q ? 0 : names.some(n => n === q) ? 1 : names.some(n => n.startsWith(q)) ? 2 : a.code.toLowerCase().startsWith(q) ? 3 : 4;
      scored.push([score, a]);
    }
    return scored.sort((x, y) => x[0] - y[0]).map(x => x[1]);
  }

  // A small illustrative catalog, not supplier inventory or flight availability.
  const DEMO_AIRPORTS = Object.freeze([
    ['THR','Tehran Mehrabad','تهران مهرآباد','طهران مهرآباد'],
    ['IKA','Tehran Imam Khomeini','تهران امام خمینی','طهران الإمام الخميني'],
    ['MHD','Mashhad','مشهد','مشهد'],
    ['KIH','Kish','کیش','كيش'],
    ['SYZ','Shiraz','شیراز','شيراز'],
    ['IFN','Isfahan','اصفهان','أصفهان'],
    ['AWZ','Ahvaz','اهواز','الأهواز'],
    ['TBZ','Tabriz','تبریز','تبريز'],
    ['KSH','Kermanshah','کرمانشاه','كرمانشاه'],
    ['AFZ','Sabzevar','سبزوار','سبزوار'],
    ['BGW','Baghdad','بغداد','بغداد'],
    ['NJF','Najaf','نجف','النجف'],
    ['BSR','Basra','بصره','البصرة'],
    ['EBL','Erbil','اربیل','أربيل'],
    ['ISU','Sulaymaniyah','سلیمانیه','السليمانية']
  ]);
  async function airports() {
    return { source: 'demo-local', fictional: true, airports: normalize(DEMO_AIRPORTS.map(([code,nameEn,nameFa,nameAr]) => ({code,nameEn,nameFa,nameAr}))) };
  }
  const validDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d+'T00:00:00Z')) && new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
  async function search(f) {
    const codes = new Set(DEMO_AIRPORTS.map(a=>a[0]));
    const a = Number(f.adults), c = Number(f.children), i = Number(f.infants);
    if (!codes.has(f.from) || !codes.has(f.to) || f.from === f.to ||
        !['oneway','round'].includes(f.trip) || !['0','1'].includes(String(f.cabin)) ||
        !validDate(f.date) || MI.rules.pastDate(f.date) ||
        (f.trip === 'round' && (!validDate(f.ret) || !MI.rules.returnDate(f.date,f.ret))) ||
        !MI.rules.pax(a,c,i)) throw new Error('Invalid demo flight search.');
    const cabin = String(f.cabin) === '1' ? 'BUSINESS' : 'ECONOMY';
    const query={adult:a,child:c,infant:i,tripType:f.trip==='round'?'RETURN':'ONE_WAY',cabin,legs:[{origin:f.from,destination:f.to,date:f.date}]};
    if(f.trip==='round')query.legs.push({origin:f.to,destination:f.from,date:f.ret});
    const response=await fetch('/api/sandbox/flight/search',{method:'POST',headers:{'Content-Type':'application/json',...(window.MI_UNIFIED_CANDIDATE ? {'X-Miri-Admin':'1'} : {})},body:JSON.stringify(query),credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(30000)});
    const result=await response.json();
    if(!response.ok||!result.ok||result.testMode!==true||result.source!=='snapptrip-sandbox'){
      const lang=document.documentElement.lang||'ar';
      const errors={
        SANDBOX_NOT_CONFIGURED:['مفتاح الاختبار غير مهيأ.','کلید آزمایش تنظیم نشده است.','Sandbox key is not configured.'],
        SANDBOX_QUOTA:['تم بلوغ حدّ البحث التجريبي؛ حاول لاحقًا.','سقف جستجوی آزمایشی پر شده است.','Sandbox search limit reached. Try later.'],
        SEARCH_INVALID:['تحقق من المسار والتاريخ والمسافرين.','مسیر، تاریخ و تعداد مسافران را بررسی کنید.','Check route, dates and passengers.'],
        ROUTE_NOT_VERIFIED:['هذا المسار لم يُتحقق منه بعد.','این مسیر هنوز تأیید نشده است.','This route has not been verified.']
      };
      const e=errors[result.code]||['خادم الاختبار غير متاح الآن.','سرور آزمایشی در دسترس نیست.','Sandbox service is unavailable.'];
      throw new Error(e[lang==='fa'?1:lang==='en'?2:0]);
    }
    return result;
  }

  function cancellationLine(rule) {
    const percent = Number.isFinite(rule.percent) ? rule.percent + '%' : '';
    return [percent, rule.description].filter(Boolean).join(' · ');
  }
  const displayed = r => ({
    id: r.id, fictional: r.fictional === true, title: (r.airline || 'Airline') + (r.flightNumber ? ' · ' + r.flightNumber : ''),
    price: r.price && Number.isFinite(Number(r.price.amountToman)) ? Number(r.price.amountToman) : null, // never invent a price
    rows: { depAirport: r.from, arrAirport: r.to, dep: r.departure || '-', arr: r.arrival || '-',
      duration: r.durationMinutes == null ? '-' : (Math.floor(r.durationMinutes / 60) + ':' + String(r.durationMinutes % 60).padStart(2, '0')),
      stops: r.stops, baggage: r.baggage || '-', fare: r.cabinLabel || r.cabin || '-',
      cancel: (r.cancellationRules || []).map(cancellationLine).join('; ') || '-', operating: r.operatingCarrier || '-', ...(r.returnSummary ? { returnSummary:r.returnSummary } : {}) },
    details: r
  });

  const api = { airports, search, displayed, normalize, filter, label, norm, apiBase: API, previewOnly: true };
  if (typeof window !== 'undefined') window.LiveFlights = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
