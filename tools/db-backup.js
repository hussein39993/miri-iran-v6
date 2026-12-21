'use strict';
// Miri Iran V6 - PostgreSQL backup + restore verification (read-only on the source database).
//
//   node tools/db-backup.js backup  --out <folder>
//       Source = DATABASE_URL. Writes <folder>/miri-db-<UTC time>.dump (pg_dump custom format, every schema, roles/owners omitted)
//       and <folder>/miri-db-<UTC time>.manifest.json (row count of every table + money totals + SHA-256 of the dump).
//       The source is only read (pg_dump runs in one REPEATABLE READ snapshot; the counts are read in a READ ONLY transaction).
//
//   node tools/db-backup.js verify  --dump <file.dump> --manifest <file.manifest.json>
//       Target = RESTORE_DATABASE_URL (must be EMPTY and must be a disposable database: name contains "restore" or "verify",
//       or CONFIRM_RESTORE_TARGET=yes). Restores the dump there and compares every row count and money total with the manifest.
//       Exit code 0 only when everything matches.
//
// Passwords never appear on the command line or in logs: the URL is split into PGHOST / PGUSER / PGPASSWORD ... environment variables.
// Needs pg_dump / pg_restore with a major version >= the server's (Render PostgreSQL 18 -> PostgreSQL 18 client tools).
const { spawnSync } = require('child_process'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { Client } = require('pg');

const args = process.argv.slice(2), mode = args[0], opt = k => { const i = args.indexOf('--' + k); return i > 0 ? args[i + 1] : undefined; };
const die = m => { console.error('ERROR: ' + m); process.exit(1); };
const redact = s => String(s || '').replace(/postgres(ql)?:\/\/[^\s'"]+/gi, 'postgres://***');

function pgEnv(url) {
  let u; try { u = new URL(url); } catch (_) { die('the database URL is not valid.'); }
  if (!/^postgres(ql)?:$/.test(u.protocol)) die('the database URL must start with postgres:// or postgresql://');
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname) || u.hostname.startsWith('/');
  // R6.5 TLS review: every remote host gets full certificate + hostname verification (libpq verify-full with the system CA store),
  // except Render's database hosts, whose certificate chain is not established as publicly trusted (encrypted, not verified - documented).
  const render = /\.render\.com$/.test(u.hostname);
  let ssl = u.searchParams.get('sslmode') || process.env.PGSSLMODE || (local ? 'disable' : 'require');
  if (!local && !render && ['require', 'prefer', 'allow'].includes(ssl)) ssl = 'verify-full';
  return { ...process.env, ...(ssl === 'verify-full' && !process.env.PGSSLROOTCERT ? { PGSSLROOTCERT: 'system' } : {}), PGSSLVERIFY: render ? 'encrypt-only' : (ssl === 'disable' ? 'none' : 'verify'), PGHOST: u.hostname.replace(/^\[|\]$/g, ''), PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)), PGSSLMODE: ssl, PGCONNECT_TIMEOUT: '20' };
}
function client(url) {
  const e = pgEnv(url);
  return new Client({ host: e.PGHOST, port: +e.PGPORT, user: e.PGUSER, password: e.PGPASSWORD, database: e.PGDATABASE,
    ssl: e.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: e.PGSSLVERIFY === 'verify', servername: e.PGHOST }, connectionTimeoutMillis: 20000 });
}
function run(cmd, argv, env) {
  const r = spawnSync(cmd, argv, { env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error) die(cmd + ' could not start (' + r.error.code + '). Install the PostgreSQL client tools.');
  if (r.status !== 0) die(cmd + ' failed (exit ' + r.status + '): ' + redact((r.stderr || '').trim().split('\n').slice(-5).join(' | ')));
  return r;
}
const sha256 = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const qi = s => '"' + String(s).replace(/"/g, '""') + '"';

// Every user table (all schemas except the system ones) with its exact row count, plus money totals and migration checksums when those tables exist.
async function inventory(c) {
  const tables = (await c.query(`SELECT n.nspname AS s, c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg\\_%' ORDER BY 1, 2`)).rows;
  const rows = {}, money = {};
  for (const { s, t } of tables) rows[s + '.' + t] = Number((await c.query(`SELECT count(*)::bigint AS n FROM ${qi(s)}.${qi(t)}`)).rows[0].n);
  for (const s of [...new Set(tables.map(x => x.s))]) {
    const has = t => tables.some(x => x.s === s && x.t === t);
    if (has('wallets')) {
      const w = (await c.query(`SELECT COALESCE(sum(available_balance),0)::text AS a, COALESCE(sum(reserved_balance),0)::text AS r, COALESCE(sum(pending_balance),0)::text AS p FROM ${qi(s)}.wallets`)).rows[0];
      money[s + '.wallets'] = { available: w.a, reserved: w.r, pending: w.p };
    }
    if (has('schema_migrations')) {
      // migration fingerprints: version, name and checksum of every applied migration must survive the round trip unchanged
      money[s + '.schema_migrations'] = (await c.query(`SELECT version, name, checksum FROM ${qi(s)}.schema_migrations ORDER BY version`)).rows.map(r => r.version + ':' + r.name + ':' + r.checksum);
    }
    if (has('wallet_transactions')) {
      const t = (await c.query(`SELECT COALESCE(sum(amount),0)::text AS total, COALESCE(max(created_at)::text,'') AS last FROM ${qi(s)}.wallet_transactions`)).rows[0];
      money[s + '.wallet_transactions'] = { amountSum: t.total, lastEntryAt: t.last };
    }
  }
  return { rows, money };
}

async function backup() {
  const url = process.env.DATABASE_URL; if (!url) die('set DATABASE_URL (the SOURCE database).');
  const out = opt('out') || 'backups'; fs.mkdirSync(out, { recursive: true });
  // keep backups out of git (the repository is public): the folder ignores itself
  if (!fs.existsSync(path.join(out, '.gitignore'))) fs.writeFileSync(path.join(out, '.gitignore'), '*\n');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z'), base = path.join(out, 'miri-db-' + stamp);
  const env = pgEnv(url), c = client(url); await c.connect();
  let server, inv;
  try {
    server = (await c.query('SHOW server_version')).rows[0].server_version;
    const tool = run('pg_dump', ['--version'], env).stdout.trim(), tMajor = +(tool.match(/(\d+)\.\d+/) || [])[1], sMajor = +String(server).split('.')[0];
    if (tMajor < sMajor) die('pg_dump ' + tMajor + ' is older than the server (' + sMajor + '). Install PostgreSQL ' + sMajor + ' client tools.');
    // Counts first, then the dump. Both read-only. Writes made between the two show up as a count difference in verify (re-run when quiet).
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); inv = await inventory(c); await c.query('COMMIT');
  } finally { await c.end(); }
  run('pg_dump', ['--format=custom', '--compress=9', '--no-owner', '--no-privileges', '--serializable-deferrable', '--file=' + base + '.dump'], env);
  const manifest = { tool: 'miri-iran-v6 tools/db-backup.js', createdAtUtc: new Date().toISOString(), serverVersion: server, source: { host: env.PGHOST, database: env.PGDATABASE },
    dumpFile: path.basename(base + '.dump'), dumpBytes: fs.statSync(base + '.dump').size, dumpSha256: sha256(base + '.dump'), tables: Object.keys(inv.rows).length, rowsTotal: Object.values(inv.rows).reduce((a, b) => a + b, 0), ...inv };
  fs.writeFileSync(base + '.manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  console.log('BACKUP OK  ' + manifest.dumpFile + '  ' + manifest.dumpBytes + ' bytes  ' + manifest.tables + ' tables  ' + manifest.rowsTotal + ' rows  sha256 ' + manifest.dumpSha256);
  console.log('MANIFEST   ' + path.basename(base + '.manifest.json'));
}

async function verify() {
  const dump = opt('dump'), mf = opt('manifest'), url = process.env.RESTORE_DATABASE_URL;
  if (!dump || !mf) die('use: verify --dump <file.dump> --manifest <file.manifest.json>');
  if (!url) die('set RESTORE_DATABASE_URL (an EMPTY, disposable target database - never the live one).');
  const manifest = JSON.parse(fs.readFileSync(mf, 'utf8')), env = pgEnv(url);
  if (process.env.DATABASE_URL && pgEnv(process.env.DATABASE_URL).PGHOST === env.PGHOST && pgEnv(process.env.DATABASE_URL).PGDATABASE === env.PGDATABASE) die('the restore target is the SOURCE database. Refused.');
  if (!/restore|verify/i.test(env.PGDATABASE) && process.env.CONFIRM_RESTORE_TARGET !== 'yes') die('target database name must contain "restore" or "verify" (or set CONFIRM_RESTORE_TARGET=yes).');
  const got = sha256(dump); if (got !== manifest.dumpSha256) die('dump SHA-256 ' + got + ' does not match the manifest ' + manifest.dumpSha256 + ' (file damaged or wrong file).');
  const c = client(url); await c.connect();
  try {
    const used = (await c.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg\\_%'`)).rows[0].n;
    if (used) die('the restore target is not empty (' + used + ' tables). Use a new empty database.');
  } finally { await c.end(); }
  run('pg_restore', ['--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction', '--dbname=' + env.PGDATABASE, dump], env);
  const c2 = client(url); await c2.connect(); let inv; try { inv = await inventory(c2); } finally { await c2.end(); }
  const diffs = [];
  // Values (counts, balances) are printed only with BACKUP_VERBOSE=1: CI logs of a public repository show table names only.
  const show = process.env.BACKUP_VERBOSE === '1', val = (a, b) => show ? ': manifest ' + JSON.stringify(a) + ', restored ' + JSON.stringify(b) : ': differs';
  for (const [k, n] of Object.entries(manifest.rows)) if (inv.rows[k] !== n) diffs.push(k + ' row count' + val(n, inv.rows[k]));
  for (const k of Object.keys(inv.rows)) if (!(k in manifest.rows)) diffs.push(k + ': table not in manifest');
  for (const [k, v] of Object.entries(manifest.money)) if (JSON.stringify(inv.money[k]) !== JSON.stringify(v)) diffs.push(k + val(v, inv.money[k]));
  const total = Object.values(inv.rows).reduce((a, b) => a + b, 0);
  if (diffs.length) { console.log('RESTORE VERIFY FAILED (' + diffs.length + ' difference(s))'); diffs.forEach(d => console.log('  ' + d)); process.exit(2); }
  console.log('RESTORE VERIFY OK  ' + Object.keys(inv.rows).length + ' tables, ' + total + ' rows, money totals and migration checksums identical, dump sha256 ' + got);
}

if (require.main === module) {
  (mode === 'backup' ? backup() : mode === 'verify' ? verify() : Promise.resolve(die('first argument must be backup or verify.')))
    .catch(e => die(redact(e && e.message)));
}
module.exports = { pgEnv, redact };
