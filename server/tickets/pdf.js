'use strict';
// R7.0 / R7.2 e-ticket PDF in Arabic, Persian or English (fonts embedded: Vazirmatn, OFL), with or without prices, one page per passenger:
// `pax` = a passenger index for that passenger's ticket alone, or null for every passenger in one file (family / group bookings).
// Right-to-left labels are drawn as pure RTL runs; left-to-right values (codes, digits, passport names) get their own cells.
// Rules (owner, R7.2 §11):
//  * "without price": no amount, fare, fee, currency or rate anywhere: not in the page text, not in the PDF metadata;
//  * "with price": the final price the customer paid, in toman and (when a rate existed at booking time) in IQD, from the rate FROZEN at
//    booking time; never the office cost, the supplier amount or the agency margin;
//  * ticket numbers, PNR and baggage are printed only when the provider gave them: never invented;
//  * a QR code opens a public check of the ticket (status only, no passenger data);
//  * simulator / sandbox tickets carry "DEMO — NOT VALID FOR TRAVEL" (all tickets until a real provider is approved and activated).
const PDFDocument = require('pdfkit'), path = require('path'), QR = require('qrcode');
const FONT = path.join(__dirname, 'fonts', 'Vazirmatn-Regular.ttf'), BOLD = path.join(__dirname, 'fonts', 'Vazirmatn-Bold.ttf');
const DEMO = 'DEMO — NOT VALID FOR TRAVEL';
const L = {
  ar: { rtl: true, title: 'تذكرة طيران إلكترونية', booking: 'رقم الحجز', ticket: 'رقم التذكرة', pnr: 'رمز الحجز (PNR)', status: 'الحالة', from: 'من', to: 'إلى', dep: 'الإقلاع (بالتوقيت المحلي)', arr: 'الوصول (بالتوقيت المحلي)',
    out: 'رحلة الذهاب', back: 'رحلة العودة', flight: 'الرحلة', airline: 'شركة الطيران', cabin: 'الدرجة', baggage: 'الأمتعة المسموحة', stops: 'التوقفات', direct: 'مباشرة', stopN: 'توقف', pax: 'المسافر', of: 'من', name: 'الاسم كما في الجواز', doc: 'الوثيقة',
    type: { ADULT: 'بالغ', CHILD: 'طفل', INFANT: 'رضيع' }, price: 'السعر المدفوع', total: 'المجموع', toman: 'تومان', iqd: 'دينار عراقي', rateAt: 'بسعر الصرف وقت الحجز', noIqd: 'لم يكن سعر صرف الدينار متاحاً وقت الحجز.',
    issued: 'تاريخ الإصدار', demo: 'نسخة تجريبية من المحاكي - غير صالحة للسفر', cancelled: 'ملغى', verify: 'امسح الرمز للتحقق من حالة التذكرة', contact: 'للتواصل مع ميري إيران', notProvided: 'غير متوفرة من المزوّد',
    cabins: { ECONOMY: 'اقتصادية', BUSINESS: 'رجال أعمال' }, st: { ticketed: 'صادرة', cancelled: 'ملغاة', partially_cancelled: 'ملغاة جزئياً', completed: 'مكتملة' } },
  fa: { rtl: true, title: 'بلیت الکترونیکی هواپیما', booking: 'شماره رزرو', ticket: 'شماره بلیت', pnr: 'کد رزرو (PNR)', status: 'وضعیت', from: 'مبدأ', to: 'مقصد', dep: 'حرکت (به وقت محلی)', arr: 'رسیدن (به وقت محلی)',
    out: 'پرواز رفت', back: 'پرواز برگشت', flight: 'پرواز', airline: 'ایرلاین', cabin: 'کلاس', baggage: 'بار مجاز', stops: 'توقف', direct: 'مستقیم', stopN: 'توقف', pax: 'مسافر', of: 'از', name: 'نام مطابق گذرنامه', doc: 'مدرک',
    type: { ADULT: 'بزرگسال', CHILD: 'کودک', INFANT: 'نوزاد' }, price: 'مبلغ پرداخت‌شده', total: 'مجموع', toman: 'تومان', iqd: 'دینار عراق', rateAt: 'با نرخ زمان رزرو', noIqd: 'نرخ دینار در زمان رزرو در دسترس نبود.',
    issued: 'تاریخ صدور', demo: 'نسخه آزمایشی شبیه‌ساز - برای سفر معتبر نیست', cancelled: 'لغو شده', verify: 'برای بررسی وضعیت بلیت کد را اسکن کنید', contact: 'تماس با میری ایران', notProvided: 'ارائه نشده',
    cabins: { ECONOMY: 'اکونومی', BUSINESS: 'بیزینس' }, st: { ticketed: 'صادر شده', cancelled: 'لغو شده', partially_cancelled: 'لغو جزئی', completed: 'انجام شده' } },
  en: { rtl: false, title: 'Electronic flight ticket', booking: 'Booking no.', ticket: 'Ticket no.', pnr: 'Booking reference (PNR)', status: 'Status', from: 'From', to: 'To', dep: 'Departure (local time)', arr: 'Arrival (local time)',
    out: 'Outbound flight', back: 'Return flight', flight: 'Flight', airline: 'Airline', cabin: 'Cabin', baggage: 'Baggage allowance', stops: 'Stops', direct: 'Direct', stopN: 'stop(s)', pax: 'Passenger', of: 'of', name: 'Name as on the passport', doc: 'Document',
    type: { ADULT: 'Adult', CHILD: 'Child', INFANT: 'Infant' }, price: 'Price paid', total: 'Total', toman: 'toman', iqd: 'Iraqi dinar', rateAt: 'at the exchange rate of the booking time', noIqd: 'No IQD exchange rate was available at booking time.',
    issued: 'Issued', demo: 'Simulator test copy - not valid for travel', cancelled: 'cancelled', verify: 'Scan to check the ticket status', contact: 'Contact Miri Iran', notProvided: 'not provided',
    cabins: { ECONOMY: 'Economy', BUSINESS: 'Business' }, st: { ticketed: 'Issued', cancelled: 'Cancelled', partially_cancelled: 'Partly cancelled', completed: 'Completed' } }
};
const CITY = { THR: ['طهران - مهرآباد', 'تهران - مهرآباد', 'Tehran Mehrabad'], IKA: ['طهران - الإمام', 'تهران - امام', 'Tehran Imam'], MHD: ['مشهد', 'مشهد', 'Mashhad'], SYZ: ['شيراز', 'شیراز', 'Shiraz'],
  IFN: ['أصفهان', 'اصفهان', 'Isfahan'], TBZ: ['تبريز', 'تبریز', 'Tabriz'], KIH: ['كيش', 'کیش', 'Kish'], AWZ: ['الأهواز', 'اهواز', 'Ahvaz'], KSH: ['كرمانشاه', 'کرمانشاه', 'Kermanshah'],
  NJF: ['النجف', 'نجف', 'Najaf'], BGW: ['بغداد', 'بغداد', 'Baghdad'], BSR: ['البصرة', 'بصره', 'Basra'], EBL: ['أربيل', 'اربیل', 'Erbil'] };
const money = n => Number(n || 0).toLocaleString('en-US');
const when = iso => iso ? String(iso).slice(0, 16).replace('T', ' ') + (/[+-]\d\d:\d\d$/.test(String(iso)) ? ' (' + String(iso).slice(-6) + ')' : '') : '-';
// provider ticket numbers come as one list for the booking; they are mapped to passengers only when there is exactly one per passenger
function ticketNos(b) { const xs = String(b.ticketNo || '').split(',').map(s => s.trim()).filter(Boolean); return xs.length === (b.passengers || []).length ? xs : null; }
async function ticketPdf(b, { lang = 'en', withPrice = true, issuedAt = new Date(), pax = null, verifyUrl = null, contact = null, demo = true } = {}) {
  const t = L[lang] || L.en, li = { ar: 0, fa: 1, en: 2 }[lang] ?? 2, city = c => (CITY[c] || [c, c, c])[li], RTL = t.rtl;
  const all = b.passengers || [], idx = pax === null || pax === undefined ? all.map((_, i) => i) : [pax].filter(i => Number.isInteger(i) && i >= 0 && i < all.length);
  if (!idx.length) { const e = new Error('NO_SUCH_PASSENGER'); e.code = 'NO_SUCH_PASSENGER'; throw e; }
  // metadata: no price, no passenger name (the file name and the title carry the booking number only)
  const doc = new PDFDocument({ size: 'A4', margin: 40, autoFirstPage: false, info: { Title: 'Miri Iran e-ticket ' + b.bookingNo, Author: 'Miri Iran', Subject: demo ? DEMO : 'E-ticket', Keywords: '', Creator: 'Miri Iran', Producer: 'Miri Iran' } });
  doc.registerFont('r', FONT); doc.registerFont('b', BOLD);
  const chunks = []; doc.on('data', c => chunks.push(c)); const done = new Promise(r => doc.on('end', () => r(Buffer.concat(chunks))));
  const nos = ticketNos(b), it = b.itinerary || {}, qrs = {};
  for (const i of idx) if (verifyUrl) qrs[i] = await QR.toBuffer(verifyUrl(i), { type: 'png', errorCorrectionLevel: 'M', margin: 1, scale: 4 });
  for (const i of idx) {
    doc.addPage(); doc.page.margins.bottom = 0;   // footer text sits below the normal margin: never let pdfkit start an extra page
    const p = all[i], W = doc.page.width, H = doc.page.height, M = 40, CW = W - 2 * M;
    const opt = o => ({ width: o.w, align: o.align || (RTL ? 'right' : 'left'), features: o.rtl && RTL ? ['rtla'] : [], lineBreak: false });
    const lbl = (s, x, y, w, o = {}) => doc.font(o.bold ? 'b' : 'r').fontSize(o.size || 9).fillColor(o.color || '#5d6e82').text(s, x, y, opt({ w, rtl: true }));
    const val = (s, x, y, w, o = {}) => doc.font(o.bold ? 'b' : 'r').fontSize(o.size || 12).fillColor(o.color || '#111').text(String(s), x, y, opt({ w, rtl: !!o.rtl }));
    const col = (k, n) => { const w = CW / n, x = RTL ? M + CW - (k + 1) * w : M + k * w; return { x: x + 4, w: w - 8 }; };
    let y = 0;
    const row = (cells, h = 38) => { cells.forEach((c, k) => { const q = col(k, cells.length); lbl(c[0], q.x, y, q.w); val(c[1], q.x, y + 13, q.w, { bold: !!c[3], rtl: !!c[2] }); }); y += h; };
    const rule = () => { doc.moveTo(M, y - 6).lineTo(W - M, y - 6).lineWidth(0.6).strokeColor('#dde4ec').stroke(); };
    // header: logo (the site's arch mark), brand, title
    doc.rect(0, 0, W, 74).fill('#0c2340');
    const lx = RTL ? M : W - M - 34; doc.save().translate(lx, 17).scale(1.6).path('M4 21V11a8 8 0 0 1 16 0v10M9 21v-6a3 3 0 0 1 6 0v6').lineWidth(1.6).strokeColor('#ffffff').stroke().circle(12, 9, 1.6).fill('#e0a93b').restore();
    doc.font('b').fontSize(18).fillColor('#ffffff').text('Miri Iran', RTL ? M + 44 : M, 16, { width: CW - 44, align: RTL ? 'left' : 'right', lineBreak: false });
    doc.font('b').fontSize(17).fillColor('#ffffff').text(t.title, RTL ? M : M + 0, 40, opt({ w: CW - 50, rtl: true, align: RTL ? 'right' : 'left' }));
    if (demo) {
      doc.save().rotate(-30, { origin: [W / 2, 470] }).font('b').fontSize(40).fillColor('#c0392b').opacity(0.16).text(DEMO, 0, 440, { width: W, align: 'center', lineBreak: false }).restore().opacity(1);
      doc.rect(M, 84, CW, 22).fill('#fdecea'); doc.font('b').fontSize(11).fillColor('#c0392b').text(DEMO + '  ·  ' + t.demo, M, 89, { width: CW, align: 'center', features: RTL ? ['rtla'] : [], lineBreak: false });
    }
    y = 120;
    const st = t.st[b.status] || b.status, myNo = nos ? nos[i] : (all.length === 1 ? b.ticketNo : null);
    row([[t.booking, b.bookingNo, false, true], [t.ticket, myNo || (b.ticketNo && all.length > 1 ? b.ticketNo : '-'), false, true], [t.status, p.cancelled ? t.cancelled : st, true]]);
    if (b.pnr) row([[t.pnr, b.pnr, false, true]]);
    rule();
    // passenger
    lbl(t.pax + ' ' + (i + 1) + ' ' + t.of + ' ' + all.length + (p.type && t.type[p.type] ? ' · ' + t.type[p.type] : ''), M, y, CW, { bold: true, size: 11, color: '#0c2340' }); y += 18;
    row([[t.name, (p.lastName + ' ' + p.firstName).toUpperCase(), false, true], [t.doc, p.document || '-']], 40); rule();
    // flights (outbound, return); connecting flights show their stop count
    const leg = (title, from, to, dep, arr, nums) => { lbl(title, M, y, CW, { bold: true, size: 11, color: '#0c2340' }); y += 18;
      row([[t.from, city(from || '-') + ' (' + (from || '-') + ')', true, true], [t.to, city(to || '-') + ' (' + (to || '-') + ')', true, true]]);
      row([[t.dep, when(dep)], [t.arr, arr ? when(arr) : '-'], [t.flight, nums || '-']]); };
    const outNums = [].concat(it.flightNumbers || []).join(' / ');
    leg(t.out, it.from, it.to, it.departureAt || b.departureAt, it.arrivalAt, outNums);
    if (it.returnDepartureAt) leg(t.back, it.to, it.from, it.returnDepartureAt, null, [].concat(it.returnFlightNumbers || []).join(' / ') || null);
    row([[t.airline, [].concat(it.carriers || []).join(' / ') || '-'], [t.cabin, (t.cabins[it.cabin] || it.cabin || '-'), true], [t.stops, it.stops ? it.stops + ' ' + t.stopN : t.direct, true], [t.baggage, it.baggage || t.notProvided, !it.baggage]]);
    rule();
    if (withPrice) {
      lbl(t.price, M, y, CW, { bold: true, size: 11, color: '#0c2340' }); y += 18;
      const fx = b.fx && b.fx.status === 'ok' ? b.fx : null;
      row([[t.total + ' (' + t.toman + ')', money(b.totalToman), false, true], [t.total + ' (' + t.iqd + ')', fx ? money(fx.totalIqd) : '-', false, !!fx]]);
      lbl(fx ? t.rateAt + ' · 1,000 = ' + fx.iqdPerThousandToman + ' IQD · ' + String(fx.at || '').slice(0, 10) : t.noIqd, M, y - 6, CW, { size: 8 }); y += 10; rule();
    }
    // footer: QR (status check without passenger data), contact, issue time, demo mark
    const fy = H - 150;
    if (qrs[i]) { const qx = RTL ? M : W - M - 90; doc.image(qrs[i], qx, fy, { width: 90 }); lbl(t.verify, RTL ? M + 100 : M, fy + 10, CW - 100, { size: 9 }); }
    lbl(t.contact, RTL ? M + 100 : M, fy + 34, CW - 100, { size: 9, bold: true }); val(contact || 'miri-iran-v6.onrender.com', RTL ? M + 100 : M, fy + 47, CW - 100, { size: 9, color: '#333' });
    lbl(t.issued, RTL ? M + 100 : M, fy + 66, CW - 100, { size: 8 }); val(when(issuedAt.toISOString()).replace(' (', ' UTC (').replace(/ \(.*$/, ' UTC'), RTL ? M + 100 : M, fy + 78, CW - 100, { size: 8, color: '#555' });
    if (demo) doc.font('b').fontSize(10).fillColor('#c0392b').text(DEMO, M, H - 46, { width: CW, align: 'center', lineBreak: false });
  }
  doc.end();
  return done;
}
module.exports = { ticketPdf, LANGS: Object.keys(L), DEMO };
