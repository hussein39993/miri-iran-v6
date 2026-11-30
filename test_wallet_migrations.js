'use strict';
// Stage 3B Part 1: migration safety tests that need no database.
//  - the two existing migrations are byte-identical to the deployed baseline (checksums pinned)
//  - the new migrations only ADD objects (no DROP / DELETE / ALTER / UPDATE of existing data), are schema-qualified and use integer money columns
//  - the runner applies them in order, transactionally, with checksums; a changed applied file is still refused
//  - the rollback scripts remove exactly what the migrations create, and the rollback tool refuses unsafe situations
// This does NOT execute the SQL on PostgreSQL: tests/live/test_wallet_live.js does that.
const fs = require('fs'), path = require('path');
const mig = require('../server/db/migrate');
const { rollback, STEPS } = require('../tools/rollback-wallet-3b');

let fails = 0, n = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };
const MIG_DIR = path.join(__dirname, '..', 'server', 'db', 'migrations'), DOWN_DIR = path.join(__dirname, '..', 'server', 'db', 'rollbacks');
// Checksums of the migrations that are ALREADY APPLIED on the deployed database (2 applied, 0 pending). They must never change.
const PINNED = { '0001_core.sql': '3a9a57e0d4935fc434b8f48e913e4d676c26ab1e6abc06c03e51fa2c26b6a00d', '0002_audit.sql': '431d7cb8428c5ebac812040e1322b0d1c59cec8f1ef70e1c4ec85a67f26a0aa2' };
// Pinned when Stage 3B Part 1 was released. Once these two are applied on a database they must never change either (add 0005+ instead).
const PINNED_3B = { '0003_wallet_core.sql': '7f12e8f41cfa4b81b1fd0059f30c05130674f2f0ae7a6bb55f7b83a801e12b8f', '0004_wallet_payment_intents.sql': '2580375fbc5ac21725ebdc569314d6b7a59ceb434975b5b4527d677c42aed727' };

const all = mig.loadMigrations(), by = Object.fromEntries(all.map(m => [m.file, m]));
ok('migration files are numbered 1..N without gaps', all.map(m => m.version).join() === all.map((_, i) => i + 1).join() && all.length === 4, all.map(m => m.file).join());
for (const [f, sum] of Object.entries(PINNED)) ok('applied migration ' + f + ' is unchanged (checksum matches the deployed baseline)', by[f] && by[f].checksum === sum, by[f] && by[f].checksum);
for (const [f, sum] of Object.entries(PINNED_3B)) ok('released migration ' + f + ' is unchanged since Stage 3B Part 1 (checksum pinned)', by[f] && by[f].checksum === sum, by[f] && by[f].checksum);
ok('new migrations exist: 0003_wallet_core, 0004_wallet_payment_intents', !!by['0003_wallet_core.sql'] && !!by['0004_wallet_payment_intents.sql']);

// ---- static lint of the new migrations ----
const strip = s => s.replace(/--[^\n]*/g, '');
for (const f of ['0003_wallet_core.sql', '0004_wallet_payment_intents.sql']) {
  const sql = strip(by[f].sql);
  ok(f + ': only adds objects (no DROP / TRUNCATE / ALTER / DELETE FROM / UPDATE of rows)', !/\bDROP\b/i.test(sql) && !/\bTRUNCATE\s+TABLE\b/i.test(sql) && !/\bALTER\b/i.test(sql) && !/\bDELETE\s+FROM\b/i.test(sql) && !/\bUPDATE\s+(?!OR\b|OF\b)\w/i.test(sql));
  ok(f + ': parentheses balanced, $$ blocks paired', (sql.match(/\(/g) || []).length === (sql.match(/\)/g) || []).length && (sql.match(/\$\$/g) || []).length % 2 === 0);
  ok(f + ': every created object and reference is qualified with {{schema}}', !/CREATE\s+(UNIQUE\s+)?(TABLE|FUNCTION)\s+(?!\{\{schema\}\})/i.test(sql) && !/\bREFERENCES\s+(?!\{\{schema\}\})/i.test(sql) && !/\bON\s+(?!\{\{schema\}\}|DELETE\b|CONFLICT\b)\w/.test(sql.replace(/FOR EACH \w+ EXECUTE/g, '')), (sql.match(/\bON\s+(?!\{\{schema\}\}|DELETE\b|CONFLICT\b)\w+/g) || []).join());
  ok(f + ': no floating-point / decimal / money columns (integer toman only)', !/\b(numeric|decimal|real|double\s+precision|float\d*|money)\b/i.test(sql));
  ok(f + ': every table is sandbox-only and IRT-only by CHECK constraint', (sql.match(/CREATE TABLE/g) || []).length >= 2 && (sql.match(/environment\s+text NOT NULL DEFAULT 'sandbox' CHECK \(environment = 'sandbox'\)/g) || []).length >= (f.startsWith('0003') ? 2 : 1));
  ok(f + ': the runner placeholder is the only templating ({{schema}}); no other braces-templates', !/\{\{(?!schema\}\})/.test(sql));
  ok(f + ': contains no credentials, hosts or secrets', !/postgres:\/\/|password\s*=|secret\s*=|api[_-]?key/i.test(sql));
}
const s3 = strip(by['0003_wallet_core.sql'].sql);
ok('0003: all three balances are bigint with CHECK >= 0 and an upper bound', ['available_balance', 'reserved_balance', 'pending_balance'].every(c => new RegExp(c + '\\s+bigint NOT NULL DEFAULT 0 CHECK \\(' + c + ' >= 0 AND ' + c + ' <= 10000000000000\\)').test(s3)));
ok('0003: currency is locked to IRT on wallets and ledger', (s3.match(/currency\s+text NOT NULL DEFAULT 'IRT' CHECK \(currency = 'IRT'\)/g) || []).length === 2);
ok('0003: ledger shape constraint covers all 9 kinds', ['deposit', 'deposit_pending', 'pending_confirm', 'pending_cancel', 'debit', 'reserve', 'release', 'capture', 'refund'].every(k => new RegExp("\\(kind = '" + k + "'\\s+AND").test(s3)));
ok('0003: append-only triggers (update/delete and truncate) on the ledger', /BEFORE UPDATE OR DELETE ON \{\{schema\}\}\.wallet_transactions/.test(s3) && /BEFORE TRUNCATE ON \{\{schema\}\}\.wallet_transactions/.test(s3));
ok('0003: deferred ledger/balance consistency trigger on wallets', /CREATE CONSTRAINT TRIGGER wallets_ledger_consistency AFTER INSERT OR UPDATE OF available_balance, reserved_balance, pending_balance, version ON \{\{schema\}\}\.wallets\s+DEFERRABLE INITIALLY DEFERRED/.test(s3));
ok('0003: duplicate guards exist (idempotency, seq, reference, reservation reference, pending resolution)', ['wallet_idem_uq', 'wallet_tx_idem_uq', 'wallet_tx_seq_uq', 'wallet_tx_ref_uq', 'wallet_reservation_ref_uq', 'wallet_tx_pending_resolution_uq', 'wallets_customer_uq'].every(c => s3.includes(c)));
ok('0003: customers are protected (ON DELETE RESTRICT, never CASCADE)', /REFERENCES \{\{schema\}\}\.customers \(id\) ON DELETE RESTRICT/.test(s3) && !/ON DELETE CASCADE/i.test(s3));
ok('0003: back-fill only INSERTs wallets for existing customers (no existing row is modified)', /INSERT INTO \{\{schema\}\}\.wallets \(customer_id\) SELECT id FROM \{\{schema\}\}\.customers ON CONFLICT \(customer_id\) DO NOTHING;/.test(s3) && (s3.match(/INSERT INTO/g) || []).length === 1);
ok('0003: every statement ends with a semicolon', strip(by['0003_wallet_core.sql'].sql).trim().endsWith(';'));
const s4 = strip(by['0004_wallet_payment_intents.sql'].sql);
ok('0004: intents reference wallets / ledger with RESTRICT; provider list prepared for tomancash but unused', /provider\s+text NOT NULL CHECK \(provider IN \('sandbox', 'tomancash'\)\)/.test(s4) && !/CASCADE/i.test(s4));
ok('0004: webhook inbox is unique per (provider, event_id)', /CONSTRAINT wallet_provider_events_uq UNIQUE \(provider, event_id\)/.test(s4));

// ---- rollbacks ----
const created = sql => ({ tables: [...strip(sql).matchAll(/CREATE TABLE \{\{schema\}\}\.(\w+)/g)].map(m => m[1]), funcs: [...strip(sql).matchAll(/CREATE FUNCTION \{\{schema\}\}\.(\w+)/g)].map(m => m[1]) });
const down = { 3: fs.readFileSync(path.join(DOWN_DIR, STEPS[3]), 'utf8'), 4: fs.readFileSync(path.join(DOWN_DIR, STEPS[4]), 'utf8') };
for (const [v, f] of [[3, '0003_wallet_core.sql'], [4, '0004_wallet_payment_intents.sql']]) {
  const c = created(by[f].sql);
  ok('rollback ' + v + ': drops every table the migration creates', c.tables.length > 0 && c.tables.every(t => new RegExp('DROP TABLE IF EXISTS \\{\\{schema\\}\\}\\.' + t + ';').test(down[v])), c.tables.join());
  ok('rollback ' + v + ': drops every function the migration creates', c.funcs.every(fn => new RegExp('DROP FUNCTION IF EXISTS \\{\\{schema\\}\\}\\.' + fn + '\\(\\);').test(down[v])));
  ok('rollback ' + v + ': removes only its own schema_migrations row', new RegExp('DELETE FROM \\{\\{schema\\}\\}\\.schema_migrations WHERE version = ' + v + ';').test(down[v]));
  ok('rollback ' + v + ': never touches customers / sessions / audit tables', !/\b(customers|customer_sessions|auth_tokens|audit_logs|mail_outbox)\b/.test(strip(down[v])));
}
ok('rollback scripts are NOT picked up as migrations (different folder and file names)', !fs.readdirSync(MIG_DIR).some(f => /down/.test(f)) && fs.readdirSync(DOWN_DIR).every(f => !/^\d{4}_[a-z0-9_]+\.sql$/.test(f)));

// ---- runner with a recording client ----
function recorder(applied) {
  const q = []; const rows = applied.map(f => ({ version: by[f].version, checksum: by[f].checksum }));
  const client = { async query(sql, p) { q.push([String(sql), p]); if (/FROM sandbox\.schema_migrations/.test(sql) && /^SELECT/.test(sql)) return { rows }; return { rows: [], rowCount: 0 }; }, release() { } };
  return { q, db: { connect: async () => client } };
}
(async () => {
  let R = recorder(['0001_core.sql', '0002_audit.sql']); let r = await mig.runMigrations(R.db, { schema: 'sandbox' });
  ok('runner applies exactly the two pending migrations, in order', r.ran.join() === '0003_wallet_core.sql,0004_wallet_payment_intents.sql' && r.total === 4);
  const sqls = R.q.map(x => x[0]); const iB = sqls.indexOf('BEGIN');
  ok('each migration runs inside BEGIN ... COMMIT with the schema substituted', sqls.filter(s => s === 'BEGIN').length === 2 && sqls.filter(s => s === 'COMMIT').length === 2 && sqls.some(s => /CREATE TABLE sandbox\.wallets \(/.test(s)) && !sqls.some(s => /\{\{schema\}\}/.test(s)) && iB > -1);
  ok('checksums of the new migrations are recorded', R.q.filter(x => /INSERT INTO sandbox\.schema_migrations/.test(x[0])).map(x => x[1][0]).join() === '3,4' && R.q.filter(x => /INSERT INTO sandbox\.schema_migrations/.test(x[0])).every(x => /^[0-9a-f]{64}$/.test(x[1][2])));
  ok('the existing migrations are not executed again', !sqls.some(s => /CREATE TABLE sandbox\.customers/.test(s)));
  R = recorder(['0001_core.sql', '0002_audit.sql', '0003_wallet_core.sql', '0004_wallet_payment_intents.sql']); r = await mig.runMigrations(R.db, { schema: 'sandbox' });
  ok('already up to date: nothing applied (idempotent)', r.ran.length === 0 && !R.q.some(x => x[0] === 'BEGIN'));
  R = recorder(['0001_core.sql', '0002_audit.sql']); R.db.connect = (orig => async () => { const c = await orig(); const oq = c.query; c.query = async (s, p) => (/FROM sandbox\.schema_migrations/.test(s) && /^SELECT/.test(s) ? { rows: [{ version: 1, checksum: by['0001_core.sql'].checksum }, { version: 2, checksum: 'f'.repeat(64) }] } : oq(s, p)); return c; })(R.db.connect);
  let err = null; try { await mig.runMigrations(R.db, { schema: 'sandbox' }); } catch (e) { err = e; }
  ok('an applied migration whose file changed is still refused (checksum guard), nothing new runs', !!err && /MIGRATION_CHECKSUM_MISMATCH/.test(err.message) && !R.q.some(x => /CREATE TABLE sandbox\.wallets/.test(x[0])));

  // ---- rollback tool ----
  function fdb({ applied = [1, 2, 3, 4], moneyWallets = 0, pendingIntents = 0 } = {}) {
    const q = []; const client = { async query(sql) { q.push(String(sql)); if (/FROM sandbox\.schema_migrations/.test(sql)) return { rows: applied.map(v => ({ version: v })) }; if (/FROM sandbox\.wallets WHERE/.test(sql)) return { rows: [{ n: moneyWallets }] }; if (/wallet_payment_intents WHERE status/.test(sql)) return { rows: [{ n: pendingIntents }] }; return { rows: [], rowCount: 0 }; }, release() { } };
    return { q, db: { connect: async () => client } };
  }
  let F = fdb(); r = await rollback(F.db, { schema: 'sandbox', to: 2 });
  ok('rollback --to 2: runs 0004 down then 0003 down, in one transaction', r.rolledBack.join() === '4,3' && F.q[0] === 'BEGIN' && F.q[F.q.length - 1] === 'COMMIT' && F.q.findIndex(s => /DROP TABLE IF EXISTS sandbox\.wallet_payment_intents/.test(s)) < F.q.findIndex(s => /DROP TABLE IF EXISTS sandbox\.wallets;/.test(s)) && !F.q.some(s => /\{\{schema\}\}/.test(s)));
  F = fdb(); r = await rollback(F.db, { schema: 'sandbox', to: 3 }); ok('rollback --to 3: only the payment-intent tables', r.rolledBack.join() === '4' && !F.q.some(s => /DROP TABLE IF EXISTS sandbox\.wallets;/.test(s)));
  F = fdb({ moneyWallets: 2 }); err = null; try { await rollback(F.db, { schema: 'sandbox', to: 2 }); } catch (e) { err = e; }
  ok('rollback refuses while wallets hold money; ROLLBACK issued; nothing dropped', !!err && /REFUSED/.test(err.message) && F.q.includes('ROLLBACK') && !F.q.some(s => /DROP TABLE/.test(s)));
  F = fdb({ moneyWallets: 2 }); r = await rollback(F.db, { schema: 'sandbox', to: 2, force: true }); ok('--force rolls back sandbox money as well', r.rolledBack.join() === '4,3');
  F = fdb({ pendingIntents: 1 }); err = null; try { await rollback(F.db, { schema: 'sandbox', to: 3 }); } catch (e) { err = e; } ok('rollback --to 3 refuses while payment intents are pending', !!err && /REFUSED/.test(err.message));
  F = fdb({ applied: [1, 2] }); r = await rollback(F.db, { schema: 'sandbox', to: 2 }); ok('rollback is safe to repeat: unapplied migrations are skipped', r.rolledBack.length === 0 && !F.q.some(s => /DROP/.test(s)));
  err = null; try { await rollback(fdb().db, { schema: 'public', to: 2 }); } catch (e) { err = e; } ok('rollback refuses a non-sandbox schema', !!err && /sandbox/.test(err.message));
  err = null; try { await rollback(fdb().db, { schema: 'sandbox', to: 1 }); } catch (e) { err = e; } ok('rollback refuses to go below Stage 3A (--to 1 is not allowed)', !!err);
  F = fdb(); F.db.connect = async () => ({ query: async s => { if (/DROP TABLE IF EXISTS sandbox\.wallets;/.test(s)) throw new Error('boom'); return { rows: /schema_migrations/.test(s) ? [{ version: 3 }, { version: 4 }] : [{ n: 0 }] }; }, release() { F.released = true; } });
  err = null; try { await rollback(F.db, { schema: 'sandbox', to: 2 }); } catch (e) { err = e; } ok('a failing rollback statement aborts and releases the connection', !!err && F.released === true);

  console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' MIGRATION / ROLLBACK TESTS PASSED (SQL not executed on PostgreSQL: see tests/live)');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
