'use strict';
// Stage 3C milestone 1 - MOCKED tests (no PostgreSQL, no network): state machine, money rules, mock provider, safe submit / recovery.
// The real-database proof is tests/live/test_booking_live.js (NOT RUN unless you run it with DATABASE_URL).
const fs = require('fs'), path = require('path');
const S = require('../server/booking/states'), F = require('../server/booking/fees');
const { MockProvider } = require('../server/booking/mock-provider'), { callProvider, ProviderPort } = require('../server/booking/provider-port');
const { submitBooking, recoverySweep, planRecovery, acceptEventOnce } = require('../server/booking/submit');
const { memoryRepo } = require('./helpers/booking-memory-repo');
let n = 0, fails = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };
const throws = (fn, code) => { try { fn(); return false; } catch (e) { return !code || e.code === code; } };
const sql = fs.readFileSync(path.join(__dirname, '..', 'server/db/migrations-3c/0005_bookings.sql'), 'utf8');

(async () => {
  // ---------- state machine ----------
  const pairs = []; const block = /booking_allowed_transitions \(from_status, to_status\) VALUES([\s\S]*?);/.exec(sql)[1]; block.replace(/\('([a-z_]+)', '([a-z_]+)'\)/g, (m, a, b) => { pairs.push(a + '>' + b); return m; });
  const js = []; for (const f of S.STATES) for (const t of S.TRANSITIONS[f]) js.push(f + '>' + t);
  ok('STATES: the SQL transition table and states.js are identical (' + js.length + ' transitions)', pairs.slice().sort().join() === js.slice().sort().join(), pairs.length + ' vs ' + js.length);
  const checkList = /status\s+text NOT NULL CHECK \(status IN \(([^)]*)\)\)/.exec(sql)[1].match(/'[a-z_]+'/g).map(x => x.slice(1, -1));
  ok('STATES: the SQL CHECK list and states.js list the same states', checkList.slice().sort().join() === S.STATES.slice().sort().join());
  ok('STATES: terminal states (failed, expired, cancelled, completed) have no way out', ['failed', 'expired', 'cancelled', 'completed'].every(s => S.isTerminal(s)) && !S.isTerminal('provider_unknown'));
  ok('STATES: every state is reachable from "created"', (() => { const seen = new Set(['created']), q = ['created']; while (q.length) for (const t of S.TRANSITIONS[q.shift()]) if (!seen.has(t)) { seen.add(t); q.push(t); } return S.STATES.every(s => seen.has(s)); })());
  ok('STATES: reservation (reserved) and ticket issuance (ticketed) are different states, capture happens only on ticketed', S.canTransition('reserved', 'ticketing') && !S.canTransition('reserved', 'ticketed') && S.ledgerActionFor('ticketing', 'ticketed').action === 'capture' && S.ledgerActionFor('submitting', 'reserved').action === null);
  ok('STATES: a timeout state can never jump to released money without evidence', S.needsEvidence('provider_unknown', 'failed') && S.needsEvidence('ticket_unknown', 'ticketed') && !S.needsEvidence('submitting', 'failed'));
  ok('STATES: illegal changes are refused (no release/capture by guessing)', S.ledgerActionFor('ticketed', 'failed').allowed === false && S.ledgerActionFor('funds_held', 'ticketed').allowed === false);
  ok('SQL: mode and provider can only be mock or assisted (real-provider mode is refused by the database), environment sandbox, currency IRT', /mode\s+text NOT NULL DEFAULT 'mock' CHECK \(mode IN \('mock', 'assisted'\)\)/.test(sql) && /provider\s+text NOT NULL DEFAULT 'mock' CHECK \(provider IN \('mock', 'assisted'\)\)/.test(sql) && /environment = 'sandbox'/.test(sql) && /currency = 'IRT'/.test(sql));
  ok('SQL: only adds objects (no DROP/ALTER/UPDATE/DELETE of existing data), events are append-only, refund cap locks the booking row', !/\b(ALTER TABLE|DROP |DELETE FROM|UPDATE \{\{schema\}\})/.test(sql.replace(/--.*$/gm, '')) && /booking_events_no_change BEFORE UPDATE OR DELETE/.test(sql) && /FOR NO KEY UPDATE;\s*\n\s*SELECT COALESCE\(sum\(refund_toman\)/.test(sql) && /CONSTRAINT TRIGGER booking_refunds_cap/.test(sql));

  // ---------- money rules ----------
  ok('FEES: rounding up/down/nearest to a unit', F.roundToUnit(1001, 1) === 1001 && F.roundToUnit(10001, 10, { mode: 'up' }) === 1001 && F.roundToUnit(10001, 10, { mode: 'down' }) === 1000 && F.roundToUnit(15, 10, { mode: 'nearest', unit: 1 }) === 2 && F.roundToUnit(1234, 1, { mode: 'up', unit: 100 }) === 1300 && F.roundToUnit(1234, 1, { mode: 'nearest', unit: 100 }) === 1200);
  ok('FEES: default platform fee is zero; fixed and percent (basis points, rounded up) work', F.platformFee(undefined, 1000000) === 0 && F.platformFee({ type: 'none' }, 5) === 0 && F.platformFee({ type: 'fixed', toman: 15000 }, 1) === 15000 && F.platformFee({ type: 'percent', bps: 250 }, 1000000) === 25000 && F.platformFee({ type: 'percent', bps: 333 }, 1001) === 34 && throws(() => F.platformFee({ type: 'percent', bps: 10001 }, 1), 'BAD_POLICY') && throws(() => F.platformFee({ type: 'fixed', toman: 1.5 }, 1), 'BAD_AMOUNT'));
  ok('FEES: rejects decimals, negatives and amounts above the 100,000,000,000 ledger limit', throws(() => F.priceCheck(1.5, 2), 'BAD_AMOUNT') && throws(() => F.priceCheck(-1, 2), 'BAD_AMOUNT') && throws(() => F.platformFee({ type: 'fixed', toman: F.MAX + 1 }, 1), 'BAD_AMOUNT'));
  const q = 1000000;
  ok('PRICE: an increase is refused until the customer confirms the exact new amount', F.priceCheck(q, q + 50000).needsConfirmation === true && F.priceCheck(q, q + 50000).ok === false && F.priceCheck(q, q + 50000, q + 40000).ok === false && F.priceCheck(q, q + 50000, q + 50000).ok === true && F.priceCheck(q, q + 50000, q + 50000).chargeToman === q + 50000);
  ok('PRICE: a decrease or no change is applied without asking, and the customer pays the lower price', F.priceCheck(q, q - 10000).chargeToman === q - 10000 && F.priceCheck(q, q - 10000).needsConfirmation === false && F.priceCheck(q, q).changed === false);
  const rules = [{ minHoursBefore: 72, percentBps: 1000 }, { minHoursBefore: 24, percentBps: 5000 }, { minHoursBefore: 0, percentBps: 10000 }];
  ok('AIRLINE FEE: the rule for the time left is applied, rounding up', F.airlineFee(rules, 300000, 100).feeToman === 30000 && F.airlineFee(rules, 300000, 30).feeToman === 150000 && F.airlineFee(rules, 300000, 2).feeToman === 300000 && F.airlineFee(rules, 333, 100).feeToman === 34);
  ok('AIRLINE FEE: rules without time thresholds (today\'s search shape) or unknown time are NOT guessed -> needsOperator', F.airlineFee([{ percent: 25, description: 'x' }], 1000, 50).needsOperator === true && F.airlineFee([], 1000, 50).needsOperator === true && F.airlineFee(rules, 1000, NaN).needsOperator === true);
  ok('ALLOCATE: parts always add up exactly (200 random cases)', (() => { for (let i = 0; i < 200; i++) { const w = Array.from({ length: 1 + (i % 5) }, () => 1 + Math.floor(Math.random() * 900000)), t = Math.floor(Math.random() * 5000000), a = F.allocate(t, w); if (a.reduce((x, y) => x + y, 0) !== t || a.some(v => v < 0)) return false; } return true; })());
  const pax = [{ id: 'p1', fareToman: 400000 }, { id: 'p2', fareToman: 300000 }, { id: 'p3', fareToman: 300000 }];
  const r1 = F.computeRefund({ passengers: pax, cancelIds: ['p2'], platformFeeToman: 10000, refundablePlatformFee: true, rules, hoursBefore: 100 });
  ok('PARTIAL REFUND: only the cancelled passenger\'s amounts are used (not the whole booking): fare 300,000 + fee share 3,000 - airline 10 % of the fare (30,000) = 273,000 when the platform fee is refundable', r1.fareGrossToman === 300000 && r1.grossToman === 303000 && r1.airlineFeeToman === 30000 && r1.platformFeeToman === 0 && r1.refundToman === 273000, JSON.stringify(r1));
  const r2 = F.computeRefund({ passengers: pax, cancelIds: ['p2'], platformFeeToman: 10000, refundablePlatformFee: false, rules, hoursBefore: 100 });
  ok('PARTIAL REFUND: with a non-refundable platform fee only that passenger\'s share (3,000) is kept: 270,000 (the fee is NOT deducted from the fare a second time)', r2.platformFeeToman === 3000 && r2.refundToman === 270000 && r2.policy === 'platform_fee_non_refundable', JSON.stringify(r2));
  ok('PARTIAL REFUND: two passengers, 24-72 h rule (50 %)', F.computeRefund({ passengers: pax, cancelIds: ['p2', 'p3'], rules, hoursBefore: 30 }).refundToman === 300000 && F.computeRefund({ passengers: pax, cancelIds: ['p2', 'p3'], rules, hoursBefore: 30 }).airlineFeeToman === 300000);
  ok('PARTIAL REFUND: the same passenger can never be cancelled twice, unknown passengers and empty requests are refused', throws(() => F.computeRefund({ passengers: [{ id: 'p1', fareToman: 1, cancelledAt: 'x' }], cancelIds: ['p1'], rules, hoursBefore: 100 }), 'ALREADY_CANCELLED') && throws(() => F.computeRefund({ passengers: pax, cancelIds: ['zz'], rules, hoursBefore: 100 }), 'UNKNOWN_PASSENGER') && throws(() => F.computeRefund({ passengers: pax, cancelIds: [], rules, hoursBefore: 100 }), 'NOTHING_TO_CANCEL'));
  ok('PARTIAL REFUND: unusable rules -> needsOperator; an operator-entered fee (assisted mode) is used and capped at the amount', F.computeRefund({ passengers: pax, cancelIds: ['p1'], rules: [{ percent: 10 }], hoursBefore: 100 }).needsOperator === true && F.computeRefund({ passengers: pax, cancelIds: ['p1'], airlineFeeOverrideToman: 50000 }).refundToman === 350000 && F.computeRefund({ passengers: pax, cancelIds: ['p1'], airlineFeeOverrideToman: 999999999 }).refundToman === 0 && F.computeRefund({ passengers: pax, cancelIds: ['p1'], airlineFeeOverrideToman: 999999999 }).airlineFeeToman === 400000);
  ok('PARTIAL REFUND: over 300 random cancellations, a refund is never negative and refunds never exceed the fare of the cancelled passengers', (() => { for (let i = 0; i < 300; i++) { const ps = Array.from({ length: 1 + (i % 6) }, (_, k) => ({ id: 'x' + k, fareToman: Math.floor(Math.random() * 900000) })); const ids = ps.filter(() => Math.random() < 0.5).map(p => p.id); if (!ids.length) continue; const r = F.computeRefund({ passengers: ps, cancelIds: ids, platformFeeToman: Math.floor(Math.random() * 50000), refundablePlatformFee: i % 2 === 0, rules, hoursBefore: Math.floor(Math.random() * 200) }); if (r.refundToman < 0 || r.refundToman > r.grossToman || r.airlineFeeToman > r.fareGrossToman || r.grossToman - r.airlineFeeToman - r.platformFeeToman !== r.refundToman) return false; } return true; })());

  // ---------- provider port ----------
  const bare = new ProviderPort();
  ok('PROVIDER: the base port supports nothing (NOT_SUPPORTED) and every capability is false', Object.values(bare.capabilities).every(v => v === false) && (await callProvider(() => bare.reserve())).outcome === 'failure');
  ok('PROVIDER: a timeout, an exception and a garbage answer are all "unknown", never "failure"', (await callProvider(() => new Promise(() => { }), 20)).outcome === 'unknown' && (await callProvider(() => { throw new Error('boom'); })).outcome === 'unknown' && (await callProvider(() => ({ weird: 1 }))).outcome === 'unknown');

  // ---------- submit ----------
  const mkBooking = (id, extra = {}) => Object.assign({ id, booking_no: 'BK-' + id, provider_request_key: 'req-key-' + id, status: 'funds_held', reservation_id: 'res-' + id }, extra);
  const guard = (provider, repo) => { const orig = provider.reserve.bind(provider); provider.openTxAtCall = []; provider.reserve = async (...a) => { provider.openTxAtCall.push(repo.openTx); return orig(...a); }; return provider; };
  { const repo = memoryRepo(), p = guard(new MockProvider(), repo); repo.add(mkBooking('A1')); const r = await submitBooking({ repo, provider: p, bookingId: 'A1' });
    ok('SUBMIT: success -> reserved (NOT ticketed), provider reference stored, exactly one provider call', r.status === 'reserved' && /^MOCK-[0-9a-f]{8}-000001$/.test((await repo.get('A1')).provider_ref) && (await repo.get('A1')).provider_ref === (() => { const all = [...p.bookings.values()]; return all.length === 1 ? all[0].ref : null; })() && p.calls.filter(c => c[0] === 'reserve').length === 1);
    ok('SUBMIT: the provider is called while NO database transaction is open', p.openTxAtCall.every(x => x === 0) && p.openTxAtCall.length === 1); }
  { const repo = memoryRepo(), p = new MockProvider({ defaults: { reserve: 'reject' } }); repo.add(mkBooking('A2')); const r = await submitBooking({ repo, provider: p, bookingId: 'A2' });
    ok('SUBMIT: a definite rejection -> failed and the ledger action is "release"', r.status === 'failed' && r.ledgerAction === 'release'); }
  { const repo = memoryRepo(), p = new MockProvider({ defaults: { reserve: 'timeout' } }); repo.add(mkBooking('A3')); const r = await submitBooking({ repo, provider: p, bookingId: 'A3' });
    ok('SUBMIT: a timeout -> provider_unknown, funds are NOT released (no ledger action), hold extended to 30 days in the same step, no retry', r.status === 'provider_unknown' && r.unknown === true && r.ledgerAction === undefined && repo.holdExtensions.length === 1 && repo.holdExtensions[0].holdMs === 30 * 24 * 3600 * 1000 && repo.holdExtensions[0].statusAtExtension === 'provider_unknown' && p.calls.length === 1); }
  { const repo = memoryRepo(), p = new MockProvider({ idempotent: false }); repo.add(mkBooking('A4')); const rs = await Promise.all(Array.from({ length: 25 }, () => submitBooking({ repo, provider: p, bookingId: 'A4' })));
    ok('SUBMIT: 25 parallel submits of one booking make exactly ONE provider call and no duplicate booking at a provider WITHOUT idempotency', p.calls.filter(c => c[0] === 'reserve').length === 1 && p.duplicateCreates === 0 && rs.filter(x => !x.skipped).length === 1 && rs.filter(x => x.skipped).length === 24); }
  { const repo = memoryRepo(), p = new MockProvider(); repo.add(mkBooking('A5')); await submitBooking({ repo, provider: p, bookingId: 'A5' }); const again = await submitBooking({ repo, provider: p, bookingId: 'A5' });
    ok('SUBMIT: submitting an already reserved booking again does nothing', again.skipped === true && p.calls.length === 1); }
  { const repo = memoryRepo(), p = new MockProvider({ assisted: true }); repo.add(mkBooking('A6')); const r = await submitBooking({ repo, provider: p, bookingId: 'A6' });
    ok('ASSISTED: no provider call at all, booking waits for an operator, funds stay held', r.status === 'awaiting_operator' && r.mode === 'assisted' && p.calls.length === 0 && (await repo.get('A6')).status === 'awaiting_operator'); }
  // late success: the provider DID book, we never saw the answer
  { const repo = memoryRepo(), p = new MockProvider({ defaults: { reserve: 'late_success' } }); repo.add(mkBooking('B1')); const r = await submitBooking({ repo, provider: p, bookingId: 'B1' });
    const sweep = await recoverySweep({ repo, provider: p, list: () => repo.list(['provider_unknown', 'submitting']) });
    ok('LATE SUCCESS: unknown first, then the lookup finds the provider booking -> reserved, and the provider got only ONE reserve call', r.status === 'provider_unknown' && sweep[0].result === 'reserved' && (await repo.get('B1')).status === 'reserved' && p.calls.filter(c => c[0] === 'reserve').length === 1); }
  // true timeout (provider did nothing) with an authoritative lookup
  { const repo = memoryRepo(), p = new MockProvider({ defaults: { reserve: 'timeout' } }); repo.add(mkBooking('B2')); await submitBooking({ repo, provider: p, bookingId: 'B2' });
    const sweep = await recoverySweep({ repo, provider: p, list: () => repo.list(['provider_unknown']) });
    ok('TIMEOUT + authoritative "not found": booking fails and money may be released (ledger action release)', sweep[0].result === 'failed' && sweep[0].ledgerAction === 'release' && (await repo.get('B2')).status === 'failed'); }
  { const repo = memoryRepo(), p = new MockProvider({ defaults: { reserve: 'timeout' }, lookupAuthoritative: false }); repo.add(mkBooking('B3')); await submitBooking({ repo, provider: p, bookingId: 'B3' });
    const sweep = await recoverySweep({ repo, provider: p, list: () => repo.list(['provider_unknown']) });
    ok('TIMEOUT + NON-authoritative "not found": nothing is released, the booking waits for an operator', sweep[0].result === 'needs_operator' && (await repo.get('B3')).status === 'provider_unknown'); }
  { const repo = memoryRepo(), p = new MockProvider({ defaults: { reserve: 'timeout' } }); p.o.defaults.reserve = 'timeout'; repo.add(mkBooking('B4')); await submitBooking({ repo, provider: p, bookingId: 'B4' }); p.lookup = async () => { throw new Error('lookup down'); };
    const sweep = await recoverySweep({ repo, provider: p, list: () => repo.list(['provider_unknown']) });
    ok('LOOKUP failure: the booking stays provider_unknown (never failed by a failed lookup)', sweep[0].result === 'still_unknown' && (await repo.get('B4')).status === 'provider_unknown'); }
  // crash after the provider answered but before the result was written
  { const repo = memoryRepo({ crashOnceOn: 'reserved' }), p = new MockProvider(); repo.add(mkBooking('C1'));
    let crashed = false; try { await submitBooking({ repo, provider: p, bookingId: 'C1' }); } catch (e) { crashed = /simulated crash/.test(e.message); }
    ok('CRASH: the result could not be recorded; the booking is left in "submitting" with the provider call already made', crashed && (await repo.get('C1')).status === 'submitting' && p.calls.length === 1);
    const fresh = await recoverySweep({ repo, provider: p, list: () => repo.list(['submitting']), nowMs: Date.now(), staleMs: 120000 });
    ok('CRASH: a fresh "submitting" booking is left alone (the call may still be running)', fresh.length === 0);
    const sw = await recoverySweep({ repo, provider: p, list: () => repo.list(['submitting']), nowMs: Date.now() + 3600000, staleMs: 120000 });
    ok('CRASH: after the stale time it becomes provider_unknown with the hold extended, and is NEVER submitted again', sw[0].action === 'mark_unknown' && (await repo.get('C1')).status === 'provider_unknown' && repo.holdExtensions.length === 1 && p.calls.filter(c => c[0] === 'reserve').length === 1);
    const sw2 = await recoverySweep({ repo, provider: p, list: () => repo.list(['provider_unknown']) });
    ok('CRASH: the lookup then finds the real provider booking and recovers it to reserved, still with a single reserve call', sw2[0].result === 'reserved' && p.calls.filter(c => c[0] === 'reserve').length === 1); }
  ok('RECOVERY plan: never plans a resubmit or a release; providers without lookup need an operator', planRecovery([{ id: 'x', status: 'provider_unknown' }], Date.now(), { capabilities: { lookup: false } })[0].action === 'needs_operator' && planRecovery([{ id: 'y', status: 'funds_held' }], Date.now(), {}).length === 0);
  { const repo = memoryRepo(); const e = { provider: 'mock', eventKey: 'k1:reserved:1' };
    const a = await acceptEventOnce(repo, e), b = await Promise.all(Array.from({ length: 19 }, () => acceptEventOnce(repo, e)));
    ok('INBOX: the same provider event delivered 20 times is accepted once', a.duplicate === false && b.every(x => x.duplicate === true)); }
  { const p = new MockProvider(), e1 = p.event('k', 'ticketed'), e2 = p.event('k', 'ticketed', { repeat: true });
    ok('MOCK: can redeliver the same event (same event key) and distinct events differ', e1.eventKey === e2.eventKey && p.event('k', 'ticketed').eventKey !== e1.eventKey); }
  { const p = new MockProvider(); await p.reserve('K', {}); const t = await p.ticket('K'), c1 = await p.cancel('K', ['p1'], { feeToman: 5000 }), c2 = await p.cancel('K', ['p1', 'p2']);
    ok('MOCK: ticketing, partial cancellation (a passenger is cancelled once) and idempotent reserve', t.outcome === 'success' && c1.cancelledPassengerIds.join() === 'p1' && c2.cancelledPassengerIds.join() === 'p2' && (await p.reserve('K', {})).repeated === true); }
  console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' BOOKING DOMAIN TESTS PASSED (MOCKED: no PostgreSQL, no network; see tests/live/test_booking_live.js)'); process.exit(fails ? 1 : 0);
})();
