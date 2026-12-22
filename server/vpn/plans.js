'use strict';
// R7.1 VPN plans (owner request 2026-12-22): the owner manages plans in the admin panel and customers order them over WhatsApp.
// NO money moves here: no wallet debit, no subscription is created or marked paid, no VPN API is called.
//   Public  GET  /api/vpn/plans                 active plans in display order + the WhatsApp number (null when not set)
//           POST /api/vpn/inquiries {planId, lang}  records one "order on WhatsApp" press (rate-limited; returns the prepared message)
//   Admin   GET  /api/admin/vpn/plans           all plans incl. inactive/archived + inquiry counts   (vpn.manage)
//           POST /api/admin/vpn/plans/save      create (no id) or edit (id)                          (vpn.manage)
//           POST /api/admin/vpn/plans/status    {id, active}                                         (vpn.manage)
//           POST /api/admin/vpn/plans/delete    {id}: deleted when never requested, otherwise archived (vpn.manage)
//           POST /api/admin/vpn/plans/restore   {id}: back from the archive (inactive)              (vpn.manage)
//           GET|POST /api/admin/vpn/settings    {whatsapp: "+9647XXXXXXXXX"}                          (vpn.manage)
const crypto = require('crypto');
const { AppError } = require('../errors');
const { writeAudit } = require('../customers/audit');

const ROUTES = new Set(['/api/contact', '/api/vpn/plans', '/api/vpn/inquiries', '/api/admin/vpn/plans', '/api/admin/vpn/plans/save', '/api/admin/vpn/plans/status',
  '/api/admin/vpn/plans/delete', '/api/admin/vpn/plans/restore', '/api/admin/vpn/settings']);
const COLS = 'id, plan_no, name_ar, name_fa, name_en, data_gb, months, price_iqd, price_toman, description_ar, description_fa, description_en, active, sort_order, archived_at, updated_at';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const bad = (f, why = 'invalid') => { throw new AppError(400, 'VALIDATION', 'Please check the highlighted fields.', { [f]: why }); };
const text = (v, f, min, max, optional) => {
  if (optional && (v === undefined || v === null || v === '')) return null;
  if (typeof v !== 'string') bad(f); const s = v.normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (s.length < min || s.length > max) bad(f, min + '..' + max + ' characters'); return s;
};
const int = (v, f, min, max) => { if (!Number.isSafeInteger(v) || v < min || v > max) bad(f, min + '..' + max); return v; };

function validPlan(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) bad('plan');
  for (const k of Object.keys(b)) if (!['id', 'nameAr', 'nameFa', 'nameEn', 'dataGb', 'months', 'priceIqd', 'priceToman', 'descriptionAr', 'descriptionFa', 'descriptionEn', 'active', 'sortOrder'].includes(k)) bad(k, 'unknown field');
  if (b.id !== undefined && !UUID.test(String(b.id))) bad('id');
  if (b.active !== undefined && typeof b.active !== 'boolean') bad('active');
  return { id: b.id || null, nameAr: text(b.nameAr, 'nameAr', 2, 80), nameFa: text(b.nameFa, 'nameFa', 2, 80), nameEn: text(b.nameEn, 'nameEn', 2, 80),
    dataGb: int(b.dataGb, 'dataGb', 1, 100000), months: int(b.months, 'months', 1, 36), priceIqd: int(b.priceIqd, 'priceIqd', 1, 1e9), priceToman: int(b.priceToman, 'priceToman', 1, 1e9),
    descriptionAr: text(b.descriptionAr, 'descriptionAr', 0, 400, true), descriptionFa: text(b.descriptionFa, 'descriptionFa', 0, 400, true), descriptionEn: text(b.descriptionEn, 'descriptionEn', 0, 400, true),
    active: b.active === undefined ? false : b.active, sortOrder: b.sortOrder === undefined ? 100 : int(b.sortOrder, 'sortOrder', 0, 9999) };
}
// International format only: + then 8..15 digits, no leading 0 after the country code (E.164). Arabic/Persian digits accepted.
function normWhatsapp(v) {
  if (v === '' || v === null) return null;
  if (typeof v !== 'string') bad('whatsapp');
  const s = v.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x6F0)).replace(/[\s()-]/g, '');
  const m = /^(?:\+|00)([1-9][0-9]{7,14})$/.exec(s); if (!m) bad('whatsapp', 'international format, e.g. +9647701234567'); return '+' + m[1];
}
const fmt = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
// The prepared WhatsApp text (customer language). Prices exactly as saved by the owner.
function orderMessage(p, lang) {
  const name = p['name_' + lang] || p.name_en;
  if (lang === 'fa') return `سلام، می‌خواهم این بستهٔ VPN را سفارش دهم:\nبسته: ${name}\nشمارهٔ بسته: ${p.plan_no}\nحجم: ${p.data_gb} گیگابایت\nمدت: ${p.months} ماه\nقیمت: ${fmt(p.price_iqd)} دینار عراق / ${fmt(p.price_toman)} تومان`;
  if (lang === 'en') return `Hello, I would like to order this VPN plan:\nPlan: ${name}\nPlan number: ${p.plan_no}\nData: ${p.data_gb} GB\nDuration: ${p.months} month(s)\nPrice: ${fmt(p.price_iqd)} IQD / ${fmt(p.price_toman)} Toman`;
  return `مرحباً، أرغب بطلب باقة VPN التالية:\nالباقة: ${name}\nرقم الباقة: ${p.plan_no}\nالحجم: ${p.data_gb} غيغابايت\nالمدة: ${p.months} شهر\nالسعر: ${fmt(p.price_iqd)} دينار عراقي / ${fmt(p.price_toman)} تومان`;
}
const waLink = (number, msg) => number ? 'https://wa.me/' + number.slice(1) + '?text=' + encodeURIComponent(msg) : null;
const publicPlan = r => ({ id: r.id, planNo: r.plan_no, name: { ar: r.name_ar, fa: r.name_fa, en: r.name_en }, dataGb: r.data_gb, months: r.months, priceIqd: Number(r.price_iqd), priceToman: Number(r.price_toman),
  description: { ar: r.description_ar, fa: r.description_fa, en: r.description_en }, sortOrder: r.sort_order });

function createVpnPlans({ db, authorize, csrf, pepper = '', now = () => Date.now() }) {
  const hits = new Map();   // ip-hash -> timestamps (inquiry rate limit: 20 per 10 minutes)
  const D = () => { const d = typeof db === 'function' ? db() : db; if (!d) throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Database unavailable.'); return d; };
  const ipHash = ip => crypto.createHmac('sha256', String(pepper)).update('vpn-inq:' + String(ip || '')).digest('hex').slice(0, 32);
  async function whatsapp(d = D()) { const r = (await d.query("SELECT value FROM platform_settings WHERE key = 'contact_whatsapp'")).rows[0]; return r ? r.value.number || null : null; }
  async function list(d = D()) { return (await d.query(`SELECT ${COLS} FROM vpn_plans WHERE archived_at IS NULL AND active ORDER BY sort_order, plan_no`)).rows.map(publicPlan); }
  async function adminList() {
    const d = D();
    const rows = (await d.query(`SELECT ${COLS}, (SELECT count(*)::int FROM vpn_inquiries i WHERE i.plan_id = p.id) AS inquiries FROM vpn_plans p ORDER BY archived_at NULLS FIRST, sort_order, plan_no`)).rows;
    return { plans: rows.map(r => ({ ...publicPlan(r), active: r.active, archived: !!r.archived_at, archivedAt: r.archived_at, inquiries: r.inquiries, updatedAt: r.updated_at })), whatsapp: await whatsapp(d) };
  }
  async function save(who, body, ctx = {}) {
    const v = validPlan(body), d = D();
    return d.tx(async c => {
      let row;
      if (v.id) {
        const prev = (await c.query(`SELECT ${COLS} FROM vpn_plans WHERE id = $1 FOR UPDATE`, [v.id])).rows[0];
        if (!prev) throw new AppError(404, 'NOT_FOUND', 'Plan not found.');
        if (prev.archived_at && v.active) throw new AppError(409, 'PLAN_ARCHIVED', 'Restore the plan from the archive first.');
        row = (await c.query(`UPDATE vpn_plans SET name_ar=$2, name_fa=$3, name_en=$4, data_gb=$5, months=$6, price_iqd=$7, price_toman=$8, description_ar=$9, description_fa=$10, description_en=$11,
          active=$12, sort_order=$13, updated_by=$14, updated_at=now() WHERE id=$1 RETURNING ${COLS}`, [v.id, v.nameAr, v.nameFa, v.nameEn, v.dataGb, v.months, v.priceIqd, v.priceToman, v.descriptionAr, v.descriptionFa, v.descriptionEn, v.active, v.sortOrder, who.actorId])).rows[0];
        await writeAudit(c, { actorType: who.kind === 'staff' ? 'staff' : 'admin', actorId: who.actorId, action: 'vpn_plan_updated', entityType: 'vpn_plan', entityId: row.plan_no, ipHash: ctx.ipHash || null,
          meta: { before: { priceIqd: Number(prev.price_iqd), priceToman: Number(prev.price_toman), dataGb: prev.data_gb, months: prev.months, active: prev.active }, after: { priceIqd: v.priceIqd, priceToman: v.priceToman, dataGb: v.dataGb, months: v.months, active: v.active } } });
      } else {
        row = (await c.query(`INSERT INTO vpn_plans (name_ar, name_fa, name_en, data_gb, months, price_iqd, price_toman, description_ar, description_fa, description_en, active, sort_order, updated_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING ${COLS}`, [v.nameAr, v.nameFa, v.nameEn, v.dataGb, v.months, v.priceIqd, v.priceToman, v.descriptionAr, v.descriptionFa, v.descriptionEn, v.active, v.sortOrder, who.actorId])).rows[0];
        await writeAudit(c, { actorType: who.kind === 'staff' ? 'staff' : 'admin', actorId: who.actorId, action: 'vpn_plan_created', entityType: 'vpn_plan', entityId: row.plan_no, ipHash: ctx.ipHash || null, meta: { priceIqd: v.priceIqd, priceToman: v.priceToman, dataGb: v.dataGb, months: v.months, active: v.active } });
      }
      return { plan: { ...publicPlan(row), active: row.active, archived: !!row.archived_at } };
    });
  }
  async function change(who, body, kind, ctx = {}) {
    if (!body || !UUID.test(String(body.id))) bad('id');
    if (kind === 'status' && typeof body.active !== 'boolean') bad('active');
    return D().tx(async c => {
      const p = (await c.query(`SELECT ${COLS} FROM vpn_plans WHERE id = $1 FOR UPDATE`, [body.id])).rows[0];
      if (!p) throw new AppError(404, 'NOT_FOUND', 'Plan not found.');
      let result;
      if (kind === 'status') {
        if (p.archived_at) throw new AppError(409, 'PLAN_ARCHIVED', 'Restore the plan from the archive first.');
        await c.query('UPDATE vpn_plans SET active = $2, updated_by = $3, updated_at = now() WHERE id = $1', [p.id, body.active, who.actorId]); result = { active: body.active };
      } else if (kind === 'delete') {
        const used = (await c.query('SELECT count(*)::int AS n FROM vpn_inquiries WHERE plan_id = $1', [p.id])).rows[0].n;
        if (used) { await c.query('UPDATE vpn_plans SET active = false, archived_at = now(), updated_by = $2, updated_at = now() WHERE id = $1', [p.id, who.actorId]); result = { archived: true, deleted: false, inquiries: used }; }
        else { await c.query('DELETE FROM vpn_plans WHERE id = $1', [p.id]); result = { archived: false, deleted: true }; }
      } else {
        if (!p.archived_at) throw new AppError(409, 'NOT_ARCHIVED', 'The plan is not archived.');
        await c.query('UPDATE vpn_plans SET archived_at = NULL, active = false, updated_by = $2, updated_at = now() WHERE id = $1', [p.id, who.actorId]); result = { restored: true, active: false };
      }
      await writeAudit(c, { actorType: who.kind === 'staff' ? 'staff' : 'admin', actorId: who.actorId, action: 'vpn_plan_' + (kind === 'delete' ? (result.deleted ? 'deleted' : 'archived') : kind === 'status' ? (body.active ? 'enabled' : 'disabled') : 'restored'),
        entityType: 'vpn_plan', entityId: p.plan_no, ipHash: ctx.ipHash || null, meta: result });
      return { planNo: p.plan_no, ...result };
    });
  }
  async function setWhatsapp(who, body, ctx = {}) {
    const number = normWhatsapp(body && body.whatsapp);
    await D().tx(async c => {
      const prev = (await c.query("SELECT value FROM platform_settings WHERE key = 'contact_whatsapp' FOR UPDATE")).rows[0];
      const val = { number };
      await c.query("INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES ('contact_whatsapp', $1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()", [JSON.stringify(val), who.actorId]);
      await c.query("INSERT INTO platform_settings_history (key, before, after, changed_by) VALUES ('contact_whatsapp', $1, $2, $3)", [prev ? JSON.stringify(prev.value) : null, JSON.stringify(val), who.actorId]);
      await writeAudit(c, { actorType: who.kind === 'staff' ? 'staff' : 'admin', actorId: who.actorId, action: 'contact_whatsapp_changed', entityType: 'setting', entityId: 'contact_whatsapp', ipHash: ctx.ipHash || null,
        meta: { before: prev ? (prev.value.number ? '…' + prev.value.number.slice(-4) : null) : null, after: number ? '…' + number.slice(-4) : null } });
    });
    return { whatsapp: number };
  }
  async function inquiry(body, ctx) {
    if (!body || !UUID.test(String(body.planId))) bad('planId');
    const lang = ['ar', 'fa', 'en'].includes(body.lang) ? body.lang : 'ar', h = ipHash(ctx.ip), t = now();
    const arr = (hits.get(h) || []).filter(x => t - x < 600e3); if (arr.length >= 20) throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.');
    arr.push(t); hits.set(h, arr); if (hits.size > 5000) hits.clear();
    const d = D(), p = (await d.query(`SELECT ${COLS} FROM vpn_plans WHERE id = $1 AND active AND archived_at IS NULL`, [body.planId])).rows[0];
    if (!p) throw new AppError(404, 'NOT_FOUND', 'This plan is not available.');
    const number = await whatsapp(d); if (!number) throw new AppError(503, 'WHATSAPP_NOT_SET', 'Ordering is not available right now.');
    await d.query('INSERT INTO vpn_inquiries (plan_id, customer_id, lang, ip_hash) VALUES ($1, $2, $3, $4)', [p.id, ctx.customerId || null, lang, h]);
    const message = orderMessage(p, lang); return { planNo: p.plan_no, message, url: waLink(number, message) };
  }
  const owns = p => ROUTES.has(p);
  async function handle(req, res, ctx) {
    const p = new URL(req.url, 'http://x').pathname, m = req.method;
    const need = x => { if (m !== x) throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use ' + x + '.'); };
    if (p === '/api/contact') { need('GET'); ctx.json(res, 200, { whatsapp: await whatsapp() }); return true; }   // public: the owner's WhatsApp number (or null)
    if (p === '/api/vpn/plans') { need('GET'); const d = D(), number = await whatsapp(d); ctx.json(res, 200, { plans: await list(d), whatsapp: number, ordering: number ? 'whatsapp' : 'unavailable', payment: 'manual' }); return true; }
    if (p === '/api/vpn/inquiries') { need('POST'); ctx.json(res, 200, await inquiry(await ctx.readJson(req), { ip: ctx.ip, customerId: ctx.customerId })); return true; }
    const who = await authorize(req, 'vpn.manage'), ictx = { ipHash: ipHash(ctx.ip) };
    if (m === 'POST') csrf(req);
    if (p === '/api/admin/vpn/plans') { need('GET'); ctx.json(res, 200, await adminList()); return true; }
    if (p === '/api/admin/vpn/settings') {
      if (m === 'GET') { ctx.json(res, 200, { whatsapp: await whatsapp() }); return true; }
      need('POST'); ctx.json(res, 200, await setWhatsapp(who, await ctx.readJson(req), ictx)); return true;
    }
    need('POST'); const b = await ctx.readJson(req);
    if (p === '/api/admin/vpn/plans/save') { ctx.json(res, 200, await save(who, b, ictx)); return true; }
    ctx.json(res, 200, await change(who, b, p.split('/').pop(), ictx)); return true;
  }
  return { owns, handle, list, adminList, save, change, setWhatsapp, inquiry, whatsapp };
}
module.exports = { createVpnPlans, validPlan, normWhatsapp, orderMessage, waLink };
