'use strict';
// Stage 3B FIX regression tests (MOCKED: no PostgreSQL is contacted; the real-database proof is tests/live/*).
//  1. db/pool.js never runs two queries at the same time on one connection (the node-postgres deprecation warning).
//  2. the outbox lookup used by the live accounts test selects by recipient (the "account is active and verified" failure).
//  3. the live tests keep every original check and are not skipped, weakened or short-circuited.
const fs = require('fs'), path = require('path'), { EventEmitter } = require('events');
const { createDb } = require('../server/db/pool');
const { tokenFromOutbox } = require('./helpers/outbox');
let n = 0, fails = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };

// ---- fake node-postgres that behaves like the real one: a second query on a busy client is a (deprecated) overlap ----
function fakePg({ failSetup = false } = {}) {
  const st = { overlaps: 0, clients: [], log: [] };
  class Client extends EventEmitter {
    constructor() { super(); this.busy = false; this.id = st.clients.length; st.clients.push(this); this.released = null; }
    async query(text) {
      if (this.busy) st.overlaps++;
      this.busy = true; st.log.push([this.id, String(text).split(' ').slice(0, 3).join(' ')]);
      try { await new Promise(r => setImmediate(r)); if (failSetup && /search_path/.test(text)) { const e = new Error('boom'); e.code = 'XX000'; throw e; } if (/^FAIL_SQL/.test(text)) { const e = new Error('constraint'); e.code = '23505'; throw e; } return { rows: [], text }; } finally { this.busy = false; }
    }
    release(err) { this.released = err === undefined ? 'kept' : 'destroyed'; st.idle.push(this); }
  }
  st.idle = [];
  class Pool extends EventEmitter {
    constructor(o) { super(); this.o = o; }
    async connect() { await new Promise(r => setImmediate(r)); const c = st.idle.shift() || new Client(); c.released = null; this.emit('connect', c); return c; }   // the real pool emits 'connect' for NEW clients only; harmless here
    async query(t, p) { const c = await this.connect(); try { return await c.query(t, p); } finally { c.release(); } }
    async end() { }
  }
  return { st, mod: { Pool } };
}
(async () => {
  {
    const { st, mod } = fakePg(); const db = createDb({ url: 'postgres://x@127.0.0.1/x', schema: 'sandbox_t', pgModule: mod, max: 3 });
    await Promise.all(Array.from({ length: 40 }, (_, i) => i % 2 ? db.query('SELECT ' + i) : db.tx(async c => { await c.query('SELECT ' + i); await c.query('SELECT again'); })));
    ok('POOL: 40 parallel query()/tx() calls never overlap two queries on one connection', st.overlaps === 0, st.overlaps);
    const first = st.log.filter(l => l[0] === 0).slice(0, 2).map(l => l[1]);
    ok('POOL: every new connection runs SET search_path, then SET statement_timeout, before any caller query', st.clients.every(c => { const l = st.log.filter(x => x[0] === c.id); return /SET search_path/.test(l[0][1]) && /SET statement_timeout/.test(l[1][1]); }), JSON.stringify(first));
    ok('POOL: setup runs once per connection, not once per checkout', st.clients.every(c => st.log.filter(x => x[0] === c.id && /SET search_path/.test(x[1])).length === 1));
    ok('POOL: one error listener per connection (no listener leak across checkouts)', st.clients.every(c => c.listenerCount('error') === 1), st.clients.map(c => c.listenerCount('error')).join());
    const c1 = await db.connect(); const c2 = await db.connect(); await c1.query('SELECT 1'); c1.release(); c2.release();
    ok('POOL: db.connect() (used by the migration runner) hands out a prepared connection', st.overlaps === 0 && st.clients.every(c => c.__miriReady === true));
  }
  {
    const { st, mod } = fakePg(); const db = createDb({ url: 'postgres://x@127.0.0.1/x', schema: 'sandbox_t', pgModule: mod });
    const e = await db.query('FAIL_SQL').then(() => null, x => x);
    ok('POOL: a SQL error is rethrown unchanged (SQLSTATE kept) and the connection is kept', e && e.code === '23505' && st.clients[0].released === 'kept');
    const e2 = await db.tx(async c => { await c.query('SELECT 1'); await c.query('FAIL_SQL'); }).then(() => null, x => x);
    ok('POOL: a failed transaction is rolled back and the error is rethrown', e2 && e2.code === '23505' && st.log.some(l => l[1].startsWith('ROLLBACK')) && !st.log.some(l => l[1].startsWith('COMMIT')));
  }
  {
    const { st, mod } = fakePg({ failSetup: true }); const db = createDb({ url: 'postgres://x@127.0.0.1/x', schema: 'sandbox_t', pgModule: mod });
    const e = await db.query('SELECT 1').then(() => null, x => x);
    ok('POOL: if the connection setup fails the caller gets the error, no query runs, and the connection is destroyed', e && e.message === 'boom' && !st.log.some(l => l[1] === 'SELECT 1') && st.clients[0].released === 'destroyed');
  }
  // ---- outbox lookup ----
  {
    const tok = c => c.repeat(43), mailRow = (id, to, t, c) => ({ id, to_email: to, template: t, body: 'open https://x/#/verify/' + tok(c) });
    const rows = [mailRow(9, 'race.1@example.com', 'verify', 'R'), mailRow(2, 'live.1@example.com', 'verify', 'L'), mailRow(1, 'live.1@example.com', 'reset', 'P')];   // newest first, like listOutbox()
    ok('OUTBOX: the newest "verify" mail belongs to someone else (this was the bug)', rows.find(r => r.template === 'verify').to_email === 'race.1@example.com');
    ok('OUTBOX: lookup by template AND recipient returns the recipient\'s own token', tokenFromOutbox(rows, 'verify', 'live.1@example.com') === tok('L') && tokenFromOutbox(rows, 'verify', 'RACE.1@Example.com') === tok('R'));
    ok('OUTBOX: unknown recipient or template returns null (never someone else\'s token)', tokenFromOutbox(rows, 'verify', 'nobody@example.com') === null && tokenFromOutbox(rows, 'reset', 'race.1@example.com') === null && tokenFromOutbox([], 'verify', 'a@b.c') === null);
  }
  // ---- the live tests were corrected, not weakened ----
  {
    const acc = fs.readFileSync(path.join(__dirname, 'live', 'test_accounts_live.js'), 'utf8'), wal = fs.readFileSync(path.join(__dirname, 'live', 'test_wallet_live.js'), 'utf8');
    for (const must of ["ok('account is active and verified'", "ok('10 parallel uses of one verification link: exactly one succeeds'", "svc.login(res0, { ip: '10.0.3.1', ua: 'live-test' }", "ok('suspension revokes sessions and blocks login'", "ok('audit hash chain verifies"]) ok('LIVE accounts test keeps the check: ' + must, acc.includes(must));
    ok('LIVE accounts test selects mails by recipient', /mail\('verify', EMAIL\)/.test(acc) && /mail\('reset', EMAIL\)/.test(acc) && !/mail\('(verify|reset)'\)/.test(acc));
    ok('LIVE wallet test still asserts the RESTRICT refusal and now also that nothing was deleted', /cannot be deleted \(RESTRICT\)/.test(wal) && /removed nothing/.test(wal) && /\['23503', '23001'\]/.test(wal));
    ok('LIVE tests assert that no node-postgres warning is raised', /no node-postgres deprecation/.test(acc) && /no node-postgres deprecation/.test(wal));
    ok('LIVE tests still exit 2 (SKIPPED, nothing verified) without DATABASE_URL', /process\.exit\(2\)/.test(acc) && /process\.exit\(2\)/.test(wal));
    ok('LIVE tests never contain the unfiltered lookup', !/find\(x => x\.template === tpl\)/.test(acc));
  }
  console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' STAGE 3B FIX REGRESSION TESTS PASSED (MOCKED: no PostgreSQL contacted; see tests/live)'); process.exit(fails ? 1 : 0);
})();
