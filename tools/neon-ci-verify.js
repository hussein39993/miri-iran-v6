'use strict';
// Neon CI checks (R6.5). Prints only booleans, names and counts of checks - never balances, customer data or URLs (public CI logs).
//   node tools/neon-ci-verify.js tls                       TLS with certificate verification against TARGET_URL
//   node tools/neon-ci-verify.js snapshot --out f.json     read-only snapshot of schema "sandbox" (written to a file, not printed)
//   node tools/neon-ci-verify.js compare --before f.json   after migrations: existing data unchanged, ledger consistent, audit chain intact
const fs = require('fs'), { Client } = require('pg');
const { createDb } = require('../server/db/pool'), { verifyChain } = require('../server/customers/audit');
const url = process.env.TARGET_URL, mode = process.argv[2], arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
if (!url) { console.error('TARGET_URL missing'); process.exit(1); }
const hide = s => String(s).replace(/postgres(ql)?:\/\/\S+/g, 'postgres://***');
async function tls() {
  const u = new URL(url);
  const c = new Client({ host: u.hostname, port: Number(u.port || 5432), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.slice(1),
    ssl: { rejectUnauthorized: true, servername: u.hostname }, connectionTimeoutMillis: 30000 });
  await c.connect();
  // Checked on the CLIENT socket: Neon terminates TLS at its proxy, so the server-side pg_stat_ssl view describes the proxy hop, not ours.
  const sock = c.connection && c.connection.stream, enc = !!(sock && sock.encrypted), authorized = !!(sock && sock.authorized), proto = sock && sock.getProtocol ? sock.getProtocol() : '?';
  const v = (await c.query('SHOW server_version')).rows[0].server_version;
  await c.end();
  if (!enc || !authorized) throw new Error('TLS not verified on the client socket (encrypted=' + enc + ', authorized=' + authorized + ')');
  console.log('TLS OK: client socket encrypted, certificate chain + hostname verified (rejectUnauthorized=true), ' + proto + ', PostgreSQL ' + v.split(' ')[0]);
  // the app path: server/db/pool.js sslFor() must also verify for Neon
  const { sslFor } = require('../server/db/pool'); const s = sslFor(url, 'auto');
  if (!s || s.rejectUnauthorized !== true) throw new Error('app pool would not verify the certificate');
  console.log('App pool TLS: certificate verification ON for ' + u.hostname.replace(/^ep-[a-z0-9-]+/, 'ep-***'));
  if (u.hostname.includes('-pooler')) throw new Error('pooler host: the app needs a DIRECT connection (search_path is per connection)');
  console.log('Direct connection (not the transaction pooler): OK');
}
async function snapshot(db) {
  const q = async s => (await db.query(s)).rows;
  const tables = (await q("SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'sandbox' AND c.relkind = 'r' ORDER BY 1")).map(r => r.t);
  const rows = {}; for (const t of tables) rows[t] = Number((await q('SELECT count(*)::bigint AS n FROM sandbox."' + t.replace(/"/g, '') + '"'))[0].n);
  const money = (await q('SELECT coalesce(sum(available_balance),0)::text a, coalesce(sum(reserved_balance),0)::text r, coalesce(sum(pending_balance),0)::text p FROM sandbox.wallets'))[0];
  const ledgerSum = (await q('SELECT coalesce(sum(amount),0)::text s, count(*)::int n FROM sandbox.wallet_transactions'))[0];
  const mismatched = Number((await q(`SELECT count(*)::int n FROM sandbox.wallets w LEFT JOIN (SELECT wallet_id, sum(delta_available) a, sum(delta_reserved) r, sum(delta_pending) p FROM sandbox.wallet_transactions GROUP BY wallet_id) t ON t.wallet_id = w.id
    WHERE w.available_balance <> coalesce(t.a,0) OR w.reserved_balance <> coalesce(t.r,0) OR w.pending_balance <> coalesce(t.p,0)`))[0].n);
  const migrations = (await q('SELECT version, name, checksum FROM sandbox.schema_migrations ORDER BY version')).map(r => r.version + ':' + r.name + ':' + r.checksum);
  const chain = await verifyChain(db);
  return { tables, rows, money, ledgerSum, mismatched, migrations, auditChainOk: chain.ok };
}
(async () => {
  if (mode === 'tls') return tls();
  const db = createDb({ url, schema: 'sandbox', ssl: 'auto' });
  try {
    const now = await snapshot(db);
    if (mode === 'snapshot') { fs.writeFileSync(arg('out'), JSON.stringify(now)); console.log('Snapshot: ' + now.tables.length + ' tables, ' + now.migrations.length + ' migrations, wallets matching ledger: ' + (now.mismatched === 0) + ', audit chain intact: ' + now.auditChainOk); if (now.mismatched || !now.auditChainOk) process.exitCode = 2; return; }
    if (mode === 'compare') {
      const before = JSON.parse(fs.readFileSync(arg('before'), 'utf8')), diffs = [];
      // schema_migrations grows by design; it is checked separately below (every earlier version, name and checksum must be unchanged)
      for (const t of before.tables) if (t !== 'schema_migrations' && now.rows[t] !== before.rows[t]) diffs.push(t + ' row count changed');
      if (now.rows.schema_migrations !== before.rows.schema_migrations + now.migrations.filter(m => !before.migrations.includes(m)).length) diffs.push('schema_migrations rows do not match the applied migrations');
      if (JSON.stringify(now.money) !== JSON.stringify(before.money)) diffs.push('wallet balances changed');
      if (JSON.stringify(now.ledgerSum) !== JSON.stringify(before.ledgerSum)) diffs.push('ledger changed');
      if (now.mismatched) diffs.push(now.mismatched + ' wallet(s) do not match their ledger');
      if (!now.auditChainOk) diffs.push('audit chain broken');
      for (const m of before.migrations) if (!now.migrations.includes(m)) diffs.push('migration changed or missing: ' + m.split(':').slice(0, 2).join(':'));
      const added = now.migrations.filter(m => !before.migrations.includes(m)).map(m => m.split(':').slice(0, 2).join(':'));
      console.log('New migrations applied on the test branch: ' + (added.join(', ') || 'none'));
      console.log('New tables: ' + (now.tables.filter(t => !before.tables.includes(t)).join(', ') || 'none'));
      if (diffs.length) { console.log('COMPARE FAILED: ' + diffs.join('; ')); process.exitCode = 2; } else console.log('COMPARE OK: existing rows, balances, ledger, migration checksums unchanged; wallets match ledger; audit chain intact');
    }
  } finally { await db.close(); }
})().catch(e => { console.error('neon-ci-verify failed: ' + hide(e.message)); process.exitCode = 1; });
