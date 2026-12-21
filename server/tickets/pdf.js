'use strict';
// R7.0 e-ticket PDF in Arabic, Persian or English, with or without prices. Built with pdfkit + Vazirmatn (OFL, server/tickets/fonts).
// Right-to-left labels are drawn as pure RTL runs (pdfkit/fontkit shape and order them); values that are left-to-right (codes, digits,
// passport names) are drawn in their own cells, so no line mixes directions. Every sandbox ticket carries a "NOT VALID FOR TRAVEL" mark.
const PDFDocument = require('pdfkit'), path = require('path');
const FONT = path.join(__dirname, 'fonts', 'Vazirmatn-Regular.ttf'), BOLD = path.join(__dirname, 'fonts', 'Vazirmatn-Bold.ttf');
const L = {
  ar: { rtl: true, title: 'تذكرة طيران إلكترونية', booking: 'رقم الحجز', ticket: 'رقم التذكرة', status: 'الحالة', route: 'المسار', from: 'من', to: 'إلى', dep: 'الإقلاع', arr: 'الوصول', ret: 'العودة',
    flight: 'الرحلة', cabin: 'الدرجة', baggage: 'الأمتعة', pax: 'المسافرون', name: 'الاسم', doc: 'الوثيقة', price: 'السعر', fare: 'سعر التذاكر', fee: 'رسوم الخدمة', total: 'المجموع', toman: 'تومان',
    issued: 'تاريخ الإصدار', sandbox: 'نسخة تجريبية - غير صالحة للسفر', cancelled: 'ملغى', st: { ticketed: 'صادرة', cancelled: 'ملغاة', partially_cancelled: 'ملغاة جزئياً', completed: 'مكتملة' } },
  fa: { rtl: true, title: 'بلیت الکترونیکی هواپیما', booking: 'شماره رزرو', ticket: 'شماره بلیت', status: 'وضعیت', route: 'مسیر', from: 'مبدأ', to: 'مقصد', dep: 'حرکت', arr: 'رسیدن', ret: 'برگشت',
    flight: 'پرواز', cabin: 'کلاس', baggage: 'بار', pax: 'مسافران', name: 'نام', doc: 'مدرک', price: 'قیمت', fare: 'قیمت بلیت', fee: 'کارمزد خدمات', total: 'مجموع', toman: 'تومان',
    issued: 'تاریخ صدور', sandbox: 'نسخه آزمایشی - برای سفر معتبر نیست', cancelled: 'لغو شده', st: { ticketed: 'صادر شده', cancelled: 'لغو شده', partially_cancelled: 'لغو جزئی', completed: 'انجام شده' } },
  en: { rtl: false, title: 'Electronic flight ticket', booking: 'Booking no.', ticket: 'Ticket no.', status: 'Status', route: 'Route', from: 'From', to: 'To', dep: 'Departure', arr: 'Arrival', ret: 'Return',
    flight: 'Flight', cabin: 'Cabin', baggage: 'Baggage', pax: 'Passengers', name: 'Name', doc: 'Document', price: 'Price', fare: 'Fare', fee: 'Service fee', total: 'Total', toman: 'toman',
    issued: 'Issued', sandbox: 'TEST COPY - NOT VALID FOR TRAVEL', cancelled: 'cancelled', st: { ticketed: 'Issued', cancelled: 'Cancelled', partially_cancelled: 'Partly cancelled', completed: 'Completed' } }
};
const CITY = { THR: ['طهران - مهرآباد', 'تهران - مهرآباد', 'Tehran Mehrabad'], IKA: ['طهران - الإمام', 'تهران - امام', 'Tehran Imam'], MHD: ['مشهد', 'مشهد', 'Mashhad'], SYZ: ['شيراز', 'شیراز', 'Shiraz'],
  IFN: ['أصفهان', 'اصفهان', 'Isfahan'], TBZ: ['تبريز', 'تبریز', 'Tabriz'], KIH: ['كيش', 'کیش', 'Kish'], AWZ: ['الأهواز', 'اهواز', 'Ahvaz'], KSH: ['كرمانشاه', 'کرمانشاه', 'Kermanshah'],
  NJF: ['النجف', 'نجف', 'Najaf'], BGW: ['بغداد', 'بغداد', 'Baghdad'], BSR: ['البصرة', 'بصره', 'Basra'], EBL: ['أربيل', 'اربیل', 'Erbil'] };
const money = n => Number(n || 0).toLocaleString('en-US');
const when = iso => iso ? String(iso).slice(0, 16).replace('T', ' ') : '-';
function ticketPdf(b, { lang = 'en', withPrice = true, issuedAt = new Date() } = {}) {
  const t = L[lang] || L.en, li = { ar: 0, fa: 1, en: 2 }[lang] ?? 2, city = c => (CITY[c] || [c, c, c])[li];
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: 'Miri Iran ticket ' + b.bookingNo, Author: 'Miri Iran' } });
  doc.registerFont('r', FONT); doc.registerFont('b', BOLD);
  const chunks = []; doc.on('data', c => chunks.push(c));
  const done = new Promise(r => doc.on('end', () => r(Buffer.concat(chunks))));
  const W = doc.page.width, M = 40, CW = W - 2 * M, RTL = t.rtl;
  const lbl = (s, x, y, w, o = {}) => doc.font(o.bold ? 'b' : 'r').fontSize(o.size || 10).fillColor(o.color || '#555').text(s, x, y, { width: w, align: RTL ? 'right' : 'left', features: RTL ? ['rtla'] : [], lineBreak: false });
  const val = (s, x, y, w, o = {}) => doc.font(o.bold ? 'b' : 'r').fontSize(o.size || 12).fillColor(o.color || '#111').text(String(s), x, y, { width: w, align: RTL ? 'right' : 'left', lineBreak: false });
  const rtlText = (s, x, y, w, o = {}) => doc.font(o.bold ? 'b' : 'r').fontSize(o.size || 12).fillColor(o.color || '#111').text(s, x, y, { width: w, align: RTL ? 'right' : 'left', features: RTL ? ['rtla'] : [], lineBreak: false });
  // cell positions mirror for RTL
  const col = (i, n) => { const w = CW / n, x = RTL ? M + CW - (i + 1) * w : M + i * w; return { x: x + 4, w: w - 8 }; };
  // header band
  doc.rect(0, 0, W, 70).fill('#0f4c5c');
  doc.font('b').fontSize(20).fillColor('#ffffff').text('Miri Iran', M, 22, { width: CW, align: RTL ? 'left' : 'right', lineBreak: false });
  doc.font('b').fontSize(18).fillColor('#ffffff').text(t.title, M, 24, { width: CW, align: RTL ? 'right' : 'left', features: RTL ? ['rtla'] : [], lineBreak: false });
  // test-copy mark (always: every booking on this platform is sandbox until a provider is approved)
  doc.save().rotate(-30, { origin: [W / 2, 430] }).font('b').fontSize(34).fillColor('#c0392b').opacity(0.18).text(t.sandbox, 0, 400, { width: W, align: 'center', features: RTL ? ['rtla'] : [], lineBreak: false }).restore().opacity(1);
  let y = 90;
  const row = (cells, h = 40) => { cells.forEach((c, i) => { const p = col(i, cells.length); lbl(c[0], p.x, y, p.w); (c[2] ? rtlText : val)(c[1], p.x, y + 14, p.w, { bold: !!c[3] }); }); y += h; };
  const st = (t.st[b.status] || b.status);
  row([[t.booking, b.bookingNo, false, true], [t.ticket, b.ticketNo || '-', false, true], [t.status, st, true]]);
  doc.moveTo(M, y - 6).lineTo(W - M, y - 6).strokeColor('#dddddd').stroke();
  const it = b.itinerary || {};
  row([[t.from, city(it.from || '-'), true, true], [t.to, city(it.to || '-'), true, true], [t.route, (it.from || '-') + ' - ' + (it.to || '-')]]);
  row([[t.dep, when(it.departureAt || b.departureAt)], [t.arr, when(it.arrivalAt)], [t.ret, it.returnDepartureAt ? when(it.returnDepartureAt) : '-']]);
  row([[t.flight, [].concat(it.carriers || []).join('/') + ' ' + [].concat(it.flightNumbers || []).join(' / ')], [t.cabin, it.cabin || '-'], [t.baggage, it.baggage || '-']]);
  doc.moveTo(M, y - 6).lineTo(W - M, y - 6).strokeColor('#dddddd').stroke();
  lbl(t.pax, M, y, CW, { bold: true, size: 12, color: '#0f4c5c' }); y += 22;
  for (const p of b.passengers || []) {
    const c1 = col(0, 3), c2 = col(1, 3), c3 = col(2, 3);
    val((p.firstName + ' ' + p.lastName).toUpperCase(), c1.x, y, c1.w, { bold: true }); val(p.document || '-', c2.x, y, c2.w);
    if (p.cancelled) rtlText(t.cancelled, c3.x, y, c3.w, { color: '#c0392b' }); y += 20;
  }
  y += 10;
  if (withPrice) {
    doc.moveTo(M, y - 6).lineTo(W - M, y - 6).strokeColor('#dddddd').stroke();
    row([[t.fare, money(b.fareToman)], [t.fee, money(b.platformFeeToman)], [t.total, money(b.totalToman), false, true]]);
    lbl(t.toman, M, y - 6, CW, { size: 9 });
  }
  y = Math.max(y + 10, 700);
  lbl(t.issued, M, y, CW, { size: 9 }); val(when(issuedAt.toISOString()) + ' UTC', M, y + 12, CW, { size: 9, color: '#555' });
  lbl(t.sandbox, M, y + 34, CW, { size: 10, bold: true, color: '#c0392b' });
  doc.end();
  return done;
}
module.exports = { ticketPdf, LANGS: Object.keys(L) };
