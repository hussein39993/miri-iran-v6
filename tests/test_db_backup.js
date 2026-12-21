'use strict';
// tools/db-backup.js: credential handling (no database needed) + optional real round trip on a disposable local PostgreSQL.
//   Round trip: BACKUP_QA_SOURCE_URL=postgres://...@127.0.0.1/<db with data>  BACKUP_QA_RESTORE_URL=postgres://...@127.0.0.1/<empty db named *restore*>
const { test } = require('node:test'), assert = require('node:assert/strict'), { spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { pgEnv, redact } = require('../tools/db-backup');
const TOOL = path.join(__dirname, '..', 'tools', 'db-backup.js');
const run = (args, env) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });

test('URL is split into PG* variables; remote defaults to sslmode=require, loopback to disable', () => {
  const e = pgEnv('postgresql://u%40x:p%23ss@dpg-abc.oregon-postgres.render.com/miri_db');
  assert.deepEqual([e.PGHOST, e.PGPORT, e.PGUSER, e.PGPASSWORD, e.PGDATABASE, e.PGSSLMODE], ['dpg-abc.oregon-postgres.render.com', '5432', 'u@x', 'p#ss', 'miri_db', 'require']);
  assert.equal(pgEnv('postgres://u:p@127.0.0.1:5433/x').PGSSLMODE, 'disable');
});
test('TLS: Neon and other remote hosts are fully verified (verify-full + system CAs); only Render stays encrypt-only', () => {
  const n = pgEnv('postgresql://u:p@ep-x.c-5.us-west-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require');
  assert.equal(n.PGSSLMODE, 'verify-full'); assert.equal(n.PGSSLROOTCERT, 'system'); assert.equal(n.PGSSLVERIFY, 'verify');
  const r = pgEnv('postgresql://u:p@dpg-abc.oregon-postgres.render.com/db'); assert.equal(r.PGSSLMODE, 'require'); assert.equal(r.PGSSLVERIFY, 'encrypt-only');
  assert.equal(pgEnv('postgres://u:p@db.example.org/x?sslmode=verify-ca').PGSSLMODE, 'verify-ca', 'an explicit stronger mode is kept');
});
test('redact hides any database URL', () => assert.equal(redact('failed for postgres://u:TOPSECRET@h/db now'), 'failed for postgres://*** now'));
test('a failing backup never prints the password', () => {
  const r = run(['backup', '--out', fs.mkdtempSync(path.join(os.tmpdir(), 'bk-'))], { DATABASE_URL: 'postgres://u:TOPSECRET@127.0.0.1:1/x' });
  assert.notEqual(r.status, 0); assert.doesNotMatch(r.stdout + r.stderr, /TOPSECRET/);
});
test('verify refuses without a target, and refuses a target that is not named as disposable', () => {
  assert.match(run(['verify', '--dump', 'a', '--manifest', 'b'], {}).stderr, /RESTORE_DATABASE_URL/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-')), m = path.join(dir, 'm.json'); fs.writeFileSync(m, '{}');
  assert.match(run(['verify', '--dump', m, '--manifest', m], { RESTORE_DATABASE_URL: 'postgres://u:p@127.0.0.1/live_db' }).stderr, /restore" or "verify"/);
  assert.match(run(['verify', '--dump', m, '--manifest', m], { DATABASE_URL: 'postgres://u:p@127.0.0.1/a_restore', RESTORE_DATABASE_URL: 'postgres://u:p@127.0.0.1/a_restore' }).stderr, /SOURCE database/);
});
test('restore differences never print balances or counts unless BACKUP_VERBOSE=1', () => {
  const src = fs.readFileSync(TOOL, 'utf8');
  assert.match(src, /BACKUP_VERBOSE === '1'/); assert.doesNotMatch(src, /diffs\.push\(k \+ ': money manifest '/);
});
test('real round trip: backup, restore into an empty database, identical counts and money', { skip: !(process.env.BACKUP_QA_SOURCE_URL && process.env.BACKUP_QA_RESTORE_URL) }, () => {
  for (const u of [process.env.BACKUP_QA_SOURCE_URL, process.env.BACKUP_QA_RESTORE_URL]) assert.ok(['127.0.0.1', 'localhost'].includes(new URL(u).hostname), 'loopback databases only');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-')), b = run(['backup', '--out', dir], { DATABASE_URL: process.env.BACKUP_QA_SOURCE_URL });
  assert.equal(b.status, 0, b.stderr); const dump = fs.readdirSync(dir).find(f => f.endsWith('.dump')), mf = dump.replace(/\.dump$/, '.manifest.json');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, mf), 'utf8')); assert.ok(manifest.rowsTotal > 0, 'source has data');
  const v = run(['verify', '--dump', path.join(dir, dump), '--manifest', path.join(dir, mf)], { RESTORE_DATABASE_URL: process.env.BACKUP_QA_RESTORE_URL });
  assert.equal(v.status, 0, v.stdout + v.stderr); assert.match(v.stdout, /RESTORE VERIFY OK/);
});
