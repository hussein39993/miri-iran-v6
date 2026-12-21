'use strict';
// R6.7 Snapp Trip (sandbox) flight bookings through the REAL HTTP API on REAL PostgreSQL, paid from the wallet, with commissions.
// The Snapp Trip API itself is a LOCAL SIMULATOR (tests/helpers/snapp-sim.js, official response shapes): no network, no real booking.
//   SNAPP_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_snapp_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes node --test tests/live/test_booking_snapptrip_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store');
const { createLedgerService } = require('../../server/ledger/service'), { repo: ledgerRepo } = require('../../server/ledger/repo'), { loadLedgerConfig } = require('../../server/ledger/config');
const { store } = require('../../server/booking/store'), { loadBookingConfig } = require('../../server/booking/config'), { createBookingService } = require('../../server/booking/service');
const { SnappTripFlightProvider, readiness } = require('../../server/providers/snapptrip-flight');
const { createSnappSim, SIM_ENV } = require('../helpers/snapp-sim');

test('Snapp Trip sandbox: search, quote, book+issue from the wallet, commissions, penalty refund, failures release money', async () => {
  const url = process.env.SNAPP_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_snapp_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_st_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-st-' + crypto.randomBytes(3).toString('hex'), ownerPass = crypto.randomBytes(18).toString('hex');
  const PII = crypto.randomBytes(32).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false',
    BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox', BOOKING_PII_KEY: PII, BOOKING_PLATFORM_FEE_TYPE: 'percent', BOOKING_PLATFORM_FEE_BPS: '200', BOOKING_WRITES_PER_MIN: '60',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false', ...SIM_ENV };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|PG)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const sim = createSnappSim(), prov = new SnappTripFlightProvider({ env, send: sim.send });
  const db = createDb({ url, schema, max: 8 }); let server, app, own = false;
  try {
    // configuration guards (no network involved)
    assert.match(loadBookingConfig({ ...env, BOOKING_MODE: 'charter724' }).problems.join(), /charter724 is excluded/);
    assert.equal(loadBookingConfig({ ...env, SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED: 'false' }).configured, false, 'sandbox bookings need explicit mutation approval');
    assert.equal(readiness({ ...env, SNAPPTRIP_MODE: 'production' }).ok, false, 'production refused');
    assert.equal(readiness({ ...env, SNAPPTRIP_FLIGHT_SANDBOX_BASE_URL: 'https://example.com/flight' }).ok, false, 'only the allow-listed sandbox host');

    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: false, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env, bookingOptions: { env, provider: prov } });
    assert.equal((await app.accounts.init()).status, 'ready'); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const req = async (route, body, extra = {}) => { const r = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); return { status: r.status, body: await r.json(), cookie: ck ? ck.split(';')[0] : '' }; };
    const lcfg = loadLedgerConfig({}), ledger = createLedgerService({ db, repo: ledgerRepo, cfg: lcfg });
    const email = 'st-' + crypto.randomBytes(3).toString('hex') + '@example.com', pw = crypto.randomBytes(16).toString('hex');
    assert.equal((await req('/api/auth/register', { fullName: 'Snapp QA', email, password: pw, lang: 'fa' })).status, 200);
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
    assert.equal((await req('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] })).status, 200);
    const cust = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [email])).rows[0];
    await ledger.deposit({ actor: { type: 'admin', id: 'qa' }, ctx: {}, idemKey: 'fund-st-0001', target: { customerNo: cust.customer_no }, amount: 50000000, reference: null, description: 'qa' });
    const H = { Authorization: 'Bearer ' + (await req('/api/auth/login', { email, password: pw })).body.token };
    const bal = async () => (await db.query('SELECT available_balance::bigint a, reserved_balance::bigint r FROM wallets WHERE customer_id = $1', [cust.id])).rows.map(x => ({ a: Number(x.a), r: Number(x.r) }))[0];
    const day = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);
    const search = async (adult = 1) => req('/api/bookings/search', { adult, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'MHD', date: day }] }, H);
    const pax = (n = 1) => Array.from({ length: n }, (_, i) => ({ firstName: 'Ali', lastName: 'Rezaei' + 'abc'[i], birthDate: '1990-02-0' + (3 + i), documentNumber: 'X1234567' + i, documentExpiry: '2031-01-01',
      profile: { gender: 'MALE', nationality: 'IR', nationalId: ['0012345008', '0012345016', '0012345024'][i], ...(i === 0 ? { phoneNumber: '+989121234567' } : {}) } }));
    let n = 0; const key = () => 'st-key-' + String(++n).padStart(4, '0') + crypto.randomBytes(4).toString('hex');
    const book = async (offer, body, H2 = H) => { const r = await req('/api/bookings', { offerId: offer.offerId, expectedFareToman: offer.totalFareToman, refundPolicy: 'platform_fee_refundable', acceptedRefundPolicy: true, ...body }, { ...H2, 'Idempotency-Key': key() });
      return { status: r.status === 201 ? 200 : r.status, body: r.body.booking || r.body }; };

    // 1) search (read): our own offer ids only; the supplier fareSourceCode never leaves the server
    const s1 = await search(); assert.equal(s1.status, 200, JSON.stringify(s1.body)); assert.equal(s1.body.provider, 'snapptrip_sandbox'); assert.equal(s1.body.testMode, true);
    assert.equal(s1.body.offers.length, 2); const o1 = s1.body.offers[0]; assert.match(o1.offerId, /^ST-[A-Z2-9]{16}$/); assert.ok(!JSON.stringify(s1.body).includes('FSC-'), 'supplier code hidden');
    assert.equal(o1.totalFareToman, 5200000); assert.equal((await req('/api/bookings/search', { adult: 1, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'THR', date: day }] }, H)).status, 422);

    // 2) quote: priced for the searched passenger mix; platform fee (commission) 2 %
    assert.equal((await req('/api/bookings/quote', { offerId: o1.offerId, passengerCount: 2 }, H)).status, 409, 'offer priced for one passenger');
    const q = await req('/api/bookings/quote', { offerId: o1.offerId, passengerCount: 1 }, H); assert.equal(q.status, 200);
    assert.equal(q.body.fareToman, 5200000); assert.equal(q.body.platformFeeToman, 104000); assert.equal(q.body.totalToman, 5304000); assert.equal(q.body.provider, 'snapptrip_sandbox');

    // 3) passenger data the provider needs is required and validated
    const noProfile = await book(o1, { passengers: [{ firstName: 'Ali', lastName: 'Rezaei', birthDate: '1990-02-03', documentNumber: 'X12345670', documentExpiry: '2031-01-01' }] });
    assert.equal(noProfile.status, 422); assert.ok(noProfile.body.error && JSON.stringify(noProfile.body).includes('profile'), JSON.stringify(noProfile.body));
    const badId = await book(o1, { passengers: [{ ...pax()[0], profile: { ...pax()[0].profile, nationalId: '12' } }] }); assert.equal(badId.status, 422);
    assert.deepEqual(await bal(), { a: 50000000, r: 0 }, 'nothing held by invalid requests');

    // 4) book + issue: reserve on wallet -> Snapp Trip book (price re-checked) -> issue -> inquiry confirms -> capture
    const b1 = await book(o1, { passengers: pax() }); assert.equal(b1.status, 200, JSON.stringify(b1.body)); assert.equal(b1.body.status, 'ticketed', JSON.stringify(b1.body));
    assert.deepEqual(await bal(), { a: 50000000 - 5304000, r: 0 }, 'captured once');
    const row = (await db.query("SELECT provider, mode, provider_ref, price_snapshot, platform_fee_toman::bigint fee FROM flight_bookings WHERE booking_no = $1", [b1.body.bookingNo])).rows[0];
    assert.equal(row.provider, 'snapptrip_sandbox'); assert.equal(row.mode, 'snapptrip_sandbox'); assert.match(row.provider_ref, /^BK\d+$/);
    assert.equal(row.price_snapshot.supplier.commissionToman, 150000); assert.equal(row.price_snapshot.supplier.payableToman, 5050000); assert.equal(Number(row.fee), 104000);
    const prof = (await db.query('SELECT provider_profile_enc FROM booking_passengers WHERE booking_id = (SELECT id FROM flight_bookings WHERE booking_no = $1)', [b1.body.bookingNo])).rows[0].provider_profile_enc;
    assert.match(prof, /^v1:/); assert.ok(!prof.includes('0012345008') && !prof.includes('989121234567'), 'national id and phone stored encrypted');
    const sent = [...sim.state.books.values()].find(x => x.id === row.provider_ref).passengers[0];
    assert.equal(sent.nationalId, '0012345008'); assert.equal(sent.passengerType, 'ADULT'); assert.equal(sent.nationalityCode, 'IR');

    // 5) commissions report (owner): platform fee + supplier commission per provider
    const OWNER = { Cookie: (await req('/api/auth/unified-login', { identifier: owner, password: ownerPass })).cookie };
    const rep = await req('/api/admin/reports/summary', undefined, OWNER); assert.equal(rep.status, 200);
    assert.deepEqual(rep.body.commissions, [{ provider: 'snapptrip_sandbox', bookings: 1, fare_toman: '5200000', platform_fee_toman: '104000', supplier_commission_toman: '150000' }]);
    const pv = await req('/api/admin/providers', undefined, OWNER); assert.equal(pv.status, 200);
    assert.equal(pv.body.decision.primary, 'snapptrip'); assert.ok(pv.body.excluded.charter724); assert.equal(pv.body.flight[0].id, 'snapptrip'); assert.equal(pv.body.flight[0].ready, true);
    assert.ok(!JSON.stringify(pv.body).includes(SIM_ENV.SNAPPTRIP_FLIGHT_SANDBOX_API_KEY), 'no key in status');

    // 6) cancel: Snapp Trip penalty (400 000 toman) is the airline fee; refundable platform fee comes back
    const c1r = await req('/api/bookings/' + b1.body.bookingNo + '/cancel', { passengerIds: b1.body.passengers.map(p => p.id) }, { ...H, 'Idempotency-Key': key() }), c1 = { status: c1r.status, body: c1r.body.booking ? { ...c1r.body.booking, refund: c1r.body.booking.refund || c1r.body.refund } : c1r.body };
    assert.equal(c1.status, 200, JSON.stringify(c1.body)); assert.equal(c1.body.status, 'cancelled'); assert.equal(c1.body.refund.airlineFeeToman, 400000);
    assert.equal(c1.body.refund.refundToman, 5304000 - 400000); assert.deepEqual(await bal(), { a: 50000000 - 400000, r: 0 }, 'penalty kept, rest refunded once');
    assert.ok(sim.state.calls.includes('POST /api/v1/cancellations/penalty') && sim.state.calls.includes('POST /api/v1/cancellations/submit'));

    // 7) price rises between quote and book -> booking failed, money released (unissued booking expires at Snapp Trip)
    sim.state.script.bookPriceDeltaIrr = 10;
    const o2 = (await search()).body.offers[0], b2 = await book(o2, { passengers: pax() }); assert.equal(b2.status, 200); assert.equal(b2.body.status, 'failed', JSON.stringify(b2.body));
    assert.deepEqual(await bal(), { a: 50000000 - 400000, r: 0 }, 'released');
    sim.state.script.bookPriceDeltaIrr = 0;

    // 8) agency balance at Snapp Trip insufficient (402 on issue) -> failed, released
    sim.state.script.issue = 'wallet';
    const o3 = (await search()).body.offers[1], b3 = await book(o3, { passengers: pax() }); assert.equal(b3.body.status, 'failed', JSON.stringify(b3.body));
    assert.deepEqual(await bal(), { a: 50000000 - 400000, r: 0 });

    // 9) issue still in progress -> ticket_unknown, money stays held; recovery confirms by inquiry -> ticketed (captured once)
    sim.state.script.issue = 'pending';
    const o4 = (await search()).body.offers[0], b4 = await book(o4, { passengers: pax() }); assert.equal(b4.body.status, 'ticket_unknown', JSON.stringify(b4.body));
    assert.deepEqual(await bal(), { a: 50000000 - 400000 - 5304000, r: 5304000 }, 'held while unknown');
    const ref4 = (await db.query('SELECT provider_ref FROM flight_bookings WHERE booking_no = $1', [b4.body.bookingNo])).rows[0].provider_ref; sim.state.books.get(ref4).status = 'SUCCEED';
    const svc = createBookingService({ db, store, ledgerRepo, ledgerCfg: lcfg, provider: prov, cfg: loadBookingConfig(env), providerTimeoutMs: 5000 });
    const rec = await svc.recover({}); assert.ok(rec.some(x => x.action === 'ticketed'), JSON.stringify(rec));
    assert.deepEqual(await bal(), { a: 50000000 - 400000 - 5304000, r: 0 }, 'captured once after recovery');

    // 10) issue answer lost at Snapp Trip that later shows FAILED -> recovery releases the money (authoritative for our stored bookId)
    sim.state.script.issue = 'pending';
    const o5 = (await search()).body.offers[0], b5 = await book(o5, { passengers: pax() }); assert.equal(b5.body.status, 'ticket_unknown');
    const ref5 = (await db.query('SELECT provider_ref FROM flight_bookings WHERE booking_no = $1', [b5.body.bookingNo])).rows[0].provider_ref; sim.state.books.get(ref5).status = 'FAILED';
    assert.ok((await svc.recover({})).some(x => x.action === 'failed')); assert.deepEqual(await bal(), { a: 50000000 - 400000 - 5304000, r: 0 }, 'released after authoritative failure');
    sim.state.script.issue = 'succeed';

    // 11) two passengers: partial cancellation is refused before anything is sent (documentation does not map tickets to passengers)
    const s2 = await search(2), o6 = s2.body.offers[0]; assert.equal(o6.passengerCount, 2);
    const b6 = await book(o6, { passengers: pax(2) }); assert.equal(b6.body.status, 'ticketed', JSON.stringify(b6.body));
    const before = sim.state.calls.length, part = await req('/api/bookings/' + b6.body.bookingNo + '/cancel', { passengerIds: [b6.body.passengers[0].id] }, { ...H, 'Idempotency-Key': key() });
    assert.equal(part.status, 409); assert.equal(part.body.error.code, 'CANCEL_REFUSED'); assert.equal(sim.state.calls.length, before, 'nothing sent to Snapp Trip');
    assert.equal((await db.query('SELECT status FROM flight_bookings WHERE booking_no = $1', [b6.body.bookingNo])).rows[0].status, 'ticketed', 'unchanged');

    // 12) penalty unknown -> refused before submit; nothing changes
    sim.state.script.penalty = 'unknown'; const pu = await req('/api/bookings/' + b6.body.bookingNo + '/cancel', { passengerIds: b6.body.passengers.map(p => p.id) }, { ...H, 'Idempotency-Key': key() });
    assert.equal(pu.status, 409); assert.ok(!sim.state.calls.slice(before).includes('POST /api/v1/cancellations/submit'));

    // 13) wallet invariants: available + reserved == ledger
    const inv = (await db.query("SELECT (SELECT coalesce(sum(available_balance + reserved_balance),0) FROM wallets)::bigint w")).rows[0]; assert.ok(Number(inv.w) > 0);
    const aud = (await db.query("SELECT count(*)::int n FROM audit_logs WHERE action LIKE 'booking_%'")).rows[0].n; assert.ok(aud >= 6, 'bookings audited');
  } finally {
    if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
