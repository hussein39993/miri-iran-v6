'use strict';
// R7.2 saved passengers ("my travellers"). A customer may keep up to 20 travellers to fill booking forms faster.
//  * saved only with an explicit consent flag from the customer (consent_at is stored);
//  * every personal field is encrypted (AES-256-GCM, BOOKING_PII_KEY, row id as additional data): the database holds no readable data;
//  * strictly per account: every query is filtered by the signed-in customer's id; another customer's id answers "not found";
//  * never a passport image (there is no field for one);
//  * deleting removes only the saved row: bookings keep their own encrypted passenger copies, so history is unchanged;
//  * the passport and the age are checked again by the booking validation at every booking (a saved row is never trusted as valid).
const crypto = require('crypto');
const { AppError } = require('../errors');
const { writeAudit } = require('../customers/audit');
const { isCountry } = require('../geo/countries');
const { parseDate } = require('./validate');
const MAX = 20, NAME_RE = /^[\p{L}][\p{L}\p{M} '’-]{0,59}$/u, DOC_RE = /^[A-Z0-9]{5,20}$/, ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEYS = ['firstName', 'lastName', 'birthDate', 'gender', 'nationality', 'documentCountry', 'documentNumber', 'documentExpiry', 'nationalId'];
const bad = f => { throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid.', f); };

function clean(p, nowMs) {
  const e = {}; if (!p || typeof p !== 'object' || Array.isArray(p)) bad({ passenger: 'invalid' });
  for (const k of Object.keys(p)) if (!KEYS.includes(k)) e[k] = 'unknown field';
  const o = {}, str = k => (typeof p[k] === 'string' ? p[k].trim() : p[k] == null ? '' : null);
  for (const k of ['firstName', 'lastName']) { const v = str(k); if (v === null || !NAME_RE.test(v)) e[k] = 'invalid'; else o[k] = v; }
  const b = str('birthDate'); if (b === null || parseDate(b) === null || parseDate(b) > nowMs || parseDate(b) < Date.UTC(1900, 0, 1)) e.birthDate = 'invalid'; else o.birthDate = b;
  if (!['MALE', 'FEMALE'].includes(p.gender)) e.gender = 'invalid'; else o.gender = p.gender;
  const n = String(p.nationality || '').toUpperCase(); if (!isCountry(n)) e.nationality = 'invalid'; else o.nationality = n;
  const dc = String(p.documentCountry || '').toUpperCase(); if (dc) { if (!isCountry(dc)) e.documentCountry = 'invalid'; else o.documentCountry = dc; }
  const dn = String(p.documentNumber || '').trim().toUpperCase(); if (dn) { if (!DOC_RE.test(dn)) e.documentNumber = 'invalid'; else o.documentNumber = dn; }
  const de = str('documentExpiry'); if (de) { if (de === null || parseDate(de) === null) e.documentExpiry = 'invalid'; else o.documentExpiry = de; }
  const ni = String(p.nationalId || '').trim(); if (ni) { if (!/^[0-9]{10}$/.test(ni)) e.nationalId = 'invalid'; else o.nationalId = ni; }
  if (Object.keys(e).length) bad(e); return o;
}

function createSavedPassengers({ db, cipher, now = () => new Date() }) {
  const aad = id => id + ':saved-passenger';
  const out = r => { let d; try { d = JSON.parse(cipher.decrypt(r.data_enc, aad(r.id))); } catch (_) { return null; } return { id: r.id, ...d, consentAt: new Date(r.consent_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString() }; };
  const audit = (c, cid, action, id, ctx) => writeAudit(c, { actorType: 'customer', actorId: cid, action, entityType: 'saved_passenger', entityId: id, ipHash: (ctx && ctx.ipHash) || null, meta: {} }, now);
  async function list(cid) { const r = await db.query('SELECT id::text, data_enc, consent_at, updated_at FROM saved_passengers WHERE customer_id = $1 ORDER BY created_at LIMIT $2', [cid, MAX]); return r.rows.map(out).filter(Boolean); }
  async function create(cid, body, ctx) {
    if (!body || body.consent !== true) throw new AppError(422, 'CONSENT_REQUIRED', 'Saving a traveller needs your explicit consent.', { consent: 'must be true' });
    const p = clean(body.passenger, now().getTime());
    return db.tx(async c => {
      await c.query('SELECT id FROM customers WHERE id = $1 FOR UPDATE', [cid]);   // one writer per customer: the limit cannot be passed by racing requests
      const n = Number((await c.query('SELECT count(*)::int AS n FROM saved_passengers WHERE customer_id = $1', [cid])).rows[0].n);
      if (n >= MAX) throw new AppError(409, 'SAVED_PASSENGERS_LIMIT', 'You can keep up to ' + MAX + ' travellers. Delete one first.');
      const id = crypto.randomUUID(), t = now();
      const r = await c.query('INSERT INTO saved_passengers (id, customer_id, data_enc, consent_at, created_at, updated_at) VALUES ($1, $2, $3, $4, $4, $4) RETURNING id::text, data_enc, consent_at, updated_at', [id, cid, cipher.encrypt(JSON.stringify(p), aad(id)), t]);
      await audit(c, cid, 'saved_passenger_created', id, ctx); return out(r.rows[0]);
    });
  }
  async function update(cid, id, body, ctx) {
    if (!ID_RE.test(String(id))) throw new AppError(404, 'NOT_FOUND', 'Traveller not found.');
    const p = clean(body && body.passenger, now().getTime());
    return db.tx(async c => {
      const r = await c.query('UPDATE saved_passengers SET data_enc = $3, updated_at = $4 WHERE id = $1 AND customer_id = $2 RETURNING id::text, data_enc, consent_at, updated_at', [id, cid, cipher.encrypt(JSON.stringify(p), aad(id)), now()]);
      if (!r.rowCount) throw new AppError(404, 'NOT_FOUND', 'Traveller not found.');
      await audit(c, cid, 'saved_passenger_updated', id, ctx); return out(r.rows[0]);
    });
  }
  async function remove(cid, id, ctx) {
    if (!ID_RE.test(String(id))) throw new AppError(404, 'NOT_FOUND', 'Traveller not found.');
    return db.tx(async c => {
      const r = await c.query('DELETE FROM saved_passengers WHERE id = $1 AND customer_id = $2', [id, cid]);
      if (!r.rowCount) throw new AppError(404, 'NOT_FOUND', 'Traveller not found.');
      await audit(c, cid, 'saved_passenger_deleted', id, ctx); return { deleted: true };
    });
  }
  return { list, create, update, remove, MAX };
}
module.exports = { createSavedPassengers, clean, MAX };
