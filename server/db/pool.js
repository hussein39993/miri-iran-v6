'use strict';
// PostgreSQL access (the authoritative store for customer/financial records). Only parameterised queries are used.
// Money and sessions never live in browser storage or server memory.
const SCHEMA_RE = /^[a-z_][a-z0-9_]{0,40}$/;

// "auto": Render INTERNAL urls (host without dots, e.g. dpg-xxxx-a) and localhost need no TLS; *.render.com external urls use TLS.
function sslFor(url, mode) {
  if (mode === 'disable') return false;
  if (mode === 'require') return { rejectUnauthorized: false };
  let host = ''; try { host = new URL(url).hostname; } catch (_) { return false; }
  if (!host.includes('.') || host === 'localhost' || host === '127.0.0.1') return false;
  return host.endsWith('.render.com') ? { rejectUnauthorized: false } : { rejectUnauthorized: true };
}

function createDb({ url, schema = 'sandbox', ssl = 'auto', logger = {}, pgModule, max = 5 }) {
  if (!SCHEMA_RE.test(schema)) throw new Error('Invalid schema name');
  const pg = pgModule || require('pg');
  const log = (lvl, m, x) => { try { if (logger[lvl]) logger[lvl](m, x); } catch (_) { /* never break on logging */ } };
  const pool = new pg.Pool({ connectionString: url, max, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000, ssl: sslFor(url, ssl), application_name: 'miri-iran-v6' });
  pool.on('error', e => log('error', 'pg pool error', { message: e && e.message }));
  // Per-connection setup (search_path + statement timeout). It is AWAITED before the connection is handed to any caller.
  // Stage 3B fix: it used to be fired from pool.on('connect') without waiting, so the caller's first query was issued while the
  // setup queries were still running on the same client -> node-postgres "client.query() when the client is already executing
  // a query" DeprecationWarning (an error in pg@9). Order of statements and transaction safety are unchanged.
  async function prepare(client) {
    if (client.__miriReady) return;
    client.on('error', e => log('error', 'pg client error', { message: e && e.message }));   // once per connection (not per checkout)
    await client.query('SET search_path TO ' + schema + ', public');
    await client.query('SET statement_timeout TO 15000');
    client.__miriReady = true;
  }
  async function acquire() {
    const client = await pool.connect();
    try { await prepare(client); } catch (e) { try { client.release(true); } catch (_) { /* already gone */ } throw e; }
    return client;
  }
  // A SQLSTATE error (5 characters) leaves the connection healthy; anything else (socket reset, timeout) discards the connection.
  const broken = e => !(e && typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code));
  async function query(text, params) {
    const c = await acquire();
    try { const r = await c.query(text, params); c.release(); return r; } catch (e) { c.release(broken(e) ? true : undefined); throw e; }
  }
  // One atomic transaction. Serialization failures and deadlocks are retried (never partial writes).
  async function tx(fn, { retries = 2 } = {}) {
    for (let attempt = 0; ; attempt++) {
      const c = await acquire();
      let discard = false;
      try {
        await c.query('BEGIN');
        const out = await fn(c);
        await c.query('COMMIT');
        return out;
      } catch (e) {
        try { await c.query('ROLLBACK'); } catch (_) { discard = true; /* connection may be gone */ }
        if ((e.code === '40001' || e.code === '40P01') && attempt < retries) continue;
        throw e;
      } finally { c.release(discard ? true : undefined); }
    }
  }
  return { schema, query, tx, connect: acquire, ping: () => pool.query('SELECT 1'), close: () => pool.end(), pool };
}
module.exports = { createDb, sslFor, SCHEMA_RE };
