'use strict';
// Role model. The Super Admin is the single owner account (WALLET_ADMIN_* environment); it alone manages staff and moves money.
// Every staff permission must be inside the role's ceiling; the server checks this on create, on update and on every request.
const ALL = ['customers.read', 'customers.manage', 'bookings.read', 'bookings.manage', 'wallets.read', 'vpn.manage', 'providers.read',
  'reports.read', 'audit.read', 'notifications.read', 'system.read', 'hotels.manage', 'telecom.manage', 'taxi.manage']   // R7.0 telecom + taxi;
const OWNER_ONLY = ['staff.manage', 'wallets.manage', 'rates.manage', 'sessions.revoke_owner', 'commissions.manage'];   // R6.8 commissions: owner only   // never grantable to staff
const CEILING = {
  admin: ALL,
  employee: ['customers.read', 'bookings.read', 'bookings.manage', 'wallets.read', 'vpn.manage', 'reports.read', 'notifications.read', 'hotels.manage', 'telecom.manage', 'taxi.manage'],
  agent: ['customers.read', 'bookings.read', 'bookings.manage', 'hotels.manage', 'telecom.manage', 'taxi.manage'],
};
const DEFAULTS = { admin: ALL, employee: ['customers.read', 'bookings.read', 'reports.read'], agent: ['customers.read', 'bookings.read'] };
const ROLES = Object.keys(CEILING);
function validPermissions(role, perms) {
  return ROLES.includes(role) && Array.isArray(perms) && perms.length <= ALL.length && perms.every(p => typeof p === 'string' && CEILING[role].includes(p)) && new Set(perms).size === perms.length;
}
const ownerPermissions = () => ALL.concat(OWNER_ONLY);
module.exports = { ALL, OWNER_ONLY, CEILING, DEFAULTS, ROLES, validPermissions, ownerPermissions };
