'use strict';
// R6.3 staff access service: owner (Super Admin) + staff (Admin / Employee / Agent) authentication, MFA, sessions, authorization.
// The owner account stays the WALLET_ADMIN_* environment account (cookie mi_admin, server/wallet/auth.js). Staff live in PostgreSQL.
const crypto = require('crypto');
const { AppError } = require('../errors');
const { hashPassword, verifyPassword } = require('../wallet/auth');
const { writeAudit } = require('../customers/audit');
const P = require('./permissions'), TOTP = require('./totp');

const USER_RE = /^[a-z][a-z0-9_.-]{5,39}$/;
const DUMMY_HASH = 'scrypt.16384.AAAAAAAAAAAAAAAAAAAAAA.' + 'A'.repeat(86);   // well-formed, never matches: equal timing for unknown users
const MAX_FAILS = 5, LOCK_MS = 15 * 60000, IP_WINDOW = 15 * 60000, IP_MAX = 10;

function createStaffService({ db, adminAuth, pepper, env = process.env, now = Date.now, logger = {} }) {
  if (!pepper || String(pepper).length < 32) throw new Error('SESSION_PEPPER (32+ characters) is required for staff access.');
  const encKey = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(pepper)), Buffer.from('miri-staff'), Buffer.from('mfa-secret-v1'), 32));
  const tokenHash = t => crypto.createHmac('sha256', String(pepper)).update('staff-session|' + t).digest();
  const ipHash = ip => crypto.createHmac('sha256', String(pepper)).update('ip|' + String(ip || '')).digest('hex').slice(0, 32);
  const sessMs = Math.min(720, Math.max(10, Number(env.STAFF_SESSION_MIN) || 60)) * 60000;
  const ownerTotp = String(env.WALLET_ADMIN_TOTP_SECRET || '').trim();
  const ownerMfa = !!ownerTotp;
  const ipFails = new Map();
  const state = { ready: false, ownerEpoch: 0 };
  const log = (lvl, m, x) => { try { if (logger[lvl]) logger[lvl](m, x); } catch (_) { /* ignore */ } };

  const encrypt = plain => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', encKey, iv), ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]); return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); };
  const decrypt = enc => { const b = Buffer.from(String(enc).slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', encKey, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };

  async function init() {
    const t = (await db.query("SELECT to_regclass($1) IS NOT NULL AS ok", [db.schema + '.staff_users'])).rows[0];
    state.ready = !!(t && t.ok);
    if (state.ready) { const r = (await db.query("SELECT value FROM ops_settings WHERE key = 'owner_session_epoch'")).rows[0]; state.ownerEpoch = r ? Number(r.value) : 0; }
    return state;
  }
  const needReady = () => { if (!state.ready) throw new AppError(503, 'STAFF_NOT_MIGRATED', 'Run the staff access migration (npm run db:migrate-ops) first.'); };

  // ---- owner session revocation: every handler calls adminAuth.session(req); wrap it once so a revoked epoch rejects old cookies everywhere
  function installOwnerRevocation() {
    if (adminAuth.__miriEpoch) return;
    const original = adminAuth.session.bind(adminAuth), ownerSessMs = Math.min(720, Math.max(10, Number(env.WALLET_ADMIN_SESSION_MIN) || 120)) * 60000;   // same formula as server/wallet/auth.js
    adminAuth.session = req => {
      const s = original(req);
      if (s.exp - ownerSessMs < state.ownerEpoch) throw new AppError(401, 'SESSION_REVOKED', 'Your session was ended. Please log in again.');
      return s;
    };
    adminAuth.__miriEpoch = true;
  }

  function throttleIp(ip) {
    const f = ipFails.get(ip), t = now();
    if (f && t - f.first >= IP_WINDOW) ipFails.delete(ip); else if (f && f.count >= IP_MAX) throw new AppError(429, 'LOGIN_LOCKED', 'Too many failed attempts. Try again in 15 minutes.');
  }
  function failIp(ip) {
    if (ipFails.size > 2000) for (const [k, v] of ipFails) if (now() - v.first >= IP_WINDOW) ipFails.delete(k);
    const f = ipFails.get(ip); if (f && now() - f.first < IP_WINDOW) f.count++; else ipFails.set(ip, { count: 1, first: now() });
  }
  const bad = () => new AppError(401, 'INVALID_CREDENTIALS', 'Wrong username, password or verification code.');

  // Atomic replay guard: a code (counter) can be used once. Returns true if this counter was accepted.
  async function useOwnerCounter(counter) {
    const r = await db.query("INSERT INTO ops_settings (key, value) VALUES ('owner_mfa_last_counter', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now() WHERE ops_settings.value < EXCLUDED.value RETURNING value", [counter]);
    return r.rowCount === 1;
  }

  // role 'admin' = "open the administration panel" (existing frontend contract); staffRole is the real role chosen by the server.
  // Unified sign-in for any identifier WITHOUT "@" (owner and staff usernames). Customers always sign in with an e-mail address.
  async function login({ identifier, password, otp, ip }) {
    const id = String(identifier || '').trim().toLowerCase();
    if (id === String(adminAuth.user).toLowerCase()) {
      if (!adminAuth.configured) throw new AppError(503, 'ADMIN_NOT_CONFIGURED', 'Admin login is not configured.');
      throttleIp(ip);
      const a = await adminAuth.login(String(identifier).trim(), password, ip);   // its own lockout: 5 failures / 15 min per IP
      if (ownerMfa) {
        needReady();
        const c = TOTP.verify(ownerTotp, otp, now(), 0);
        if (!c || !(await useOwnerCounter(c))) { failIp(ip); throw bad(); }
      }
      ipFails.delete(ip);
      return { kind: 'owner', cookie: adminAuth.setCookie.bind(adminAuth), token: a.token, exp: a.exp, body: { role: 'admin', staffRole: 'super_admin', user: a.user, mfa: ownerMfa, expiresAt: new Date(a.exp).toISOString() } };
    }
    needReady(); throttleIp(ip);
    const row = USER_RE.test(id) ? (await db.query('SELECT * FROM staff_users WHERE username = $1', [id])).rows[0] : null;
    if (row && row.locked_until && new Date(row.locked_until).getTime() > now()) { await verifyPassword(String(password || ''), DUMMY_HASH); failIp(ip); throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts on this account. Try again later.'); }
    const pwOk = await verifyPassword(String(password || '').slice(0, 200), row ? row.password_hash : DUMMY_HASH);
    let counter = 0; if (row && pwOk) { try { counter = TOTP.verify(decrypt(row.mfa_secret_enc), otp, now(), Number(row.mfa_last_counter)); } catch (_) { counter = 0; } }
    if (!row || !pwOk || !counter || row.status !== 'active') {
      failIp(ip);
      if (row) await db.query("UPDATE staff_users SET failed_logins = failed_logins + 1, locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + ($3 || ' milliseconds')::interval ELSE locked_until END, updated_at = now() WHERE id = $1", [row.id, MAX_FAILS, String(LOCK_MS)]);
      throw bad();
    }
    const used = await db.query('UPDATE staff_users SET mfa_last_counter = $2, failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1 AND mfa_last_counter < $2 RETURNING id', [row.id, counter]);
    if (used.rowCount !== 1) { failIp(ip); throw bad(); }   // the same code raced in twice: only one wins
    const token = crypto.randomBytes(32).toString('base64url'), exp = now() + sessMs;
    await db.tx(async c => {
      await c.query('INSERT INTO staff_sessions (staff_id, token_hash, expires_at, ip_hash) VALUES ($1, $2, $3, $4)', [row.id, tokenHash(token), new Date(exp), ipHash(ip)]);
      await writeAudit(c, { actorType: 'admin', actorId: 'staff:' + row.username, action: 'staff_login', entityType: 'staff_user', entityId: row.id, ipHash: ipHash(ip) });
    });
    ipFails.delete(ip);
    return { kind: 'staff', cookie: setStaffCookie, token, exp, body: { role: 'admin', staffRole: row.role, user: row.username, displayName: row.display_name, permissions: row.permissions, expiresAt: new Date(exp).toISOString() } };
  }

  const staffCookie = req => { const m = /(?:^|;\s*)mi_staff=([A-Za-z0-9_-]{20,100})/.exec(String(req.headers.cookie || '')); return m ? m[1] : ''; };
  const isHttps = req => !!(req.socket && req.socket.encrypted) || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  function setStaffCookie(req, token, exp) { return 'mi_staff=' + token + '; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=' + Math.max(1, Math.floor((exp - now()) / 1000)) + (isHttps(req) ? '; Secure' : ''); }
  const clearStaffCookie = req => 'mi_staff=; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=0' + (isHttps(req) ? '; Secure' : '');

  // Who is calling? Owner cookie first (revocation epoch applies), then a staff session from the database. Throws 401.
  async function principal(req) {
    let ownerErr = null;
    try { const s = adminAuth.session(req); return { kind: 'owner', user: s.user, role: 'super_admin', permissions: P.ownerPermissions(), actorId: s.user }; } catch (e) { ownerErr = e; }
    const t = staffCookie(req);
    if (t && state.ready) {
      const r = (await db.query(`SELECT s.id AS sid, u.id, u.username, u.display_name, u.role, u.permissions FROM staff_sessions s JOIN staff_users u ON u.id = s.staff_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active'`, [tokenHash(t)])).rows[0];
      if (r) {
        await db.query("UPDATE staff_sessions SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - interval '60 seconds'", [r.sid]);
        // permissions are re-checked against the role ceiling on every request (defence in depth if a row were edited by hand)
        return { kind: 'staff', user: r.username, displayName: r.display_name, role: r.role, staffId: r.id, sessionId: r.sid, actorId: 'staff:' + r.username, permissions: r.permissions.filter(p => P.CEILING[r.role].includes(p)) };
      }
    }
    if (ownerErr && ownerErr.code === 'SESSION_REVOKED') throw ownerErr;
    throw new AppError(401, 'NOT_LOGGED_IN', 'Please log in.');
  }
  async function authorize(req, perm) {
    const who = await principal(req);
    if (perm && !who.permissions.includes(perm)) throw new AppError(403, 'FORBIDDEN', 'You do not have permission for this action.');
    return who;
  }

  // ---- staff management (owner only: staff.manage is OWNER_ONLY) ----
  function checkPassword(pw, username) {
    if (typeof pw !== 'string' || pw.length < 16 || pw.length > 128 || !pw.trim() || pw.toLowerCase().includes(String(username).toLowerCase()))
      throw new AppError(400, 'VALIDATION', 'Password must be 16-128 characters and must not contain the username.', { password: 'weak' });
  }
  async function createStaff(actor, b, ctx = {}) {
    needReady();
    const username = typeof b.username === 'string' ? b.username.trim().toLowerCase() : '', role = b.role, perms = Array.isArray(b.permissions) ? b.permissions : P.DEFAULTS[role];
    const name = typeof b.displayName === 'string' ? b.displayName.trim() : '';
    if (!USER_RE.test(username) || username === String(adminAuth.user).toLowerCase() || /^(admin|administrator|root|operator|test|customer|user|support)$/.test(username)) throw new AppError(400, 'VALIDATION', 'Choose a unique username of 6-40 characters (a-z, 0-9, . _ -).', { username: 'invalid' });
    if (name.length < 2 || name.length > 80) throw new AppError(400, 'VALIDATION', 'Display name must be 2-80 characters.', { displayName: 'invalid' });
    if (!P.validPermissions(role, perms)) throw new AppError(400, 'VALIDATION', 'Role or permissions are not allowed.', { permissions: 'outside_role' });
    checkPassword(b.password, username);
    const secret = TOTP.newSecret(), hash = await hashPassword(b.password);
    const row = await db.tx(async c => {
      const r = (await c.query('INSERT INTO staff_users (username, display_name, role, permissions, password_hash, mfa_secret_enc, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (username) DO NOTHING RETURNING id, username, role, permissions',
        [username, name, role, perms, hash, encrypt(secret), actor.actorId])).rows[0];
      if (!r) throw new AppError(409, 'USERNAME_TAKEN', 'This username is already used.');
      await writeAudit(c, { actorType: 'admin', actorId: actor.actorId, action: 'staff_created', entityType: 'staff_user', entityId: r.id, ipHash: ipHash(ctx.ip), meta: { role, permissions: perms } });
      return r;
    });
    // The MFA secret is returned ONCE, for the new staff member to add to an authenticator app. It is stored only encrypted.
    return { staff: row, mfa: { secret, otpauth: TOTP.otpauthUri(secret, username) } };
  }
  async function updateStaff(actor, b, ctx = {}) {
    needReady();
    const cur = (await db.query('SELECT id, username, role, permissions, status FROM staff_users WHERE id = $1', [b.id])).rows[0];
    if (!cur) throw new AppError(404, 'NOT_FOUND', 'Staff member not found.');
    const role = b.role === undefined ? cur.role : b.role, perms = b.permissions === undefined ? (b.role === undefined ? cur.permissions : P.DEFAULTS[role]) : b.permissions;
    const status = b.status === undefined ? cur.status : b.status;
    if (!P.validPermissions(role, perms) || !['active', 'disabled'].includes(status)) throw new AppError(400, 'VALIDATION', 'Role, permissions or status are not allowed.', { permissions: 'outside_role' });
    const r = await db.tx(async c => {
      const u = (await c.query('UPDATE staff_users SET role = $2, permissions = $3, status = $4, updated_at = now() WHERE id = $1 RETURNING id, username, role, permissions, status', [cur.id, role, perms, status])).rows[0];
      // fewer rights or a disabled account: end the existing sessions immediately
      const reduced = status === 'disabled' || role !== cur.role || cur.permissions.some(p => !perms.includes(p));
      if (reduced) await c.query("UPDATE staff_sessions SET revoked_at = now(), revoked_by = $2 WHERE staff_id = $1 AND revoked_at IS NULL", [cur.id, actor.actorId]);
      await writeAudit(c, { actorType: 'admin', actorId: actor.actorId, action: 'staff_updated', entityType: 'staff_user', entityId: cur.id, ipHash: ipHash(ctx.ip), meta: { from: { role: cur.role, permissions: cur.permissions, status: cur.status }, to: { role, permissions: perms, status }, sessionsRevoked: reduced } });
      return u;
    });
    return { staff: r };
  }
  async function resetStaffCredentials(actor, b, ctx = {}) {
    needReady();
    const cur = (await db.query('SELECT id, username FROM staff_users WHERE id = $1', [b.id])).rows[0]; if (!cur) throw new AppError(404, 'NOT_FOUND', 'Staff member not found.');
    checkPassword(b.password, cur.username);
    const secret = TOTP.newSecret(), hash = await hashPassword(b.password);
    await db.tx(async c => {
      await c.query('UPDATE staff_users SET password_hash = $2, mfa_secret_enc = $3, mfa_last_counter = 0, failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1', [cur.id, hash, encrypt(secret)]);
      await c.query("UPDATE staff_sessions SET revoked_at = now(), revoked_by = $2 WHERE staff_id = $1 AND revoked_at IS NULL", [cur.id, actor.actorId]);
      await writeAudit(c, { actorType: 'admin', actorId: actor.actorId, action: 'staff_credentials_reset', entityType: 'staff_user', entityId: cur.id, ipHash: ipHash(ctx.ip) });
    });
    return { mfa: { secret, otpauth: TOTP.otpauthUri(secret, cur.username) } };
  }
  async function revokeSessions(actor, b, ctx = {}) {
    needReady();
    if (b.owner === true) {
      const epoch = now();
      await db.tx(async c => {
        await c.query("INSERT INTO ops_settings (key, value) VALUES ('owner_session_epoch', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", [epoch]);
        await writeAudit(c, { actorType: 'admin', actorId: actor.actorId, action: 'owner_sessions_revoked', entityType: 'owner', entityId: String(adminAuth.user), ipHash: ipHash(ctx.ip) });
      });
      state.ownerEpoch = epoch; return { revoked: 'owner' };
    }
    const n = await db.tx(async c => {
      const r = await c.query("UPDATE staff_sessions SET revoked_at = now(), revoked_by = $2 WHERE staff_id = $1 AND revoked_at IS NULL", [b.id, actor.actorId]);
      await writeAudit(c, { actorType: 'admin', actorId: actor.actorId, action: 'staff_sessions_revoked', entityType: 'staff_user', entityId: b.id, ipHash: ipHash(ctx.ip), meta: { count: r.rowCount } });
      return r.rowCount;
    });
    return { revoked: n };
  }
  async function listStaff() {
    needReady();
    return (await db.query(`SELECT u.id, u.username, u.display_name, u.role, u.permissions, u.status, u.locked_until, u.created_at, u.created_by,
      (SELECT count(*)::int FROM staff_sessions s WHERE s.staff_id = u.id AND s.revoked_at IS NULL AND s.expires_at > now()) AS active_sessions FROM staff_users u ORDER BY u.created_at`)).rows;
  }
  async function logout(req, who) {
    if (who && who.kind === 'staff') await db.query("UPDATE staff_sessions SET revoked_at = now(), revoked_by = 'self' WHERE id = $1 AND revoked_at IS NULL", [who.sessionId]);
  }
  async function changeOwnPassword(who, b, ctx = {}) {
    if (who.kind !== 'staff') throw new AppError(400, 'NOT_STAFF', 'The owner password is changed in the server settings.');
    const row = (await db.query('SELECT id, username, password_hash FROM staff_users WHERE id = $1', [who.staffId])).rows[0];
    if (!row || !(await verifyPassword(String(b.currentPassword || ''), row.password_hash))) throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is wrong.');
    checkPassword(b.newPassword, row.username);
    const hash = await hashPassword(b.newPassword);
    await db.tx(async c => {
      await c.query('UPDATE staff_users SET password_hash = $2, updated_at = now() WHERE id = $1', [row.id, hash]);
      await c.query("UPDATE staff_sessions SET revoked_at = now(), revoked_by = 'password_change' WHERE staff_id = $1 AND id <> $2 AND revoked_at IS NULL", [row.id, who.sessionId]);
      await writeAudit(c, { actorType: 'admin', actorId: who.actorId, action: 'staff_password_changed', entityType: 'staff_user', entityId: row.id, ipHash: ipHash(ctx.ip) });
    });
    return { ok: true };
  }
  return { init, state, installOwnerRevocation, login, principal, authorize, createStaff, updateStaff, resetStaffCredentials, revokeSessions, listStaff, logout, changeOwnPassword,
    clearStaffCookie, ipHash, ownerMfa, _decrypt: decrypt, _encrypt: encrypt };
}
module.exports = { createStaffService };
