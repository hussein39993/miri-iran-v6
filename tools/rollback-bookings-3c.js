'use strict';
// ROLLBACK of the Stage 3C booking tables (SANDBOX only): removes migration 0005 and ALL booking data. Wallets, balances, ledger, accounts are untouched.
//   PowerShell:  npm.cmd run db:rollback-3c -- --yes-delete-booking-data          (removes 0006 only)
//                npm.cmd run db:rollback-3c -- --yes-delete-booking-data --all    (removes 0006 and 0005)
// Refuses while any booking is not finished (money may still be held for it) or while wallet reservations are linked to bookings, unless --force (sandbox test money only).
const fs = require('fs'), path = require('path');
const { SCHEMA_RE } = require('../server/db/pool');
const DIR = path.join(__dirname, '..', 'server', 'db', 'rollbacks-3c'), FILES = { 6: path.join(DIR, '0006_booking_passengers.down.sql'), 5: path.join(DIR, '0005_bookings.down.sql') }, LOCK_ID = 727001;
// to: 5 (default) removes only 0006 (milestone 2 passengers); to: 4 removes 0006 and 0005 (all Stage 3C tables). Wallets, ledger and accounts are never touched.
async function rollback(db, { schema, force = false, to = 5, files = FILES, log = () => { } }) {
  if (to !== 5 && to !== 4) throw new Error('to must be 5 or 4');
  if (!SCHEMA_RE.test(schema) || !/^sandbox/.test(schema)) throw new Error('Refused: only a schema whose name starts with "sandbox" can be rolled back.');
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    try {
      await c.query('SELECT pg_advisory_xact_lock($1)', [LOCK_ID]); await c.query('SET LOCAL search_path TO ' + schema + ', public');
      const has = async v => (await c.query('SELECT 1 FROM ' + schema + '.schema_migrations WHERE version = $1', [v])).rowCount === 1;
      const todo = [6, 5].filter(v => v > to); const present = []; for (const v of todo) if (await has(v)) present.push(v);
      if (!present.length) { await c.query('ROLLBACK'); return { rolledBack: false, reason: 'nothing to roll back' }; }
      if (!force) {
        if (present.includes(5) || present.includes(6)) await c.query('SELECT 1 FROM ' + schema + '.flight_bookings LIMIT 1');
        const open = (await c.query("SELECT count(*)::int AS n FROM " + schema + ".flight_bookings WHERE status NOT IN ('failed','expired','cancelled','completed')")).rows[0].n;
        if (open > 0) throw new Error('Refused: ' + open + ' booking(s) are not finished and may still hold money. Resolve them first, or use --force (sandbox test money only).');
        const held = (await c.query("SELECT count(*)::int AS n FROM " + schema + ".wallet_reservations r JOIN " + schema + ".flight_bookings b ON b.reservation_id = r.id WHERE r.status = 'active'")).rows[0].n;
        if (held > 0) throw new Error('Refused: ' + held + ' active wallet reservation(s) belong to bookings. Release them first, or use --force.');
      }
      for (const v of present) await c.query(fs.readFileSync(files[v], 'utf8').replace(/\r\n/g, '\n').replace(/\{\{schema\}\}/g, schema));
      await c.query('COMMIT'); log('rolled back ' + present.map(v => '000' + v).join(', ')); return { rolledBack: true, removed: present };
    } catch (e) { try { await c.query('ROLLBACK'); } catch (_) { /* ignore */ } throw e; }
  } finally { c.release(); }
}
module.exports = { rollback };
if (require.main === module) {
  (async () => {
    if (!process.argv.includes('--yes-delete-booking-data')) { console.error('Add --yes-delete-booking-data to confirm. This deletes ALL booking records (sandbox).'); process.exit(1); }
    const { loadAccountsConfig } = require('../server/customers/config'), { createDb } = require('../server/db/pool'), cfg = loadAccountsConfig();
    const db = createDb({ url: cfg.databaseUrl, schema: cfg.schema, ssl: cfg.databaseSsl });
    try { console.log(JSON.stringify(await rollback(db, { schema: cfg.schema, force: process.argv.includes('--force'), to: process.argv.includes('--all') ? 4 : 5, log: m => console.log(m) }))); } catch (e) { console.error(e.message); process.exitCode = 1; } finally { await db.close(); }
  })();
}
