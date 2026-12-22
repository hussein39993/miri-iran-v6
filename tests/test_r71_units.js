'use strict';
// R7.1 unit tests: VPN plan validation, WhatsApp number + prepared message, event e-mail templates, hotel booking document.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { validPlan, normWhatsapp, orderMessage, waLink } = require('../server/vpn/plans');
const { render, T } = require('../server/customers/event-mail');
const { hotelVoucherPdf } = require('../server/tickets/hotel-voucher');
const plan = { plan_no: 'VP-0007', name_ar: 'باقة ذهبية', name_fa: 'بسته طلایی', name_en: 'Gold', data_gb: 120, months: 3, price_iqd: '27000', price_toman: '1600000' };

test('WhatsApp number: international format only; Arabic/Persian digits and spaces accepted', () => {
  assert.equal(normWhatsapp('+964 770 123 4567'), '+9647701234567'); assert.equal(normWhatsapp('00989121234567'), '+989121234567');
  assert.equal(normWhatsapp('+۹۸۹۱۲۱۲۳۴۵۶۷'), '+989121234567'); assert.equal(normWhatsapp(''), null);
  for (const b of ['07701234567', '+0770', '+1234567', 'abc', '+9647701234567890', 12345]) assert.throws(() => normWhatsapp(b), /check/i, String(b));
});
test('prepared WhatsApp message carries name, number, GB, months and both prices in each language', () => {
  for (const [l, name] of [['ar', 'باقة ذهبية'], ['fa', 'بسته طلایی'], ['en', 'Gold']]) { const m = orderMessage(plan, l); for (const x of [name, 'VP-0007', '120', '3', '27,000', '1,600,000']) assert.ok(m.includes(x), l + ' ' + x); }
  const u = new URL(waLink('+9647701234567', 'a b&c=d')); assert.equal(u.host, 'wa.me'); assert.equal(u.pathname, '/9647701234567'); assert.equal(u.searchParams.get('text'), 'a b&c=d');
  assert.equal(waLink(null, 'x'), null);
});
test('plan validation: required fields, limits, no unknown fields, control characters stripped', () => {
  const ok = validPlan({ nameAr: 'باقة', nameFa: 'بسته', nameEn: ' Plan\u0007 ', dataGb: 10, months: 1, priceIqd: 5000, priceToman: 300000 });
  assert.equal(ok.nameEn, 'Plan'); assert.equal(ok.active, false); assert.equal(ok.sortOrder, 100);
  for (const bad of [{ dataGb: 0 }, { months: 37 }, { priceIqd: 1.5 }, { priceToman: -1 }, { nameAr: 'x' }, { paid: true }, { active: 'yes' }, { id: 'not-a-uuid' }])
    assert.throws(() => validPlan({ nameAr: 'باقة', nameFa: 'بسته', nameEn: 'Plan', dataGb: 10, months: 1, priceIqd: 5000, priceToman: 300000, ...bad }), /check/i, JSON.stringify(bad));
});
test('event e-mail templates exist in Arabic, Persian and English and say when it is a test', () => {
  for (const k of ['wallet_credited', 'wallet_refund', 'booking_ticketed', 'booking_cancelled']) for (const l of ['ar', 'fa', 'en']) {
    const m = render(k, l, { amount: '1,000', balance: '5,000', no: 'BK-ABCDEFGH' }, true); assert.ok(m.subject.length > 3 && !/\{\w+\}/.test(m.subject + m.body), k + ' ' + l); assert.ok(T[k][l]); }
  assert.ok(/تجريبية/.test(render('booking_ticketed', 'ar', { no: 'BK-1', amount: '1' }, true).body)); assert.ok(!/Test environment/.test(render('booking_ticketed', 'en', { no: 'BK-1', amount: '1' }, false).body));
});
test('hotel booking document is a PDF in each language', async () => {
  for (const lang of ['ar', 'fa', 'en']) {
    const pdf = await hotelVoucherPdf({ requestNo: 'HR-ABCDEFGH', status: 'confirmed_offline', checkIn: '2027-01-10', checkOut: '2027-01-13', guests: 2, rooms: 1, nights: 3, quotedIqd: '270000', quotedToman: '15000000',
      city: 'mashhad', stars: 4, address: 'Imam Reza St.', name: { ar: 'فندق', fa: 'هتل', en: 'Hotel' }, room: 'double', roomName: { ar: 'غرفة', fa: 'اتاق', en: 'Room' } }, { lang });
    assert.equal(pdf.slice(0, 4).toString(), '%PDF'); assert.ok(pdf.length > 5000);
  }
});
