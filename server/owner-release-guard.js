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
const publicReads = new Set(['/api/health','/api/health/wallet','/api/config','/api/airports','/api/wallet/rates','/api/vpn/packages','/api/recharge/catalog']);
// R7.0 option B (owner approval 2026-12-22): OWNER_ADMIN_WRITES=yes opens EVERY /api/admin/* route (read and write) to the OWNER session only.
// Only the owner can sign in on this runtime (customers/handler.js), so staff, agents and customers still cannot act; every customer-facing
// and commercial route (sign-up, bookings, top-up, taxi, VPN purchase, payments) stays denied.
function ownerReleaseAccess(method, pathname, opts = {}) {
  if (method === 'POST' && pathname === '/api/auth/unified-login') return 'login';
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
  if ((e.MAIL_DELIVERY || 'off') !== 'off') p.push('MAIL_DELIVERY must be off until customer accounts open (option C)');
  if ((e.TELECOM_ORDERS_MODE || 'off') !== 'off') p.push('TELECOM_ORDERS_MODE must be off (no top-up sales)');
  for (const k of ['ALLOW_LIVE_TRANSACTIONS','BOOKINGS_ENABLED','WALLET_SANDBOX_SELF_DEPOSIT','DB_AUTO_MIGRATE','MAIL_LOG_LINKS']) {
    if (!eq(k,'false')) p.push(k + ' must be false');
  }
  if (!eq('WALLET_ENV','sandbox') || !eq('WALLET_PAYMENT_PROVIDER','sandbox') || !eq('MAIL_MODE','sandbox') || !eq('VPN_ORDERS_MODE','off')) p.push('financial operations and outbound mail must remain disabled');
  if (e.APP_MODE === 'live' || e.CANDIDATE_STAGING_TESTS === 'yes' || /^prod/i.test(e.SNAPPTRIP_MODE || '')) p.push('live or simulated sales forbidden');
  if (!/^[a-f0-9]{64}$/.test(e.SESSION_PEPPER || '') || !/^[a-f0-9]{64}$/.test(e.BOOKING_PII_KEY || '') || !/^[A-Z2-7]{32}$/.test(e.WALLET_ADMIN_TOTP_SECRET || '')) p.push('owner MFA and distinct session/data keys required');
  if (new Set([e.SESSION_PEPPER,e.BOOKING_PII_KEY,e.WALLET_ADMIN_SECRET]).size !== 3) p.push('security keys must be distinct');
  return p;
}
module.exports = { ownerReleaseAccess, ownerReleaseProblems };
