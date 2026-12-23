'use strict';
// Launch mode for the public hostname: only the owner can authenticate;
// all customer registration, recovery, provider calls and data mutations are closed.
const adminReads = new Set([
  '/api/admin/me','/api/admin/permissions','/api/admin/staff','/api/admin/customers',
  '/api/admin/bookings','/api/admin/bookings/detail','/api/admin/reports/summary',
  '/api/admin/system','/api/admin/audit','/api/admin/notifications','/api/admin/providers',
  '/api/admin/operations','/api/admin/vpn/packages',
  '/api/admin/settings/commission','/api/admin/settings/commission/history',
  '/api/admin/hotels','/api/admin/hotels/requests',
  '/api/admin/wallets','/api/admin/wallet','/api/admin/wallet/transactions',
  '/api/admin/wallet/integrity','/api/admin/rates','/api/admin/history'
]);
const publicReads = new Set(['/api/health','/api/health/wallet','/api/vpn/plans','/api/contact','/api/config','/api/airports','/api/wallet/rates','/api/vpn/packages','/api/recharge/catalog','/api/tickets/verify']);   // R7.2 ticket QR check: status only, no passenger data
// R7.0 option B (owner approval 2026-12-22): OWNER_ADMIN_WRITES=yes opens EVERY /api/admin/* route (read and write) to the OWNER session only.
// Only the owner can sign in on this runtime (customers/handler.js), so staff, agents and customers still cannot act; every customer-facing
// and commercial route (sign-up, bookings, top-up, taxi, VPN purchase, payments) stays denied.
// R7.0 option C (prepared, owner approval 2026-12-22): ACCOUNTS_MODE = owner (default; only the owner signs in) | test (owner, staff, agents and
// ONLY the customer e-mails in ACCOUNTS_TEST_EMAILS) | open (public sign-up: needs a verified sender domain). In test/open the account routes
// below are reachable (each still authenticates itself), admin routes go to their handlers (owner session or staff permission), and every
// commercial route (bookings, payments, top-up orders, taxi requests, VPN orders, deposit requests) stays DENIED in every mode.
const ACCOUNT_POSTS = new Set(['/api/auth/register','/api/auth/verify-email','/api/auth/resend-verification','/api/auth/login','/api/auth/forgot-password',
  '/api/auth/reset-password','/api/auth/logout','/api/auth/logout-all','/api/me/update','/api/me/change-password','/api/me/notifications/read']);
const ACCOUNT_GETS = new Set(['/api/me','/api/me/notifications','/api/wallet/me','/api/wallet/me/transactions','/api/wallet/me/reservations']);
const ACCOUNTS_MODES = ['owner','test','open'];
// R7.1: customer routes of the simulated services (no real supplier, sandbox money). VPN orders, deposit requests and self-deposits are NOT here.
const TEST_COMMERCE_RE = /^\/api\/(bookings(\/(search|quote|reprice|scan-report|saved-passengers(\/[0-9a-f-]{36}(\/delete)?)?|BK-[A-Z2-9]{8}(\/(cancel|ticket|ticket\/email))?))?|hotels|hotels\/requests(\/cancel|\/HR-[A-Z0-9]{8}\/voucher)?|telecom\/(products|orders)|taxi\/(quote|requests(\/cancel)?))$/;
function ownerReleaseAccess(method, pathname, opts = {}) {
  if (method === 'POST' && pathname === '/api/auth/unified-login') return 'login';
  if (method === 'POST' && pathname === '/api/vpn/inquiries') return 'public';   // R7.1: WhatsApp order press (no money, rate-limited)
  const accounts = opts.accountsMode === 'test' || opts.accountsMode === 'open';
  if (accounts) {
    if ((method === 'POST' && ACCOUNT_POSTS.has(pathname)) || (method === 'GET' && ACCOUNT_GETS.has(pathname))) return 'public';
    // customers' mail (verification/reset links) is never readable by anyone once real accounts exist
    if (pathname === '/api/admin/sandbox/outbox' || pathname === '/api/admin/login') return 'deny';
    if (opts.testCommerce && opts.accountsMode === 'test' && (method === 'GET' || method === 'POST') && TEST_COMMERCE_RE.test(pathname)) return 'test-commerce';
    if ((method === 'GET' || method === 'POST') && /^\/api\/admin\/[a-z0-9/_-]{1,80}$/.test(pathname)) return 'admin';
  }
  if (opts.adminWrites && (method === 'GET' || method === 'POST') && /^\/api\/admin\/[a-z0-9/_-]{1,80}$/.test(pathname) && pathname !== '/api/admin/login') return 'owner';
  if (method === 'POST' && pathname === '/api/admin/session/logout') return 'owner';
  if (method === 'GET' && adminReads.has(pathname)) return 'owner';
  if (method === 'GET' && publicReads.has(pathname)) return 'public';
  if (method === 'POST' && pathname === '/api/flights/search') return 'public'; // runtime forces DEMO
  return 'deny';
}
function ownerReleaseProblems(e) {
  const p = [], eq = (k, v) => e[k] === v;
  if (!eq('OWNER_ONLY_RELEASE','yes') || !eq('RENDER','true')) p.push('explicit Render owner release opt-in required');
  if (!eq('DB_SCHEMA','sandbox') || !eq('DATABASE_SSL','auto')) p.push('approved existing schema and verified database TLS required');
  try {
    const u = new URL(e.DATABASE_URL);
    if (!['postgres:', 'postgresql:'].includes(u.protocol) || !u.username || !u.password ||
      !u.hostname.startsWith('ep-silent-surf-bf0uqfrv.') || !u.hostname.endsWith('.neon.tech') ||
      u.hostname.includes('-pooler') || u.searchParams.get('sslmode') !== 'verify-full' || u.searchParams.getAll('sslmode').length !== 1 ||
      [...u.searchParams.keys()].some(k => !['sslmode'].includes(k))) throw Error('invalid');
  } catch (_) { p.push('expected direct Neon production endpoint and sslmode=verify-full'); }
  if (!eq('FRONTEND_URL','https://miri-iran-v6.onrender.com')) p.push('approved HTTPS frontend origin required');
  const writes = e.OWNER_ADMIN_WRITES === 'yes';
  if (e.OWNER_ADMIN_WRITES !== undefined && !['yes','no'].includes(e.OWNER_ADMIN_WRITES)) p.push('OWNER_ADMIN_WRITES must be yes or no');
  // option B: the owner may run SANDBOX wallet operations (manual deposit/withdraw/adjust, owner-only, audited); still no customer money flows
  if (!(writes ? ['true','false'].includes(e.WALLET_ADMIN_MONEY_OPS) : e.WALLET_ADMIN_MONEY_OPS === 'false')) p.push('WALLET_ADMIN_MONEY_OPS must be false' + (writes ? ' or true' : ''));
  const am = e.ACCOUNTS_MODE || 'owner', md = e.MAIL_DELIVERY || 'off';
  if (!ACCOUNTS_MODES.includes(am)) p.push('ACCOUNTS_MODE must be owner, test or open');
  if (!['off','resend','brevo'].includes(md)) p.push('MAIL_DELIVERY must be off, resend or brevo');
  if (md !== 'off') p.push(...require('./customers/mail-delivery').mailProblems(e));
  if (am !== 'owner' && md === 'off') p.push('ACCOUNTS_MODE ' + am + ' needs real e-mail (MAIL_DELIVERY resend or brevo) for verification and password reset');
  if (am === 'test' && !testEmails(e).length) p.push('ACCOUNTS_MODE test needs ACCOUNTS_TEST_EMAILS (1-10 addresses)');
  if (am === 'open' && /@resend\.dev>?$/i.test(String(e.MAIL_FROM || '').trim())) p.push('ACCOUNTS_MODE open needs a sender on your own verified domain (resend.dev test sender only reaches your own inbox)');
  // R7.1 test bookings (TEST_COMMERCE=yes): only in ACCOUNTS_MODE test, only the local Snapp Trip SIMULATOR (never a supplier, not even its
  // sandbox), only the mock top-up supplier, sandbox wallet money. app.js lets ONLY listed test customers reach these routes.
  if (e.EVENT_MAIL !== undefined && !['on', 'off'].includes(e.EVENT_MAIL)) p.push('EVENT_MAIL must be on or off');
  if (e.ADMIN_ALERT_EMAIL !== undefined && e.ADMIN_ALERT_EMAIL !== '' && !/^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[a-z]{2,}$/i.test(e.ADMIN_ALERT_EMAIL)) p.push('ADMIN_ALERT_EMAIL must be one e-mail address');
  const tc = e.TEST_COMMERCE === 'yes';
  if (e.TEST_COMMERCE !== undefined && !['yes', 'no'].includes(e.TEST_COMMERCE)) p.push('TEST_COMMERCE must be yes or no');
  if (tc) {
    if (am !== 'test') p.push('TEST_COMMERCE needs ACCOUNTS_MODE test (listed test accounts only)');
    if (!(eq('BOOKINGS_ENABLED', 'true') && eq('BOOKING_MODE', 'snapptrip_sandbox') && String(e.SNAPPTRIP_TRANSPORT || '').toLowerCase() === 'simulator')) p.push('TEST_COMMERCE needs BOOKINGS_ENABLED=true, BOOKING_MODE=snapptrip_sandbox and SNAPPTRIP_TRANSPORT=simulator');
    if (!['off', 'sandbox'].includes(e.TELECOM_ORDERS_MODE || 'off')) p.push('TELECOM_ORDERS_MODE must be off or sandbox');
  } else {
    if ((e.TELECOM_ORDERS_MODE || 'off') !== 'off') p.push('TELECOM_ORDERS_MODE must be off (no top-up sales)');
    if (!eq('BOOKINGS_ENABLED', 'false')) p.push('BOOKINGS_ENABLED must be false');
  }
  for (const k of ['ALLOW_LIVE_TRANSACTIONS','WALLET_SANDBOX_SELF_DEPOSIT','DB_AUTO_MIGRATE','MAIL_LOG_LINKS']) {
    if (!eq(k,'false')) p.push(k + ' must be false');
  }
  if (!eq('WALLET_ENV','sandbox') || !eq('WALLET_PAYMENT_PROVIDER','sandbox') || !eq('MAIL_MODE','sandbox') || !eq('VPN_ORDERS_MODE','off')) p.push('financial operations and outbound mail must remain disabled');
  if (e.APP_MODE === 'live' || e.CANDIDATE_STAGING_TESTS === 'yes' || /^prod/i.test(e.SNAPPTRIP_MODE || '')) p.push('live or simulated sales forbidden');
  if (!/^[a-f0-9]{64}$/.test(e.SESSION_PEPPER || '') || !/^[a-f0-9]{64}$/.test(e.BOOKING_PII_KEY || '') || !/^[A-Z2-7]{32}$/.test(e.WALLET_ADMIN_TOTP_SECRET || '')) p.push('owner MFA and distinct session/data keys required');
  if (new Set([e.SESSION_PEPPER,e.BOOKING_PII_KEY,e.WALLET_ADMIN_SECRET]).size !== 3) p.push('security keys must be distinct');
  return p;
}
function testEmails(e) {
  const list = String(e.ACCOUNTS_TEST_EMAILS || '').split(',').map(x => x.normalize('NFKC').trim().toLowerCase()).filter(Boolean);
  return list.length <= 10 && list.every(x => /^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[a-z]{2,}$/.test(x)) ? list : [];
}
module.exports = { ownerReleaseAccess, ownerReleaseProblems, testEmails, ACCOUNTS_MODES };
