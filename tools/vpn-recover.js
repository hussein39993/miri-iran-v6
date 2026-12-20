'use strict';
// Resolves VPN orders whose provider answer was lost (status provision_unknown) by looking them up at the provider. Sandbox only.
//   DATABASE_URL=... DB_SCHEMA=sandbox_<name> WALLET_ENV=sandbox SESSION_PEPPER=... VPN_ORDERS_MODE=sandbox npm run vpn:recover
const { createDb } = require('../server/db/pool'), { createVpnService } = require('../server/vpn/service'), { MockVpnProvider } = require('../server/vpn/provider');
const { repo: ledgerRepo } = require('../server/ledger/repo'), { loadLedgerConfig } = require('../server/ledger/config');
const env = process.env;
if (env.WALLET_ENV !== 'sandbox' || env.VPN_ORDERS_MODE !== 'sandbox' || !/^sandbox(_[a-z0-9_]{1,30})?$/.test(env.DB_SCHEMA || '') || !env.DATABASE_URL) throw Error('Sandbox only: WALLET_ENV=sandbox, VPN_ORDERS_MODE=sandbox, DB_SCHEMA=sandbox[_name], DATABASE_URL.');
const db = createDb({ url: env.DATABASE_URL, schema: env.DB_SCHEMA, ssl: env.DATABASE_SSL || 'auto' });
// NOTE: the in-process mock provider has no memory of other processes; with a real provider this tool would use its lookup API.
const svc = createVpnService({ db, ledgerRepo, ledgerCfg: loadLedgerConfig(env), provider: new MockVpnProvider(), pepper: env.SESSION_PEPPER, mode: 'sandbox' });
svc.recover({}).then(r => console.log('VPN recovery: ' + r.length + ' order(s) checked', JSON.stringify(r))).catch(e => { console.error('VPN recovery failed: ' + e.message); process.exitCode = 1; }).finally(() => db.close());
