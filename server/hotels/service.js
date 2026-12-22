'use strict';
// R6.6 hotel catalogue + ASSISTED booking requests. No provider is contracted yet, so nothing here charges, reserves or confirms
// with a hotel automatically: a request records what the customer wants; staff contact the customer and update the status.
const crypto = require('crypto');
const { AppError } = require('../errors');
const { writeAudit } = require('../customers/audit');
const { notify } = require('../notify');
const CITIES = ['mashhad', 'tehran', 'qom', 'isfahan', 'shiraz', 'tabriz', 'kish', 'karbala', 'najaf', 'baghdad', 'other'];
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', reqNo = () => 'HR-' + Array.from(crypto.randomBytes(8)).map(b => ALPHA[b % 32]).join('');
const COUNTRY_OF = { karbala: 'IQ', najaf: 'IQ', baghdad: 'IQ', other: null };
// R7.1 optional hotel details: images must be https URLs (shown as <img src>), coordinates both or none
function details(b) {
  const out = {};
  if ('country' in b) { if (b.country !== null && !['IR', 'IQ'].includes(b.country)) throw bad('Country IR or IQ.', 'country'); out.country = b.country; }
  if ('latitude' in b || 'longitude' in b) {
    const ok = (v, m) => v === null || (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= m);
    if (!ok(b.latitude, 90) || !ok(b.longitude, 180) || ((b.latitude === null) !== (b.longitude === null))) throw bad('Latitude and longitude together (or both empty).', 'latitude');
    out.latitude = b.latitude; out.longitude = b.longitude;
  }
  if ('imageUrls' in b) {
    if (!Array.isArray(b.imageUrls) || b.imageUrls.length > 6) throw bad('Up to 6 image links.', 'imageUrls');
    out.imageUrls = b.imageUrls.map(u => { let x; try { x = new URL(String(u)); } catch (_) { throw bad('Image links must be full https:// addresses.', 'imageUrls'); }
      if (x.protocol !== 'https:' || x.username || x.password || String(u).length > 500) throw bad('Image links must be full https:// addresses.', 'imageUrls'); return x.href; });
  }
  for (const [k, c] of [['descriptionAr', 'description_ar'], ['descriptionFa', 'description_fa'], ['descriptionEn', 'description_en']]) if (k in b) {
    if (b[k] !== null && b[k] !== '' && !txt(b[k], 1, 800)) throw bad('Description up to 800 characters.', k); out[c] = b[k] ? b[k].trim() : null; }
  return out;
}
const STATUS_FLOW = { new: ['contacting', 'confirmed_offline', 'declined', 'cancelled'], contacting: ['confirmed_offline', 'declined', 'cancelled'], confirmed_offline: ['cancelled'], declined: [], cancelled: [] };
const txt = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
const price = v => v === null || v === undefined || (Number.isSafeInteger(v) && v >= 1 && v <= 1e9);
const bad = (msg, field) => new AppError(400, 'VALIDATION', msg, { [field]: 'invalid' });
const isoDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

// R7.2 room occupancy: [{ adults 1-6, childAges [0-17] up to 4 }], 1 to 5 rooms. A child under 2 sleeps in a cot and takes no bed,
// every other guest takes one of the room's places (capacity). Nothing here is a real availability check: the hotels are test data.
function occupancyOf(o) {
  if (!Array.isArray(o) || o.length < 1 || o.length > 5) throw bad('Rooms 1-5.', 'occupancy');
  return o.map((r, i) => {
    if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).some(k => !['adults', 'childAges'].includes(k))) throw bad('Invalid room ' + (i + 1) + '.', 'occupancy[' + i + ']');
    if (!Number.isInteger(r.adults) || r.adults < 1 || r.adults > 6) throw bad('Adults per room 1-6.', 'occupancy[' + i + '].adults');
    const ages = r.childAges === undefined ? [] : r.childAges;
    if (!Array.isArray(ages) || ages.length > 4 || ages.some(a => !Number.isInteger(a) || a < 0 || a > 17)) throw bad('Up to 4 children per room, each aged 0-17.', 'occupancy[' + i + '].childAges');
    return { adults: r.adults, childAges: ages.slice() };
  });
}
const bedsOf = r => r.adults + r.childAges.filter(a => a >= 2).length;
function createHotelService({ db, now = () => new Date() }) {
  const audit = (c, actorType, actorId, action, entityId, meta, ctx = {}) => writeAudit(c, { actorType, actorId, action, entityType: 'hotel', entityId, ipHash: ctx.ipHash || null, meta }, now);
  async function catalogue() {   // public: active hotels with their active rooms only
    const hotels = (await db.query("SELECT id, slug, city, stars, name_ar, name_fa, name_en, address, country, latitude::float8 AS lat, longitude::float8 AS lng, image_urls, description_ar, description_fa, description_en FROM hotels WHERE active ORDER BY city, stars DESC, name_en")).rows;
    const rooms = (await db.query('SELECT r.hotel_id, r.code, r.name_ar, r.name_fa, r.name_en, r.capacity, r.price_iqd, r.price_toman FROM hotel_rooms r JOIN hotels h ON h.id = r.hotel_id WHERE h.active AND r.active ORDER BY r.capacity, r.code')).rows;
    return { mode: 'assisted', payment: false, hotels: hotels.map(h => ({ slug: h.slug, city: h.city, country: h.country || COUNTRY_OF[h.city] || (h.city === 'other' ? null : 'IR'), stars: h.stars, name: { ar: h.name_ar, fa: h.name_fa, en: h.name_en }, address: h.address,
      location: h.lat == null ? null : { lat: h.lat, lng: h.lng }, images: h.image_urls || [], description: { ar: h.description_ar, fa: h.description_fa, en: h.description_en },
      rooms: rooms.filter(r => r.hotel_id === h.id).map(r => ({ code: r.code, name: { ar: r.name_ar, fa: r.name_fa, en: r.name_en }, capacity: r.capacity, priceIqd: r.price_iqd == null ? null : Number(r.price_iqd), priceToman: r.price_toman == null ? null : Number(r.price_toman) })) })) };
  }
  async function adminList() {
    const hotels = (await db.query('SELECT id, slug, city, stars, name_ar, name_fa, name_en, address, active, updated_by, updated_at, country, latitude::float8 AS latitude, longitude::float8 AS longitude, image_urls, description_ar, description_fa, description_en FROM hotels ORDER BY created_at')).rows;
    const rooms = (await db.query('SELECT id, hotel_id, code, name_ar, name_fa, name_en, capacity, price_iqd::text, price_toman::text, active FROM hotel_rooms ORDER BY code')).rows;
    return { hotels: hotels.map(h => ({ ...h, rooms: rooms.filter(r => r.hotel_id === h.id) })) };
  }
  async function upsertHotel(actor, b, ctx) {
    if (!b || typeof b !== 'object' || !/^[a-z0-9][a-z0-9-]{2,59}$/.test(b.slug || '')) throw bad('slug: 3-60 characters a-z, 0-9, -', 'slug');
    if (!CITIES.includes(b.city)) throw bad('Unknown city.', 'city');
    if (!Number.isInteger(b.stars) || b.stars < 1 || b.stars > 5) throw bad('Stars 1-5.', 'stars');
    for (const k of ['nameAr', 'nameFa', 'nameEn']) if (!txt(b[k], 2, 120)) throw bad('Hotel name required in Arabic, Persian and English.', k);
    if (b.address != null && !txt(b.address, 0, 300)) throw bad('Address too long.', 'address');
    if (typeof b.active !== 'boolean') throw bad('active must be true or false.', 'active');
    const extra = details(b);
    return db.tx(async c => {
      const r = (await c.query(`INSERT INTO hotels (slug, city, stars, name_ar, name_fa, name_en, address, active, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (slug) DO UPDATE SET city = EXCLUDED.city, stars = EXCLUDED.stars, name_ar = EXCLUDED.name_ar, name_fa = EXCLUDED.name_fa, name_en = EXCLUDED.name_en, address = EXCLUDED.address, active = EXCLUDED.active, updated_by = EXCLUDED.updated_by, updated_at = now()
        RETURNING id, slug, active`, [b.slug, b.city, b.stars, b.nameAr.trim(), b.nameFa.trim(), b.nameEn.trim(), b.address ? b.address.trim() : null, b.active, actor.actorId])).rows[0];
      // optional details: only the fields that were sent change (older admin forms keep working)
      if (!('country' in extra)) extra.country = COUNTRY_OF[b.city] !== undefined ? COUNTRY_OF[b.city] : 'IR';
      const cols = { country: 'country', latitude: 'latitude', longitude: 'longitude', imageUrls: 'image_urls', description_ar: 'description_ar', description_fa: 'description_fa', description_en: 'description_en' };
      const keys = Object.keys(extra);
      await c.query('UPDATE hotels SET ' + keys.map((k, i) => cols[k] + ' = $' + (i + 2)).join(', ') + ' WHERE id = $1', [r.id, ...keys.map(k => extra[k])]);
      await audit(c, 'admin', actor.actorId, 'hotel_saved', r.slug, { active: r.active, city: b.city, stars: b.stars, images: extra.imageUrls ? extra.imageUrls.length : undefined, located: 'latitude' in extra ? extra.latitude !== null : undefined }, ctx); return { hotel: r };
    });
  }
  async function upsertRoom(actor, b, ctx) {
    if (!b || typeof b !== 'object' || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(b.code || '')) throw bad('Room code: 2-40 characters a-z, 0-9, -', 'code');
    for (const k of ['nameAr', 'nameFa', 'nameEn']) if (!txt(b[k], 2, 80)) throw bad('Room name required in Arabic, Persian and English.', k);
    if (!Number.isInteger(b.capacity) || b.capacity < 1 || b.capacity > 10) throw bad('Capacity 1-10.', 'capacity');
    if (!price(b.priceIqd) || !price(b.priceToman)) throw bad('Prices must be whole numbers (or empty).', 'price');
    if (typeof b.active !== 'boolean') throw bad('active must be true or false.', 'active');
    return db.tx(async c => {
      const h = (await c.query('SELECT id FROM hotels WHERE slug = $1', [b.hotelSlug])).rows[0]; if (!h) throw new AppError(404, 'NOT_FOUND', 'Hotel not found.');
      const r = (await c.query(`INSERT INTO hotel_rooms (hotel_id, code, name_ar, name_fa, name_en, capacity, price_iqd, price_toman, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (hotel_id, code) DO UPDATE SET name_ar = EXCLUDED.name_ar, name_fa = EXCLUDED.name_fa, name_en = EXCLUDED.name_en, capacity = EXCLUDED.capacity, price_iqd = EXCLUDED.price_iqd, price_toman = EXCLUDED.price_toman, active = EXCLUDED.active, updated_at = now()
        RETURNING id, code, active`, [h.id, b.code, b.nameAr.trim(), b.nameFa.trim(), b.nameEn.trim(), b.capacity, b.priceIqd ?? null, b.priceToman ?? null, b.active])).rows[0];
      await audit(c, 'admin', actor.actorId, 'hotel_room_saved', b.hotelSlug + '/' + r.code, { capacity: b.capacity, priceIqd: b.priceIqd ?? null, priceToman: b.priceToman ?? null, active: b.active }, ctx); return { room: r };
    });
  }
  // Customer: one request per (customer, Idempotency-Key). Dates must be in the future and at most 60 nights.
  async function createRequest(customerId, idemKey, b, ctx = {}) {
    if (typeof idemKey !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(idemKey)) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (8-100 letters, digits, - or _).');
    if (!b || typeof b !== 'object') throw bad('Invalid request.', 'body');
    if (!isoDate(b.checkIn) || !isoDate(b.checkOut)) throw bad('Dates must be YYYY-MM-DD.', 'dates');
    const ci = Date.parse(b.checkIn + 'T00:00:00Z'), co = Date.parse(b.checkOut + 'T00:00:00Z'), today = Date.parse(now().toISOString().slice(0, 10) + 'T00:00:00Z'), nights = Math.round((co - ci) / 86400000);
    if (ci < today || nights < 1 || nights > 60 || ci > today + 400 * 86400000) throw bad('Check-in from today, 1-60 nights, within 400 days.', 'dates');
    // R7.2 occupancy: who sleeps in each room (adults + the age of every child). When it is sent, rooms and guests come from it.
    const occ = b.occupancy === undefined || b.occupancy === null ? null : occupancyOf(b.occupancy);
    if (occ) { b.guests = occ.reduce((a, r) => a + r.adults + r.childAges.length, 0); b.rooms = occ.length; }
    if (!Number.isInteger(b.guests) || b.guests < 1 || b.guests > 10) throw bad('Guests 1-10.', 'guests');
    const rooms = b.rooms === undefined ? 1 : b.rooms; if (!Number.isInteger(rooms) || rooms < 1 || rooms > 5) throw bad('Rooms 1-5.', 'rooms');
    if (b.note != null && !txt(b.note, 0, 500)) throw bad('Note too long.', 'note');
    return db.tx(async c => {
      const ex = (await c.query('SELECT request_no, status FROM hotel_requests WHERE customer_id = $1 AND idempotency_key = $2', [customerId, idemKey])).rows[0];
      if (ex) return { requestNo: ex.request_no, status: ex.status, idempotentReplay: true };
      const room = (await c.query('SELECT r.id, r.hotel_id, r.capacity, r.price_iqd, r.price_toman, h.slug FROM hotel_rooms r JOIN hotels h ON h.id = r.hotel_id WHERE h.slug = $1 AND r.code = $2 AND h.active AND r.active', [b.hotelSlug, b.roomCode])).rows[0];
      if (!room) throw new AppError(404, 'NOT_FOUND', 'This hotel room is not available.');
      if (b.guests > room.capacity * rooms) throw bad('Too many guests for this room.', 'guests');
      if (occ) occ.forEach((r, i) => { if (bedsOf(r) > room.capacity) throw bad('Room ' + (i + 1) + ' has more guests than the room holds (' + room.capacity + ').', 'occupancy[' + i + ']'); });
      const no = reqNo(), q = (p) => p == null ? null : Number(p) * nights * rooms;
      const ins = await c.query(`INSERT INTO hotel_requests (request_no, customer_id, hotel_id, room_id, check_in, check_out, guests, nights, quoted_iqd, quoted_toman, customer_note, idempotency_key, rooms${occ ? ', occupancy' : ''})
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13${occ ? ', $14' : ''}) ON CONFLICT (customer_id, idempotency_key) DO NOTHING RETURNING request_no, status`,
        [no, customerId, room.hotel_id, room.id, b.checkIn, b.checkOut, b.guests, nights, q(room.price_iqd), q(room.price_toman), b.note ? b.note.trim() : null, idemKey, rooms].concat(occ ? [JSON.stringify(occ)] : []));
      if (!ins.rowCount) { const w = (await c.query('SELECT request_no, status FROM hotel_requests WHERE customer_id = $1 AND idempotency_key = $2', [customerId, idemKey])).rows[0]; return { requestNo: w.request_no, status: w.status, idempotentReplay: true }; }
      await notify(c, customerId, 'hotel_request_received', { requestNo: no, hotel: room.slug });
      await audit(c, 'customer', customerId, 'hotel_request_created', no, { hotel: room.slug, nights, guests: b.guests, rooms, children: occ ? occ.reduce((a, r) => a + r.childAges.length, 0) : null }, ctx);
      return { requestNo: no, status: 'new', nights, rooms, guests: b.guests, occupancy: occ, quotedIqd: q(room.price_iqd), quotedToman: q(room.price_toman), payment: false, idempotentReplay: false };
    });
  }
  async function myRequests(customerId) {
    return (await db.query(`SELECT q.request_no, q.status, q.check_in::text, q.check_out::text, q.guests, q.rooms, q.occupancy, q.nights, q.quoted_iqd::text, q.quoted_toman::text, q.created_at, h.slug AS hotel, h.name_ar, h.name_fa, h.name_en, r.code AS room
      FROM hotel_requests q JOIN hotels h ON h.id = q.hotel_id JOIN hotel_rooms r ON r.id = q.room_id WHERE q.customer_id = $1 ORDER BY q.created_at DESC LIMIT 50`, [customerId])).rows;
  }
  async function adminRequests({ status } = {}) {
    const args = [], where = status && STATUS_FLOW[status] ? (args.push(status), 'WHERE q.status = $1') : '';
    return (await db.query(`SELECT q.request_no, q.status, q.check_in::text, q.check_out::text, q.guests, q.rooms, q.occupancy, q.nights, q.quoted_iqd::text, q.quoted_toman::text, q.customer_note, q.staff_note, q.handled_by, q.created_at, q.updated_at,
      h.slug AS hotel, h.name_ar, r.code AS room, c.customer_no FROM hotel_requests q JOIN hotels h ON h.id = q.hotel_id JOIN hotel_rooms r ON r.id = q.room_id JOIN customers c ON c.id = q.customer_id ${where} ORDER BY q.created_at DESC LIMIT 200`, args)).rows;
  }
  async function setStatus(actor, b, ctx) {
    if (!b || typeof b.requestNo !== 'string' || !/^HR-[A-Z0-9]{8}$/.test(b.requestNo)) throw bad('requestNo is required.', 'requestNo');
    if (b.staffNote != null && !txt(b.staffNote, 0, 500)) throw bad('Note too long.', 'staffNote');
    return db.tx(async c => {
      const q = (await c.query('SELECT id, request_no, status, customer_id FROM hotel_requests WHERE request_no = $1 FOR UPDATE', [b.requestNo])).rows[0];
      if (!q) throw new AppError(404, 'NOT_FOUND', 'Request not found.');
      if (q.status === b.status) return { requestNo: q.request_no, status: q.status, idempotentReplay: true };
      if (!(STATUS_FLOW[q.status] || []).includes(b.status)) throw new AppError(409, 'INVALID_TRANSITION', 'Cannot change ' + q.status + ' to ' + b.status + '.');
      await c.query('UPDATE hotel_requests SET status = $2, staff_note = COALESCE($3, staff_note), handled_by = $4, updated_at = now() WHERE id = $1', [q.id, b.status, b.staffNote ? b.staffNote.trim() : null, actor.actorId]);
      await notify(c, q.customer_id, 'hotel_request_status', { requestNo: q.request_no, status: b.status });
      await audit(c, 'admin', actor.actorId, 'hotel_request_status', q.request_no, { from: q.status, to: b.status }, ctx);
      return { requestNo: q.request_no, status: b.status, idempotentReplay: false };
    });
  }
  // R7.1 customer cancel (own request only; a confirmed stay is cancelled too and the team is notified to settle offline - no wallet money was taken)
  async function cancelMine(customerId, b, ctx = {}) {
    if (!b || typeof b.requestNo !== 'string' || !/^HR-[A-Z0-9]{8}$/.test(b.requestNo)) throw bad('requestNo is required.', 'requestNo');
    return db.tx(async c => {
      const q = (await c.query('SELECT id, request_no, status FROM hotel_requests WHERE request_no = $1 AND customer_id = $2 FOR UPDATE', [b.requestNo, customerId])).rows[0];
      if (!q) throw new AppError(404, 'NOT_FOUND', 'Request not found.');   // another customer's request looks the same as a missing one
      if (q.status === 'cancelled') return { requestNo: q.request_no, status: 'cancelled', idempotentReplay: true };
      if (!(STATUS_FLOW[q.status] || []).includes('cancelled')) throw new AppError(409, 'INVALID_TRANSITION', 'This request can no longer be cancelled.');
      await c.query("UPDATE hotel_requests SET status = 'cancelled', updated_at = now() WHERE id = $1", [q.id]);
      await notify(c, customerId, 'hotel_request_status', { requestNo: q.request_no, status: 'cancelled' });
      await audit(c, 'customer', customerId, 'hotel_request_cancelled', q.request_no, { from: q.status }, ctx);
      return { requestNo: q.request_no, status: 'cancelled', idempotentReplay: false };
    });
  }
  // R7.1 booking document data (confirmed requests only). customerId null = staff view.
  async function voucherData(requestNo, customerId) {
    if (!/^HR-[A-Z0-9]{8}$/.test(String(requestNo))) throw new AppError(404, 'NOT_FOUND', 'Request not found.');
    const r = (await db.query(`SELECT q.request_no, q.status, q.check_in::text, q.check_out::text, q.guests, q.rooms, q.nights, q.quoted_iqd::text, q.quoted_toman::text, q.customer_id,
      h.city, h.stars, h.name_ar, h.name_fa, h.name_en, h.address, r.code, r.name_ar AS rn_ar, r.name_fa AS rn_fa, r.name_en AS rn_en
      FROM hotel_requests q JOIN hotels h ON h.id = q.hotel_id JOIN hotel_rooms r ON r.id = q.room_id WHERE q.request_no = $1`, [requestNo])).rows[0];
    if (!r || (customerId && r.customer_id !== customerId)) throw new AppError(404, 'NOT_FOUND', 'Request not found.');
    if (r.status !== 'confirmed_offline') throw new AppError(409, 'NOT_CONFIRMED', 'The document is available after the team confirms the booking.');
    return { requestNo: r.request_no, status: r.status, checkIn: r.check_in, checkOut: r.check_out, guests: r.guests, rooms: r.rooms, nights: r.nights, quotedIqd: r.quoted_iqd, quotedToman: r.quoted_toman,
      city: r.city, stars: r.stars, address: r.address, name: { ar: r.name_ar, fa: r.name_fa, en: r.name_en }, room: r.code, roomName: { ar: r.rn_ar, fa: r.rn_fa, en: r.rn_en } };
  }
  return { catalogue, adminList, upsertHotel, upsertRoom, createRequest, myRequests, adminRequests, setStatus, cancelMine, voucherData, CITIES, STATUS_FLOW };
}
module.exports = { createHotelService, occupancyOf, bedsOf };
