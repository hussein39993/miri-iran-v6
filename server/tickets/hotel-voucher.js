'use strict';
// R7.1 hotel booking document (voucher) in Arabic, Persian or English, built like the flight e-ticket (pdfkit + Vazirmatn, no mixed-direction lines).
// Issued only for a request the team confirmed. Hotels are ASSISTED (no supplier contract yet): the document always says so and carries a test mark.
const PDFDocument = require('pdfkit'), path = require('path');
const FONT = path.join(__dirname, 'fonts', 'Vazirmatn-Regular.ttf'), BOLD = path.join(__dirname, 'fonts', 'Vazirmatn-Bold.ttf');
const L = {
  ar: { rtl: true, title: 'تأكيد حجز فندق', no: 'رقم الطلب', status: 'الحالة', hotel: 'الفندق', city: 'المدينة', stars: 'النجوم', room: 'الغرفة', in: 'الوصول', out: 'المغادرة',
    nights: 'الليالي', guests: 'النزلاء', rooms: 'الغرف', price: 'السعر التقديري', iqd: 'دينار عراقي', toman: 'تومان', address: 'العنوان', issued: 'تاريخ الإصدار',
    note: 'حجز بمساعدة فريق Miri Iran. الدفع يتم مباشرة مع الفريق، وليس عبر المحفظة.', mark: 'نسخة تجريبية - لا يُعتمد بها لدى الفندق', st: { confirmed_offline: 'مؤكد' } },
  fa: { rtl: true, title: 'تأیید رزرو هتل', no: 'شماره درخواست', status: 'وضعیت', hotel: 'هتل', city: 'شهر', stars: 'ستاره', room: 'اتاق', in: 'ورود', out: 'خروج',
    nights: 'شب', guests: 'مهمانان', rooms: 'اتاق‌ها', price: 'قیمت تقریبی', iqd: 'دینار عراق', toman: 'تومان', address: 'نشانی', issued: 'تاریخ صدور',
    note: 'رزرو با کمک تیم Miri Iran. پرداخت مستقیماً با تیم انجام می‌شود، نه از کیف پول.', mark: 'نسخه آزمایشی - نزد هتل معتبر نیست', st: { confirmed_offline: 'تأیید شده' } },
  en: { rtl: false, title: 'Hotel booking confirmation', no: 'Request no.', status: 'Status', hotel: 'Hotel', city: 'City', stars: 'Stars', room: 'Room', in: 'Check-in', out: 'Check-out',
    nights: 'Nights', guests: 'Guests', rooms: 'Rooms', price: 'Estimated price', iqd: 'IQD', toman: 'Toman', address: 'Address', issued: 'Issued',
    note: 'Booked with the help of the Miri Iran team. Payment is made directly with the team, not from the wallet.', mark: 'TEST COPY - NOT VALID AT THE HOTEL', st: { confirmed_offline: 'Confirmed' } }
};
const CITY = { mashhad: ['مشهد', 'مشهد', 'Mashhad'], tehran: ['طهران', 'تهران', 'Tehran'], qom: ['قم', 'قم', 'Qom'], isfahan: ['أصفهان', 'اصفهان', 'Isfahan'], shiraz: ['شيراز', 'شیراز', 'Shiraz'],
  tabriz: ['تبريز', 'تبریز', 'Tabriz'], kish: ['كيش', 'کیش', 'Kish'], karbala: ['كربلاء', 'کربلا', 'Karbala'], najaf: ['النجف', 'نجف', 'Najaf'], baghdad: ['بغداد', 'بغداد', 'Baghdad'], other: ['أخرى', 'دیگر', 'Other'] };
const money = n => n == null ? '-' : Number(n).toLocaleString('en-US');
function hotelVoucherPdf(q, { lang = 'en', issuedAt = new Date() } = {}) {
  const t = L[lang] || L.en, li = { ar: 0, fa: 1, en: 2 }[lang] ?? 2;
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: 'Miri Iran hotel ' + q.requestNo, Author: 'Miri Iran' } });
  doc.registerFont('r', FONT); doc.registerFont('b', BOLD);
  const chunks = []; doc.on('data', c => chunks.push(c)); const done = new Promise(r => doc.on('end', () => r(Buffer.concat(chunks))));
  const W = doc.page.width, M = 40, CW = W - 2 * M, RTL = t.rtl, F = RTL ? ['rtla'] : [];
  const col = (i, n) => { const w = CW / n, x = RTL ? M + CW - (i + 1) * w : M + i * w; return { x: x + 4, w: w - 8 }; };
  const lbl = (s, x, y, w) => doc.font('r').fontSize(10).fillColor('#555').text(s, x, y, { width: w, align: RTL ? 'right' : 'left', features: F, lineBreak: false });
  const val = (s, x, y, w, o = {}) => doc.font(o.bold ? 'b' : 'r').fontSize(12).fillColor('#111').text(String(s), x, y, { width: w, align: RTL ? 'right' : 'left', features: o.rtl && RTL ? F : [], lineBreak: false });
  doc.rect(0, 0, W, 70).fill('#0f4c5c');
  doc.font('b').fontSize(20).fillColor('#fff').text('Miri Iran', M, 22, { width: CW, align: RTL ? 'left' : 'right', lineBreak: false });
  doc.font('b').fontSize(18).fillColor('#fff').text(t.title, M, 24, { width: CW, align: RTL ? 'right' : 'left', features: F, lineBreak: false });
  doc.save().rotate(-30, { origin: [W / 2, 430] }).font('b').fontSize(30).fillColor('#c0392b').opacity(0.16).text(t.mark, 0, 400, { width: W, align: 'center', features: F, lineBreak: false }).restore().opacity(1);
  let y = 92;
  const row = cells => { cells.forEach((c, i) => { const p = col(i, cells.length); lbl(c[0], p.x, y, p.w); val(c[1], p.x, y + 14, p.w, { rtl: c[2], bold: c[3] }); }); y += 42; };
  const line = () => doc.moveTo(M, y - 8).lineTo(W - M, y - 8).strokeColor('#ddd').stroke();
  row([[t.no, q.requestNo, false, true], [t.status, t.st[q.status] || q.status, true], [t.issued, issuedAt.toISOString().slice(0, 10)]]); line();
  row([[t.hotel, q.name[lang] || q.name.en, true, true], [t.city, (CITY[q.city] || [q.city, q.city, q.city])[li], true], [t.stars, (q.stars || '-') + ' / 5']]);
  row([[t.room, q.roomName ? (q.roomName[lang] || q.roomName.en) : q.room, true], [t.in, q.checkIn], [t.out, q.checkOut]]);
  row([[t.nights, q.nights], [t.guests, q.guests], [t.rooms, q.rooms || 1]]); line();
  row([[t.price + ' (' + t.iqd + ')', money(q.quotedIqd), false, true], [t.price + ' (' + t.toman + ')', money(q.quotedToman), false, true]]);
  if (q.address) { lbl(t.address, M, y, CW); y += 14; doc.font('r').fontSize(11).fillColor('#111').text(q.address, M, y, { width: CW, align: RTL ? 'right' : 'left', features: F }); y = doc.y + 16; }
  doc.font('r').fontSize(10).fillColor('#6b4d12').text(t.note, M, y + 10, { width: CW, align: RTL ? 'right' : 'left', features: F });
  doc.end(); return done;
}
module.exports = { hotelVoucherPdf };
