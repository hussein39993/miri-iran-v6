'use strict';
// R6.8 platform settings: the booking commission (platform fee) policy, owned by the Super Admin.
// Falls back to the environment policy (BOOKING_PLATFORM_FEE_*) when the table or the row does not exist.
const { AppError } = require('./errors');
const { writeAudit } = require('./customers/audit');
const MAX_FIXED = 100000000;
function validFeePolicy(b) {
  const bad = f => { throw new AppError(400, 'VALIDATION', 'Invalid commission policy.', { [f]: 'invalid' }); };
  if (!b || typeof b !== 'object' || Array.isArray(b)) bad('policy');
  for (const k of Object.keys(b)) if (!['type', 'toman', 'bps', 'refundable'].includes(k)) bad(k);
  if (!['none', 'fixed', 'percent'].includes(b.type)) bad('type');
  if (typeof b.refundable !== 'boolean') bad('refundable');
  if (b.type === 'fixed' && !(Number.isSafeInteger(b.toman) && b.toman >= 0 && b.toman <= MAX_FIXED)) bad('toman');
  if (b.type === 'percent' && !(Number.isInteger(b.bps) && b.bps >= 0 && b.bps <= 3000)) bad('bps');   // at most 30 %
  return b.type === 'none' ? { type: 'none', refundable: b.refundable } : b.type === 'fixed' ? { type: 'fixed', toman: b.toman, refundable: b.refundable } : { type: 'percent', bps: b.bps, refundable: b.refundable };
}
function createSettings({ db, envPolicy, envRefundable = true, ttlMs = 15000, now = Date.now }) {
  let cache = null, at = 0;
  const fallback = () => ({ ...(envPolicy || { type: 'none' }), refundable: envRefundable, source: 'environment' });
  async function feePolicy(force) {
    if (!force && cache && now() - at < ttlMs) return cache;
    try { const r = await db.query("SELECT value, updated_by, updated_at FROM platform_settings WHERE key = 'booking_fee_policy'"); cache = r.rows[0] ? { ...r.rows[0].value, source: 'admin', updatedBy: r.rows[0].updated_by, updatedAt: r.rows[0].updated_at } : fallback(); }
    catch (e) { if (e && e.code === '42P01') cache = fallback(); else throw e; }   // table not migrated yet
    at = now(); return cache;
  }
  async function setFeePolicy(actorId, body, ctx = {}) {
    const v = validFeePolicy(body);
    await db.tx(async c => {
      const prev = (await c.query("SELECT value FROM platform_settings WHERE key = 'booking_fee_policy' FOR UPDATE")).rows[0];
      await c.query("INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES ('booking_fee_policy', $1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()", [JSON.stringify(v), actorId]);
      await c.query("INSERT INTO platform_settings_history (key, before, after, changed_by) VALUES ('booking_fee_policy', $1, $2, $3)", [prev ? JSON.stringify(prev.value) : null, JSON.stringify(v), actorId]);
      await writeAudit(c, { actorType: 'admin', actorId, action: 'commission_policy_changed', entityType: 'setting', entityId: 'booking_fee_policy', ipHash: ctx.ipHash || null, meta: { before: prev ? prev.value : null, after: v } });
    });
    cache = null; return feePolicy(true);
  }
  async function history(limit = 30) { try { return (await db.query("SELECT changed_at, changed_by, before, after FROM platform_settings_history WHERE key = 'booking_fee_policy' ORDER BY id DESC LIMIT $1", [limit])).rows; } catch (e) { if (e && e.code === '42P01') return []; throw e; } }
  return { feePolicy, setFeePolicy, history };
}
module.exports = { createSettings, validFeePolicy };
