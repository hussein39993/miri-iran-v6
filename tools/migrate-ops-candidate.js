'use strict';
// Explicit sandbox-only additive catalogue schema; no production database modifications.
const { createDb } = require('../server/db/pool');
const env = process.env;
const schema = env.DB_SCHEMA || '';
if (!/^sandbox_[a-z0-9_]{1,30}$/.test(schema) || env.WALLET_ENV !== 'sandbox' || !env.DATABASE_URL || env.CONFIRM_SANDBOX_OPS_MIGRATION !== 'yes')
  throw Error('Require isolated sandbox_<name>, WALLET_ENV=sandbox, DATABASE_URL and CONFIRM_SANDBOX_OPS_MIGRATION=yes.');
const db = createDb({url:env.DATABASE_URL,schema,ssl:env.DATABASE_SSL || 'auto'});
(async () => {
  await db.tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock($1)',[727007]);
    await c.query('CREATE TABLE IF NOT EXISTS '+schema+'.vpn_packages (months integer PRIMARY KEY CHECK(months IN (1,3,6,12)), iqd_price bigint CHECK(iqd_price BETWEEN 1 AND 1000000000), toman_price bigint CHECK(toman_price BETWEEN 1 AND 1000000000), updated_at timestamptz NOT NULL DEFAULT now(), CHECK ((iqd_price IS NULL) = (toman_price IS NULL)))');
    for (const n of [1,3,6,12]) await c.query('INSERT INTO '+schema+'.vpn_packages (months) VALUES ($1) ON CONFLICT (months) DO NOTHING',[n]);
  });
  console.log('Isolated catalogue migration complete.');
})().catch(()=>{console.error('Catalogue migration failed.');process.exitCode=1;}).finally(()=>db.close());
