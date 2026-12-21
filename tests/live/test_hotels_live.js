'use strict';
// R6.6 hotels (catalogue + assisted requests, no payment) and customer notifications on REAL PostgreSQL through HTTP.
//   HOTELS_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_hotels_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes node --test tests/live/test_hotels_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');

test('hotels: admin catalogue, assisted requests, staff workflow, notifications, permissions', async () => {
  const url = process.env.HOTELS_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_hotels_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_ho_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-ho-' + crypto.randomBytes(3).toString('hex'), ownerPass = crypto.randomBytes(18).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', BOOKINGS_ENABLED: 'false',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|PG)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env });
    assert.equal((await app.accounts.init()).status, 'ready'); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const req = async (route, body, extra = {}) => { const r = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); return { status: r.status, body: await r.json(), cookie: ck ? ck.split(';')[0] : '' }; };
    const OWNER = { Cookie: (await req('/api/auth/unified-login', { identifier: owner, password: ownerPass })).cookie };
    const mkCustomer = async tag => {
      const email = 'ho-' + tag + '-' + crypto.randomBytes(3).toString('hex') + '@example.com', pw = crypto.randomBytes(16).toString('hex');
      await req('/api/auth/register', { fullName: 'Hotel ' + tag, email, password: pw, lang: 'fa' });
      const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
      await req('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] });
      const l = await req('/api/auth/unified-login', { identifier: email, password: pw }); return { H: { Authorization: 'Bearer ' + l.body.token } };
    };

    // catalogue management
    assert.deepEqual((await req('/api/hotels')).body.hotels, []); assert.equal((await req('/api/hotels')).body.payment, false);
    const H = { slug: 'mashhad-razavi-qa', city: 'mashhad', stars: 4, nameAr: 'فندق الرضوي', nameFa: 'هتل رضوی', nameEn: 'Razavi Hotel', address: 'Imam Reza St.', active: false };
    assert.equal((await req('/api/admin/hotels/save', { ...H, city: 'paris' }, OWNER)).status, 400);
    assert.equal((await req('/api/admin/hotels/save', { ...H, nameFa: '' }, OWNER)).status, 400, 'all three languages required');
    assert.equal((await req('/api/admin/hotels/save', H, OWNER)).status, 200);
    assert.equal((await req('/api/admin/hotels/room', { hotelSlug: H.slug, code: 'double', nameAr: 'غرفة مزدوجة', nameFa: 'اتاق دو تخته', nameEn: 'Double room', capacity: 2, priceIqd: 90000, priceToman: 5500000, active: true }, OWNER)).status, 200);
    assert.equal((await req('/api/admin/hotels/room', { hotelSlug: H.slug, code: 'bad', nameAr: 'xx', nameFa: 'xx', nameEn: 'xx', capacity: 2, priceIqd: -5, active: true }, OWNER)).status, 400, 'negative price');
    assert.deepEqual((await req('/api/hotels')).body.hotels, [], 'inactive hotel is not public');
    assert.equal((await req('/api/admin/hotels/save', { ...H, active: true }, OWNER)).status, 200);
    const cat = (await req('/api/hotels')).body.hotels; assert.equal(cat.length, 1); assert.equal(cat[0].rooms[0].priceToman, 5500000); assert.equal(cat[0].name.fa, 'هتل رضوی');

    // customer request
    const A = await mkCustomer('a'), B = await mkCustomer('b');
    const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const R = (c, b, key) => req('/api/hotels/requests', b, { ...c.H, 'Idempotency-Key': key });
    const good = { hotelSlug: H.slug, roomCode: 'double', checkIn: day(10), checkOut: day(13), guests: 2, note: 'Near the shrine please' };
    assert.equal((await req('/api/hotels/requests', good, A.H)).body.error.code, 'IDEMPOTENCY_KEY_REQUIRED');
    assert.equal((await R(A, { ...good, checkIn: day(-2), checkOut: day(1) }, 'hotel-key-past')).status, 400, 'past check-in');
    assert.equal((await R(A, { ...good, guests: 3 }, 'hotel-key-cap1')).status, 400, 'over capacity');
    assert.equal((await R(A, { ...good, checkOut: day(80) }, 'hotel-key-long')).status, 400, 'over 60 nights');
    assert.equal((await req('/api/hotels/requests', good, { 'Idempotency-Key': 'hotel-key-anon1' })).status, 401);
    const r1 = await R(A, good, 'hotel-key-0001'); assert.equal(r1.status, 200); assert.equal(r1.body.nights, 3); assert.equal(r1.body.quotedToman, 16500000); assert.equal(r1.body.payment, false);
    const par = await Promise.all([1, 2, 3, 4].map(() => R(A, good, 'hotel-key-0001'))); assert.ok(par.every(x => x.body.requestNo === r1.body.requestNo), 'one request per key');
    assert.equal((await db.query('SELECT count(*)::int n FROM hotel_requests')).rows[0].n, 1);
    assert.equal((await db.query('SELECT count(*)::int n FROM wallet_transactions')).rows[0].n, 0, 'no money moved');
    assert.equal((await req('/api/hotels/requests', undefined, A.H)).body.requests.length, 1); assert.equal((await req('/api/hotels/requests', undefined, B.H)).body.requests.length, 0, 'own requests only');

    // staff workflow: agent with hotels.manage; employee without it
    const mkStaff = async (u, role, perms) => { const pw = 'staff-' + crypto.randomBytes(10).toString('hex'), c = await req('/api/admin/staff/create', { username: u, displayName: u, role, permissions: perms, password: pw }, OWNER); assert.equal(c.status, 200, JSON.stringify(c.body));
      return { Cookie: (await req('/api/auth/unified-login', { identifier: u, password: pw, otp: TOTP.hotp(TOTP.base32Decode(c.body.mfa.secret), Math.floor(Date.now() / 30000)) })).cookie }; };
    const AGT = await mkStaff('hotel.agent', 'agent', ['hotels.manage']), EMP = await mkStaff('no.hotels', 'employee', ['customers.read']);
    assert.equal((await req('/api/admin/hotels/requests', undefined, EMP)).status, 403);
    assert.equal((await req('/api/admin/hotels/save', { ...H, stars: 5 }, EMP)).status, 403);
    const list = await req('/api/admin/hotels/requests', undefined, AGT); assert.equal(list.status, 200); assert.equal(list.body.requests[0].customer_note, 'Near the shrine please');
    const S = (b, h = AGT) => req('/api/admin/hotels/requests/status', b, h);
    assert.equal((await S({ requestNo: r1.body.requestNo, status: 'contacting', staffNote: 'Called the hotel' })).status, 200);
    assert.equal((await S({ requestNo: r1.body.requestNo, status: 'new' })).status, 409, 'no going back');
    assert.equal((await S({ requestNo: r1.body.requestNo, status: 'confirmed_offline' })).status, 200);
    assert.equal((await S({ requestNo: r1.body.requestNo, status: 'confirmed_offline' })).body.idempotentReplay, true);
    assert.equal((await S({ requestNo: r1.body.requestNo, status: 'declined' })).status, 409, 'confirmed cannot be declined');

    // notifications: received + 2 status changes, own only, mark read own only
    const nA = (await req('/api/me/notifications', undefined, A.H)).body.notifications; assert.deepEqual(nA.map(n => n.kind).sort(), ['hotel_request_received', 'hotel_request_status', 'hotel_request_status']);
    assert.equal(nA.find(n => n.kind === 'hotel_request_received').params.requestNo, r1.body.requestNo);
    assert.equal((await req('/api/me/notifications', undefined, B.H)).body.notifications.length, 0);
    assert.equal((await req('/api/me/notifications/read', { ids: nA.map(n => n.id) }, B.H)).body.marked, 0, 'cannot mark another customer\'s notifications');
    assert.equal((await req('/api/me/notifications/read', { ids: nA.map(n => n.id) }, A.H)).body.marked, 3);
    assert.equal((await req('/api/me/notifications/read', { ids: ['x;drop'] }, A.H)).status, 400);
    assert.ok((await req('/api/me/notifications', undefined, A.H)).body.notifications.every(n => n.read_at));

    // reports
    const rep = (await req('/api/admin/reports/summary', undefined, OWNER)).body;
    assert.deepEqual(rep.hotelRequests, [{ status: 'confirmed_offline', n: 1 }]); assert.equal(rep.last7Days.length, 7); assert.deepEqual(rep.vpnOrders, []);
    assert.ok((await db.query("SELECT count(*)::int n FROM audit_logs WHERE action LIKE 'hotel_%'")).rows[0].n >= 5);
  } finally {
    if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
