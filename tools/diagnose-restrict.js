'use strict';
// Read-only style diagnostic for the "customer that owns a wallet cannot be deleted" check. It creates a throw-away schema, applies the
// real migrations, inserts one customer + wallet, tries to DELETE the customer and prints exactly what PostgreSQL answered
// (SQLSTATE, constraint, message, server version). The schema is dropped at the end; the "sandbox" schema is never touched.
//   PowerShell:  $env:DATABASE_URL="postgres://user:pass@127.0.0.1:5432/miri_iran_test" ; $env:DATABASE_SSL="disable" ; node tools/diagnose-restrict.js
const crypto = require('crypto');
if (!process.env.DATABASE_URL) { console.log('SKIPPED: DATABASE_URL is not set.'); process.exit(2); }
const { createDb } = require('../server/db/pool'), { runMigrations } = require('../server/db/migrate');
const schema = 'sandbox_diag_' + crypto.randomBytes(4).toString('hex');
(async () => {
  const db = createDb({ url: process.env.DATABASE_URL, schema, ssl: process.env.DATABASE_SSL || 'auto' });
  try {
    await runMigrations(db, { schema });
    console.log('server_version:', (await db.query('SHOW server_version')).rows[0].server_version);
    const id = (await db.query("INSERT INTO customers (customer_no, email, email_norm, password_hash, full_name) VALUES ('MI-DIAGNOSE', 'd@example.com', 'd@example.com', 'h', 'Diag User') RETURNING id")).rows[0].id;
    await db.query('INSERT INTO wallets (customer_id) VALUES ($1)', [id]);
    const e = await db.query('DELETE FROM customers WHERE id = $1', [id]).then(() => null, x => x);
    if (!e) console.log('RESULT: the DELETE SUCCEEDED -> the wallet foreign key does not protect the customer (real defect)');
    else console.log('RESULT: refused. SQLSTATE=' + e.code + ' constraint=' + e.constraint + '\nmessage=' + e.message);
    console.log('customer still present:', (await db.query('SELECT count(*)::int AS n FROM customers WHERE id = $1', [id])).rows[0].n === 1, '| wallet still present:', (await db.query('SELECT count(*)::int AS n FROM wallets WHERE customer_id = $1', [id])).rows[0].n === 1);
  } finally { try { await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } catch (_) { /* ignore */ } await db.close(); }
})().catch(e => { console.log('ERROR:', e.message); process.exit(1); });
