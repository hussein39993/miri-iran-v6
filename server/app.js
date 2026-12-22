'use strict';
const fs = require('fs'), path = require('path');
const { AppError, toBody } = require('./errors');
const { liveProblems } = require('./config');
const { validateFlightSearch, todayIn } = require('./validate');
const { createLogger } = require('./redact');
const mock = require('./providers/mock');
const { Charter724Adapter } = require('./charter724/adapter');
const { createCors } = require('./cors');
const { createAccountsHandler } = require('./customers/handler'); // customer accounts (PostgreSQL, sandbox only); inactive until DATABASE_URL is configured
const { createWalletHandler } = require('./wallet/handler'); // wallet exchange rates (public read + protected admin); no balances, payments or conversions
const { createBookingHandler } = require('./booking/handler'); // Stage 3C: flight bookings paid from the wallet (SANDBOX, OFF unless BOOKINGS_ENABLED=true)
const { createLedgerHandler } = require('./ledger/handler'); // Stage 3B: wallet ledger (PostgreSQL, SANDBOX only): customer wallet API + finance admin API
const { createLedgerService } = require('./ledger/service'); // used only for the registration hook (provision)
const { repo: ledgerRepo } = require('./ledger/repo');
const { createRechargeHandler } = require('./recharge/handler'); // read-only recharge catalog (no recharge, payment or wallet)
const { createOpsHandler } = require('./ops/handler');
const { clientIpFrom } = require('./lib/client-ip');
const { createStaffService } = require('./staff/service'); // R6.3 roles, MFA, sessions (candidate only)
const { createStaffHandler } = require('./staff/handler');
const { createVpnService } = require('./vpn/service'); // R6.4 CP7-VPN orders (sandbox only; real sales impossible: only 'off' and 'sandbox' modes exist)
const { createVpnHandler } = require('./vpn/handler');
const { createTaxiService } = require('./taxi/service'), { createTaxiHandler } = require('./taxi/handler');   // R7.0 assisted taxi (no payment)
const { createTelecomService } = require('./telecom/service'), { createTelecomHandler } = require('./telecom/handler'), { MockTelecomProvider } = require('./telecom/provider');   // R7.0 top-up + internet (sandbox only)
const { MockVpnProvider } = require('./vpn/provider');
const { loadLedgerConfig } = require('./ledger/config');
const { createOperatorResolver } = require('./booking/operator');
const { providerCatalogue } = require('./providers/registry');
const { createSettings } = require('./settings'); const { loadBookingConfig } = require('./booking/config');   // R6.8 commissions // R6.7 provider decision + status (no secrets) // R6.4 D5 operator resolution of stuck bookings
const { createHotelService } = require('./hotels/service'); // R6.6 hotel catalogue + assisted requests, customer notifications
const { createHotelHandler } = require('./hotels/handler');
const BUILD = '2026-11-28-wallet-3b-part1'; // shown by /api/health so you can confirm which version Render is running
const ROOT = path.resolve(__dirname, '..');
const STATIC_OK = /^\/(index\.html|styles\.css|wallet\.css|js\/[A-Za-z0-9_.-]+\.js)$/; // allowlist: nothing else is ever served
// R7.2 extra public assets: the countries file, local flags (MIT), the on-demand OCR engine and PDF reader (versioned folders, cached long)
const STATIC_R72 = /^\/(data\/countries\.json|flags\/[a-z]{2}\.svg|vendor\/ocr-5\.1\.1\/(tesseract\.min\.js|worker\.min\.js|tesseract-core-(simd-)?lstm\.wasm\.js|eng\.traineddata\.gz)|vendor\/pdfjs-4\.10\.38\/pdf(\.worker)?\.min\.mjs)$/;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.gz': 'application/octet-stream' };
const SEC = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' };

function createApp(cfg, deps = {}) {
  const candidate = deps.candidate === true, ownerOnly = deps.ownerOnly === true;
  if (ownerOnly && (!candidate || cfg.mode === 'live' || cfg.allowLiveTransactions)) throw Error('Invalid owner-only runtime');
  const ownerReleaseAccess = ownerOnly ? require('./owner-release-guard').ownerReleaseAccess : null;
  const runEnv = deps.env || process.env;
  const accountsMode = ownerOnly ? (['test', 'open'].includes(String(runEnv.ACCOUNTS_MODE)) ? String(runEnv.ACCOUNTS_MODE) : 'owner') : null;   // R7.0 option C (prepared)
  const ownerOpts = { adminWrites: ownerOnly && String(runEnv.OWNER_ADMIN_WRITES) === 'yes', accountsMode, testCommerce: ownerOnly && accountsMode === 'test' && runEnv.TEST_COMMERCE === 'yes' };   // R7.0 option B, R7.1 test bookings
  // R7.0: the top notice follows the page language (it was Arabic-only on Persian and English pages)
  const BANNERS = {
    owner: ['الإدارة للمالك فقط — تسجيل العملاء والحجوزات والمدفوعات غير مفعّلة.', 'مدیریت فقط برای مالک — ثبت‌نام مشتری، رزرو و پرداخت فعال نیست.', 'Owner administration only — customer sign-up, bookings and payments are not enabled.'],
    test: ['مرحلة اختبار الحسابات — التسجيل لعناوين محددة فقط، ولا حجوزات أو مدفوعات حقيقية.', 'مرحله آزمایش حساب‌ها — ثبت‌نام فقط برای نشانی‌های مشخص؛ بدون رزرو یا پرداخت واقعی.', 'Account test stage — sign-up for listed addresses only; no real bookings or payments.'],
    open: ['الحسابات مفتوحة — الحجوزات والمدفوعات الحقيقية غير مفعّلة بعد.', 'حساب‌ها باز است — رزرو و پرداخت واقعی هنوز فعال نیست.', 'Accounts are open — real bookings and payments are not enabled yet.'],
    candidate: ['بيئة اختبار الحسابات والإدارة • استخدم بيانات اختبار فقط — لا حجز تجاري أو دفع حقيقي.', 'محیط آزمایشی حساب‌ها و مدیریت • فقط داده آزمایشی — بدون رزرو تجاری یا پرداخت واقعی.', 'Accounts and admin test environment • test data only — no commercial booking or real payment.']
  };
  const bannerHtml = () => { const t = BANNERS[ownerOnly ? accountsMode : 'candidate'];
    return '<span class="mi-pb" data-l="ar">' + t[0] + '</span><span class="mi-pb" data-l="fa" lang="fa">' + t[1] + '</span><span class="mi-pb" data-l="en" lang="en" dir="ltr">' + t[2] + '</span>' +
      '<style>html:not([lang=fa]):not([lang=en]) .mi-pb:not([data-l=ar]),html[lang=fa] .mi-pb:not([data-l=fa]),html[lang=en] .mi-pb:not([data-l=en]){display:none}</style>'; };
  const accountTestEmails = accountsMode === 'test' ? require('./owner-release-guard').testEmails(runEnv) : null;
  const logger = deps.logger || createLogger(), mapping = deps.mapping || JSON.parse(fs.readFileSync(path.join(__dirname, 'charter724', 'mapping.json'), 'utf8'));
  const c724 = deps.charter724 || new Charter724Adapter({ cfg, mapping, fetchImpl: deps.fetchImpl, logger, now: deps.now });
  const problems = liveProblems(cfg, c724.isConfigured()), liveReady = cfg.mode === 'live' && problems.length === 0;
  const cors = createCors({ origins: deps.corsOrigins });
  const recharge = deps.rechargeHandler || createRechargeHandler();
  const wallet = deps.walletHandler || createWalletHandler({ logger });
  // Registration hook: the wallet is created inside the registration transaction (provision only needs the transaction client).
  const walletHook = { provision: (c, customerId, ctx) => createLedgerService({ db: null, repo: ledgerRepo, cfg: {}, logger }).provision(c, customerId, ctx) };
  const accountsOpts = { logger, adminAuth: wallet.auth, wallets: deps.walletHook || walletHook, unifiedLogin: candidate, ownerOnly,
    loginScope: !ownerOnly ? 'all' : accountsMode === 'owner' ? 'owner' : 'all',
    mailFetch: deps.mailFetch,
    customerGate: accountTestEmails ? (email => accountTestEmails.includes(String(email || '').normalize('NFKC').trim().toLowerCase())) : null };
  const accounts = deps.accountsHandler || createAccountsHandler(accountsOpts);
  // R7.1 event e-mails (booking confirmed/cancelled, wallet credited, refund, admin alerts) - opt-in with EVENT_MAIL=on
  if (String(runEnv.EVENT_MAIL) === 'on' && !deps.accountsHandler) { const init0 = accounts.init; let em = null;
    accounts.init = async (...a) => { const r = await init0(...a); if (accounts.state.status === 'ready' && !em) { em = require('./customers/event-mail').createEventMail({ db: accounts.db, env: runEnv, logger }); await em.start(); accounts.eventMail = em; } return r; }; }
  const mailAdmin = require('./customers/mail-admin').createMailAdmin({ env: runEnv, auth: wallet.auth, accounts, accountsMode, fetchImpl: deps.mailFetch });   // R7.0 option C prep
  // R6.3: staff access (Super Admin owner + Admin / Employee / Agent). The db proxy follows the accounts pool, which exists after init().
  const dbProxy = { get schema() { return accounts.db && accounts.db.schema; }, query: (...a) => accounts.db.query(...a), tx: f => accounts.db.tx(f) };
  const pepperOk = !!(accounts.cfg && String(accounts.cfg.pepper || '').length >= 32);   // without SESSION_PEPPER: owner sign-in only, staff access off (no crash)
  const staff = candidate ? (deps.staff || (pepperOk ? createStaffService({ db: dbProxy, adminAuth: wallet.auth, pepper: accounts.cfg.pepper, env: deps.env || process.env, logger }) : null)) : null;
  if (staff) { staff.installOwnerRevocation(); accountsOpts.staff = staff; }
  const envV = deps.env || process.env, vpnMode = envV.VPN_ORDERS_MODE === 'sandbox' && (envV.WALLET_ENV || 'sandbox') === 'sandbox' ? 'sandbox' : 'off';
  let vpnSvc = null; const vpn = () => { if (!vpnSvc && accounts.db && pepperOk) vpnSvc = deps.vpnService || createVpnService({ db: dbProxy, ledgerRepo, ledgerCfg: loadLedgerConfig(envV), provider: deps.vpnProvider || new MockVpnProvider(), pepper: accounts.cfg.pepper, mode: vpnMode, logger }); return vpnSvc; };
  const vpnApi = staff ? createVpnHandler({ vpn, accounts, staff, adminAuth: wallet.auth }) : null;
  // R7.1 VPN plans sold manually over WhatsApp (no money moves)
  const vpnPlans = candidate ? require('./vpn/plans').createVpnPlans({ db: () => (accounts.state.status === 'ready' ? accounts.db : null), csrf: req => wallet.auth.csrf(req),
    authorize: staff ? (req, perm) => staff.authorize(req, perm) : (req => ({ kind: 'owner', actorId: wallet.auth.session(req).user })), pepper: (deps.env || process.env).SESSION_PEPPER }) : null;
  // R7.0 telecom: only 'off' (default) and 'sandbox' (mock supplier) exist; there is no real-sales mode.
  const telMode = String(envV.TELECOM_ORDERS_MODE || 'off').toLowerCase() === 'sandbox' && envV.WALLET_ENV === 'sandbox' ? 'sandbox' : 'off';
  let telSvc = null; const telecom = () => { if (!telSvc && accounts.db && pepperOk) telSvc = deps.telecomService || createTelecomService({ db: dbProxy, ledgerRepo, ledgerCfg: loadLedgerConfig(envV), provider: deps.telecomProvider || new MockTelecomProvider(), pepper: accounts.cfg.pepper, mode: telMode, logger }); return telSvc; };
  const telecomApi = candidate ? createTelecomHandler({ telecom, accounts, staff }) : null;
  let taxiSvc = null; const taxi = () => { if (!taxiSvc && accounts.db && pepperOk) taxiSvc = createTaxiService({ db: dbProxy, pepper: accounts.cfg.pepper }); return taxiSvc; };
  const taxiApi = candidate ? createTaxiHandler({ taxi, accounts, staff }) : null;
  // R6.8 owner-managed commission policy (DB setting, env fallback); shared by bookings and the admin API
  const bookingEnv = (deps.bookingOptions && deps.bookingOptions.env) || deps.env || process.env, bcfg = loadBookingConfig(bookingEnv);
  const settings = createSettings({ db: dbProxy, envPolicy: bcfg.feePolicy, envRefundable: bcfg.refundablePlatformFee });
  // R7.2 the price details show the IQD equivalent from the owner's published rates (read only; nothing converts money)
  const walletRates = async () => wallet.publicView(wallet.store ? (await wallet.store.read()).current : null);
  const bookings = deps.bookingHandler || createBookingHandler({ logger, accounts, settings, rates: walletRates, ...(deps.bookingOptions || {}) });
  const ledger = deps.ledgerHandler || createLedgerHandler({ logger, accounts, adminAuth: wallet.auth, ...(deps.ledgerOptions || {}) });
  const ops = candidate ? createOpsHandler({ accounts, adminAuth: wallet.auth, liveReady, c724, sandbox: deps.sandboxSearch, env: deps.env || process.env, authorize: staff ? (req, perm) => staff.authorize(req, perm) : null }) : null;
  let opRes = null; const operator = () => { if (!opRes && accounts.db) opRes = createOperatorResolver({ db: dbProxy, ledgerRepo, ledgerCfg: loadLedgerConfig(envV) }); return opRes; };
  let hotelSvc = null; const hotels = () => { if (!hotelSvc && accounts.db) hotelSvc = createHotelService({ db: dbProxy }); return hotelSvc; };
  const hotelApi = staff ? createHotelHandler({ hotels, accounts, staff }) : null;
  const staffApi = staff ? createStaffHandler({ staff, accounts, adminAuth: wallet.auth, env: deps.env || process.env, operator, hotels, settings, bookingService: () => bookings.service,
    providers: () => ({ ...providerCatalogue(deps.env || process.env, (deps.env || process.env).BOOKING_MODE || 'mock'), snappTripTestSearchConfigured: !!(deps.sandboxSearch && deps.sandboxSearch.configured), vpn: { provider: null, salesEnabled: false } }) }) : null;   // R6.7: Snapp Trip primary, Charter724 excluded
  const isAdminPath = u => /^\/(admin(\/|$|\?)|api\/admin\/)/.test(u); // admin is same-origin only: it never gets CORS headers
  // Behind Render's proxy every visitor shares the proxy's IP, so the rate limit would be shared by ALL visitors. On Render (or TRUST_PROXY=true) use the visitor IP from X-Forwarded-For.
  const trustProxy = deps.trustProxy !== undefined ? deps.trustProxy : (process.env.TRUST_PROXY === 'true' || process.env.RENDER === 'true');
  const clientIp = req => clientIpFrom(req.headers, req.socket.remoteAddress, trustProxy); // R6.2: spoof-resistant (server/lib/client-ip.js)
  const hits = new Map();
  const json = (res, status, obj) => { const b = JSON.stringify(obj); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC }); res.end(b); };
  const limited = ip => { const n = Date.now(); if (hits.size > 2000) for (const [k, v] of hits) if (n > v.reset) hits.delete(k); const h = hits.get(ip); if (!h || n > h.reset) { hits.set(ip, { count: 1, reset: n + 60000 }); return false; } return ++h.count > cfg.rateLimitPerMin; };
  const readJson = req => new Promise((ok, bad) => {
    let size = 0; const chunks = [];
    let over = false;   // R7.1: answer 413 (and stop keeping data) instead of cutting the connection, so clients see a clear error
    req.on('data', d => { if (over) return; size += d.length; if (size > 10240) { over = true; chunks.length = 0; bad(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.')); } else chunks.push(d); });
    req.on('end', () => { if (over) return; try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (_) { bad(new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON.')); } });
    req.on('error', () => bad(new AppError(400, 'BAD_REQUEST', 'Could not read the request.')));
  });
  function txGuard() {
    if (cfg.mode !== 'live') throw new AppError(403, 'DEMO_MODE', 'Real bookings, ticketing, payments and refunds are disabled in demo mode.');
    if (!cfg.allowLiveTransactions) throw new AppError(403, 'TRANSACTIONS_DISABLED', 'Live transactions are switched off (ALLOW_LIVE_TRANSACTIONS is not true).');
    if (String(cfg.charter724.username).toLowerCase() === 'demo' && !cfg.charter724.sandboxConfirmed) throw new AppError(403, 'SANDBOX_NOT_CONFIRMED', 'The demo account may not run real transactions unless the provider confirms a sandbox.');
    throw new AppError(501, 'NOT_IMPLEMENTED', 'This operation is intentionally not implemented yet (reservation, payment, ticketing and refunds are disabled).');
  }
  async function route(req, res) {
    const u = new URL(req.url, 'http://x'), p = u.pathname, m = req.method;
    if (m === 'GET' && wallet.serveUi(p, res, candidate)) return; // /admin page (fixed 3-file allowlist)
    if (p.startsWith('/api/')) {
      if (ownerOnly) {
        const access = ownerReleaseAccess(m, p, ownerOpts);
        if (access === 'deny') throw new AppError(403,'OWNER_RELEASE_DISABLED','This operation is not enabled in the owner-only release.');
        if (access === 'owner') wallet.auth.session(req);
        if (access === 'test-commerce') {   // R7.1: simulated services only for a signed-in, active customer on the owner's test list
          const m2 = /^Bearer\s+(\S+)$/.exec(String(req.headers.authorization || ''));
          let who = null; try { who = (await accounts.service.authenticate(m2 ? m2[1] : '')).customer; } catch (e) { if (!(e instanceof AppError)) throw e; }
          if (!who) throw new AppError(401, 'SESSION_INVALID', 'Please sign in.');
          if (!accountTestEmails || !accountTestEmails.includes(String(who.email || '').toLowerCase())) throw new AppError(403, 'TEST_ACCOUNTS_ONLY', 'Test bookings are open only to approved test accounts.');
        }
      }
      if (limited(clientIp(req))) { res.setHeader('Retry-After', '60'); throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Try again in a minute.'); }
      if (candidate && p === '/api/admin/login') throw new AppError(404, 'USE_UNIFIED_LOGIN', 'Use the unified sign-in page.');
      if (candidate && p === '/api/health' && m === 'GET') return json(res, 200, { ok: true, build: ownerOnly ? (ownerOpts.adminWrites ? 'owner-admin-r70' : 'owner-only-r69') : 'unified-admin-candidate', mode: ownerOnly ? (ownerOpts.adminWrites ? 'owner-admin' : 'owner-only') : 'sandbox-candidate', ...(ownerOnly ? { accounts: accountsMode } : {}), mail: ['resend', 'brevo'].includes(String(runEnv.MAIL_DELIVERY)) ? 'real' : 'sandbox', testBookings: !!ownerOpts.testCommerce, database: accounts.state.status, productionBookings: false, payments: false, vpnSales: false });
      if (candidate && p === '/api/sandbox/flight/search' && m === 'POST' && deps.sandboxSearch) {
        wallet.auth.csrf(req); // requires a custom same-origin header, never allows cross-site request
        const q = await readJson(req), r = await deps.sandboxSearch.search(q);
        return json(res, r.status, r.body);
      }
      if (mailAdmin.owns(p)) { for (const k in SEC) res.setHeader(k, SEC[k]); if (await mailAdmin.handle(req, res, { json, readJson, ip: clientIp(req) })) return; }
      if (hotelApi && hotelApi.owns(p)) { if (await hotelApi.handle(req, res, { json, readJson, ip: clientIp(req) })) return; }
      if (vpnPlans && vpnPlans.owns(p)) { if (await vpnPlans.handle(req, res, { json, readJson, ip: clientIp(req) })) return; }
      if (vpnApi && vpnApi.owns(p)) { if (await vpnApi.handle(req, res, { json, readJson, ip: clientIp(req) })) return; }
      if (taxiApi && taxiApi.owns(p)) { if (await taxiApi.handle(req, res, { json, readJson, ip: clientIp(req) })) return; }
      if (telecomApi && telecomApi.owns(p)) { if (await telecomApi.handle(req, res, { json, readJson, ip: clientIp(req) })) return; }
      if (staffApi && staffApi.owns(p)) { if (await staffApi.handle(req, res, { json, readJson, ip: clientIp(req) })) return; }
      if (ops && ops.owns(p)) { if (await ops.handle(req, res, { json, readJson, ip: clientIp(req) })) return; }
      if (p === '/api/health' && m === 'GET') return json(res, 200, { ok: true, build: BUILD, cors: true, mode: cfg.mode, liveFlights: liveReady, providerConfigured: c724.isConfigured() });
      if (p === '/api/config' && m === 'GET') return json(res, 200, { mode: cfg.mode, liveFlights: liveReady, notice: liveReady ? 'live' : 'demo', ...(cfg.mode === 'live' && !liveReady ? { liveUnavailableReasons: problems.map(x => x.replace(/=.*/, '')) } : {}) });
      if (p === '/api/flights/search') {
        if (m !== 'POST') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
        const q = validateFlightSearch(await readJson(req), todayIn(cfg.timezone));
        if (cfg.mode !== 'live') return json(res, 200, { source: 'demo', fictional: true, results: await mock.searchFlights(q) });
        if (!liveReady) throw new AppError(503, 'PROVIDER_NOT_CONFIGURED', 'Live flight search is not configured.');
        const r = await c724.searchFlights(q), round = q.trip === 'round';
        return json(res, 200, { source: 'charter724', fictional: false, trip: q.trip, results: r.outbound, ...(round ? { returnResults: r.inbound } : {}), empty: r.outbound.length === 0 || (round && r.inbound.length === 0), meta: r.meta });
      }
      if (p === '/api/airports') {
        if (m !== 'GET') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
        if (cfg.mode !== 'live') return json(res, 200, { source: 'demo', fictional: true, airports: await mock.airports() });
        if (!liveReady || !c724.isAirportsConfigured()) throw new AppError(503, 'PROVIDER_NOT_CONFIGURED', 'Live airport list is not configured.');
        return json(res, 200, { source: 'charter724', fictional: false, airports: await c724.getAirports() });
      }
      if (bookings.owns(p)) { // /api/bookings* (only when BOOKINGS_ENABLED=true; otherwise the placeholder below answers as before)
        for (const k in SEC) res.setHeader(k, SEC[k]);
        if (await bookings.handle(req, res, { json, readJson, ip: clientIp(req) })) return;
      }
      if (['/api/bookings', '/api/tickets/issue', '/api/refunds'].includes(p)) { if (m !== 'POST') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use POST.'); return txGuard(); }
      if (p === '/api/recharge' || p.startsWith('/api/recharge/')) { // GET /api/recharge/catalog only; runs after the rate limit, CORS was applied in handler()
        for (const k in SEC) res.setHeader(k, SEC[k]);
        if (await recharge(req, res)) return;
      }
      if (accounts.owns(p)) { // /api/auth/*, /api/me*, /api/health/db, /api/admin/customers*, /api/admin/sandbox/outbox
        for (const k in SEC) res.setHeader(k, SEC[k]);
        if (await accounts.handle(req, res, { json, readJson, ip: clientIp(req) })) return;
      }
      if (ledger.owns(p)) { // /api/wallet/me*, /api/health/wallet, /api/admin/wallet(s)*  (must run before the rates handler below)
        for (const k in SEC) res.setHeader(k, SEC[k]);
        if (await ledger.handle(req, res, { json, readJson, ip: clientIp(req) })) return;
      }
      if (p.startsWith('/api/wallet/') || p.startsWith('/api/admin/')) { // public rates + protected admin API (see server/wallet/handler.js)
        for (const k in SEC) res.setHeader(k, SEC[k]);
        if (await wallet.handle(req, res, { json, readJson, ip: clientIp(req) })) return;
      }
      throw new AppError(404, 'NOT_FOUND', 'Unknown API route.');
    }
    if (candidate && cfg.serveStatic && m === 'GET') {
      const rel = p === '/' ? '/index.html' : p;
      const root = path.join(ROOT, 'r532-preview', 'public');
      // Static allowlist only (no source files, environment variables, or traversal).
      if (STATIC_OK.test(rel) || STATIC_R72.test(rel) || /^\/img\/hero\/imam-reza-dome-(480|800|1280|1920)\.(avif|webp|jpg)$/.test(rel)) {
        const f = path.join(root, rel);
        if (fs.existsSync(f)) {
          const ext = path.extname(f), type = MIME[ext] || ({'.jpg':'image/jpeg','.webp':'image/webp','.avif':'image/avif'})[ext];
          if (rel === '/index.html') {
            const html=fs.readFileSync(f,'utf8').replace('معاينة R5.3.2 • SnappTrip Sandbox • للعرض فقط — لا تدخل بيانات شخصية ولا تُجرِ دفعات أو حجوزات.', bannerHtml());
            res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SEC }); return res.end(html);
          }
          if (rel === '/js/preview-mode-r532.js') {
            res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SEC });
            return res.end(fs.readFileSync(f, 'utf8') + '\nwindow.MI_UNIFIED_CANDIDATE = true;\n');
          }
          if (STATIC_R72.test(rel)) {   // versioned / data files: cacheable; SVG flags may never run script
            const extra = rel.endsWith('.svg') ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } : {};
            res.writeHead(200, { 'Content-Type': type, ...SEC, ...extra, 'Cache-Control': rel.startsWith('/vendor/') || rel.startsWith('/flags/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600' });
            return fs.createReadStream(f).pipe(res);
          }
          res.writeHead(200, { 'Content-Type': type, ...SEC, 'Cache-Control': 'no-store' }); return fs.createReadStream(f).pipe(res);
        }
      }
      throw new AppError(404, 'NOT_FOUND', 'Not found.');
    }
    if (cfg.serveStatic && m === 'GET') {
      const rel = p === '/' ? '/index.html' : p;
      if (STATIC_OK.test(rel)) { const f = path.join(ROOT, rel); if (f.startsWith(ROOT) && fs.existsSync(f)) { res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', ...SEC }); return fs.createReadStream(f).pipe(res); } }
    }
    throw new AppError(404, 'NOT_FOUND', 'Not found.');
  }
  const handler = (req, res) => { if (!isAdminPath(req.url) && !(candidate && /^\/api\/(auth\/unified-login|sandbox\/flight\/search)(?:\?|$)/.test(req.url)) && cors.apply(req, res)) return; route(req, res).catch(e => {
    const err = e instanceof AppError ? e : new AppError(500, 'INTERNAL_ERROR', 'Unexpected server error.');
    if (!(e instanceof AppError)) logger.error('unhandled error', { name: e && e.name, message: e && e.message });
    if (!res.headersSent) json(res, err.status, toBody(err));
  }); };
  return { handler, accounts, ledger, bookings, staff, vpn, state: { liveReady, problems, corsOrigins: cors.origins, corsIgnored: cors.ignored } };
}
module.exports = { createApp };
