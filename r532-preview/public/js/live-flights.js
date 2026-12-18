'use strict';
// Isolated R5.3.2 public preview: local sample airport catalog and synthetic flights. No network.
// Exposes window.LiveFlights = { airports, search, displayed, normalize, filter, label, apiBase }.
(function () {
  const API = ''; // no remote provider or network access in this preview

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
  const hash = s => [...s].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  async function search(f) {
    const codes = new Set(DEMO_AIRPORTS.map(a=>a[0]));
    const a = Number(f.adults), c = Number(f.children), i = Number(f.infants);
    if (!codes.has(f.from) || !codes.has(f.to) || f.from === f.to ||
        !['oneway','round'].includes(f.trip) || !['0','1'].includes(String(f.cabin)) ||
        !validDate(f.date) || MI.rules.pastDate(f.date) ||
        (f.trip === 'round' && (!validDate(f.ret) || !MI.rules.returnDate(f.date,f.ret))) ||
        !MI.rules.pax(a,c,i)) throw new Error('Invalid demo flight search.');
    const cabin = String(f.cabin) === '1' ? 'business' : 'economy';
    const eq = MI.paxEquivalent(a,c,i), cab = cabin === 'business' ? 2.2 : 1;
    function leg(from,to,date) {
      const h=hash(from+to+date);
      return ['Demo Air A','Demo Air B','Demo Air C'].map((airline,n)=>({
        id: ['DEMO',from,to,date,n].join('-'), source:'demo-local', fictional:true,
        airline, flightNumber:'DM'+(100+((h+n*37)%900)),
        from,to,departureDate:date,routeVerified:true,
        departure:['07:30','13:10','19:45'][n], arrival:['09:05','14:50','23:20'][n],
        durationMinutes:[95,100,215][n], stops:[0,0,1][n],
        baggage:['20kg','20kg','25kg'][n], cabin,
        price:{amountToman:Math.round((1800000+((h+n*91)%9)*150000)*eq*cab/1000)*1000,currency:'IRT',example:true}
      }));
    }
    return {source:'demo-local',fictional:true,results:leg(f.from,f.to,f.date),returnResults:f.trip==='round'?leg(f.to,f.from,f.ret):[],meta:{excluded:{}}};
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
      cancel: (r.cancellationRules || []).map(cancellationLine).join('; ') || '-' },
    details: r
  });

  const api = { airports, search, displayed, normalize, filter, label, norm, apiBase: API, previewOnly: true };
  if (typeof window !== 'undefined') window.LiveFlights = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
