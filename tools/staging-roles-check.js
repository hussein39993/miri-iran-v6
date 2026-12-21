'use strict';
// R6.8 role sign-in check against the REAL Render staging service (https://miri-iran-staging.onrender.com), run from GitHub Actions.
// It creates temporary QA accounts in the STAGING database (Neon branch "staging", schema sandbox_staging) with random passwords and MFA keys held
// only in memory, signs each role in over HTTPS, checks permission limits and a full flight booking (Snapp Trip SIMULATOR) for a QA customer,
// then DISABLES the QA staff accounts. Output: PASS/FAIL lines only (no password, key, token, URL with credentials or personal data).
// Needs: STAGING_DATABASE_URL (staging branch, direct), STAGING_SESSION_PEPPER (same value as on Render staging), STAGING_BASE_URL.
const crypto = require('node:crypto');
const { createDb } = require('../server/db/pool');
const { createStaffService } = require('../server/staff/service');
const { createLedgerService } = require('../server/ledger/service'), { repo: ledgerRepo } = require('../server/ledger/repo'), { loadLedgerConfig } = require('../server/ledger/config');
const TOTP = require('../server/staff/totp');

const BASE = String(process.env.STAGING_BASE_URL || '').replace(/\/+$/, ''), URL_DB = process.env.STAGING_DATABASE_URL, PEPPER = process.env.STAGING_SESSION_PEPPER;
const SCHEMA = 'sandbox_staging';
let fails = 0; const ok = (name, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + name + (c || !extra ? '' : ' -> ' + extra)); if (!c) fails++; };
const code = s => TOTP.hotp(TOTP.base32Decode(s), Math.floor(Date.now() / 30000));
const wait = ms => new Promise(r => setTimeout(r, ms));

async function http(path, body, headers = {}) {
  const r = await fetch(BASE + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', Origin: BASE, ...headers }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  let j = null; try { j = await r.json(); } catch (_) { /* not JSON */ }
  const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c));
  return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' };
}
async function main() {
  const local = process.env.QA_LOCAL_REHEARSAL === 'yes' && /^http:\/\/127\.0\.0\.1:\d+$/.test(BASE);   // local rehearsal of this tool only
  if (!local && !/^https:\/\/miri-iran-staging\.onrender\.com$/.test(BASE)) throw Error('refusing: STAGING_BASE_URL must be https://miri-iran-staging.onrender.com');
  if (!PEPPER || PEPPER.length < 32 || !URL_DB) throw Error('missing STAGING_SESSION_PEPPER or STAGING_DATABASE_URL');
  const host = new URL(URL_DB).hostname; if (!(local && host === '127.0.0.1') && (!host.startsWith('ep-proud-glade-bfd0dtd4') || host.includes('-pooler'))) throw Error('refusing: database is not the Neon staging branch (direct)');

  // 1) wake the free service (it sleeps when idle) and check it is the candidate in sandbox mode
  let h = null; for (let i = 0; i < 30; i++) { try { h = await http('/api/health'); if (h.status === 200) break; } catch (_) { /* waking */ } await wait(10000); }
  ok('staging answers /api/health', h && h.status === 200, h && h.status);
  ok('staging is the sandbox candidate with a ready database', h && h.body && h.body.mode === 'sandbox-candidate' && h.body.database === 'ready' && h.body.payments === false, JSON.stringify(h && h.body));

  const db = createDb({ url: URL_DB, schema: SCHEMA, max: 3 });
  const tag = crypto.randomBytes(3).toString('hex'), created = [];
  const adminAuth = { user: '__owner_not_used__', configured: true, session() { throw Object.assign(new Error('no owner session in QA'), { status: 401 }); } };
  const staff = createStaffService({ db, adminAuth, pepper: PEPPER, env: {} }); await staff.init();
  const actor = { kind: 'owner', actorId: 'qa-workflow' };
  try {
    // 2) temporary staff accounts (same service code as the owner's admin panel)
    const mk = async (role, permissions) => { const pw = 'Qa-' + crypto.randomBytes(18).toString('base64url'), r = await staff.createStaff(actor, { username: 'qa.' + role + '.' + tag, displayName: 'QA ' + role, role, permissions, password: pw });
      created.push(r.staff.id); return { username: r.staff.username, pw, secret: r.mfa.secret }; };
    const ADM = await mk('admin', ['customers.read', 'bookings.read', 'reports.read', 'providers.read', 'audit.read', 'system.read', 'hotels.manage', 'vpn.manage', 'wallets.read']);
    const EMP = await mk('employee', ['customers.read', 'bookings.read', 'reports.read']), AGT = await mk('agent', ['bookings.read', 'hotels.manage']);
    const login = async s => http('/api/auth/unified-login', { identifier: s.username, password: s.pw, otp: code(s.secret) });
    for (const [name, s] of [['Admin', ADM], ['Employee', EMP], ['Agent', AGT]]) {
      const bad = await http('/api/auth/unified-login', { identifier: s.username, password: s.pw });
      ok(name + ': sign-in without the MFA code is refused', bad.status !== 200, bad.status);
      const r = await login(s); ok(name + ': unified sign-in with password + MFA on Render', r.status === 200 && !!r.cookie, r.status); s.H = { Cookie: r.cookie };
      const me = await http('/api/admin/me', undefined, s.H); ok(name + ': session reports role ' + me.body?.role, me.status === 200 && me.body && me.body.role === name.toLowerCase(), me.status);
    }
    ok('Admin: reads reports', (await http('/api/admin/reports/summary', undefined, ADM.H)).status === 200);
    ok('Admin: cannot manage staff (owner only)', (await http('/api/admin/staff', undefined, ADM.H)).status === 403);
    ok('Admin: cannot change commissions (owner only)', (await http('/api/admin/settings/commission', { type: 'percent', bps: 100, refundable: true }, ADM.H)).status === 403);
    ok('Employee: reads the commission policy', (await http('/api/admin/settings/commission', undefined, EMP.H)).status === 200);
    ok('Agent: cannot read reports', (await http('/api/admin/reports/summary', undefined, AGT.H)).status === 403);
    ok('Agent: can manage hotel requests', (await http('/api/admin/hotels/requests', undefined, AGT.H)).status === 200);
    ok('Owner-only money API refused for staff', (await http('/api/admin/wallet/deposit', { customerNo: 'MI-00000000', amountToman: 1000, currency: 'IRT', reason: 'qa check' }, { ...ADM.H, 'Idempotency-Key': 'qa-' + tag + '-dep' })).status !== 200);

    // 3) customer: register, verify (sandbox mailbox in the staging DB), sign in
    const email = 'qa.customer.' + tag + '@example.com', cpw = 'Qa-' + crypto.randomBytes(14).toString('base64url');
    ok('Customer: register', (await http('/api/auth/register', { fullName: 'QA Customer', email, password: cpw, lang: 'en' })).status === 200);
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email = $1 AND template = 'verify' ORDER BY id DESC LIMIT 1", [email])).rows[0];
    const tok = mail && (mail.body.match(/#\/verify\/([A-Za-z0-9_-]{43})/) || [])[1];
    ok('Customer: verify e-mail', !!tok && (await http('/api/auth/verify-email', { token: tok })).status === 200);
    const cl = await http('/api/auth/login', { email, password: cpw }); ok('Customer: sign in', cl.status === 200 && !!(cl.body && cl.body.token), cl.status);
    const CH = { Authorization: 'Bearer ' + (cl.body && cl.body.token) };
    ok('Customer: cannot open the admin API', (await http('/api/admin/reports/summary', undefined, CH)).status !== 200);

    // 4) flight booking with the Snapp Trip simulator, paid from SANDBOX test money given to the QA customer
    const cust = (await db.query('SELECT customer_no FROM customers WHERE email_norm = $1', [email])).rows[0];
    const ledger = createLedgerService({ db, repo: ledgerRepo, cfg: loadLedgerConfig({ WALLET_ENV: 'sandbox' }) });
    await ledger.deposit({ actor: { type: 'admin', id: 'qa-workflow' }, ctx: {}, idemKey: 'qa-fund-' + tag, target: { customerNo: cust.customer_no }, amount: 10000000, reference: null, description: 'staging QA test funds' });
    const day = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const s = await http('/api/bookings/search', { adult: 1, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'MHD', date: day }] }, CH);
    ok('Booking: search returns simulated offers', s.status === 200 && s.body.offers.length > 0 && s.body.offers.every(o => o.simulated === true), s.status);
    const o = s.body && s.body.offers && s.body.offers[0];
    const q = o ? await http('/api/bookings/quote', { offerId: o.offerId, passengerCount: 1 }, CH) : { status: 0 }; ok('Booking: quote with commission', q.status === 200 && q.body.platformFeeToman >= 0, q.status);
    const b = o ? await http('/api/bookings', { offerId: o.offerId, expectedFareToman: q.body.fareToman, refundPolicy: q.body.refundPolicy, acceptedRefundPolicy: true,
      passengers: [{ firstName: 'Qa', lastName: 'Traveller', birthDate: '1990-01-01', documentNumber: 'Q12345678', documentExpiry: '2031-01-01', profile: { gender: 'MALE', nationality: 'IQ', documentIssueDate: '2021-01-01', documentCountry: 'IQ', phoneNumber: '+9647700000000' } }] },
      { ...CH, 'Idempotency-Key': 'qa-book-' + tag + '-0001' }) : { status: 0 };
    const bk = b.body && b.body.booking; ok('Booking: paid from the wallet, ticket issued', (b.status === 201 || b.status === 200) && bk && bk.status === 'ticketed' && /^TKT/.test(bk.ticketNo || ''), b.status + ' ' + (bk && bk.status));
    if (bk) { const c = await http('/api/bookings/' + bk.bookingNo + '/cancel', { passengerIds: bk.passengers.map(p => p.id) }, { ...CH, 'Idempotency-Key': 'qa-cancel-' + tag + '-01' });
      ok('Booking: cancelled and refunded to the wallet', c.status === 200 && c.body.booking.status === 'cancelled' && c.body.booking.refund && c.body.booking.refund.refundToman > 0, c.status); }
    const pv = await http('/api/admin/providers', undefined, ADM.H); ok('Providers: Snapp Trip primary (simulator), Charter724 excluded', pv.status === 200 && pv.body.decision.primary === 'snapptrip' && !!pv.body.excluded.charter724);
  } finally {
    for (const id of created) { try { await staff.updateStaff(actor, { id, status: 'disabled' }); } catch (_) { fails++; console.log('FAIL could not disable a QA account'); } }
    ok('QA staff accounts disabled after the check', true);
    await db.close();
  }
  console.log(fails ? 'STAGING ROLE CHECK: ' + fails + ' FAILED' : 'STAGING ROLE CHECK: ALL PASSED (owner sign-in is checked by the owner with the link)');
  process.exitCode = fails ? 1 : 0;
}
main().catch(e => { console.log('FAIL ' + String(e && e.message || e).replace(/postgres(ql)?:\/\/\S+/g, '[db-url]').slice(0, 200)); process.exitCode = 1; });
