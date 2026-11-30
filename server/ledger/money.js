'use strict';
// Money rules for the wallet ledger. Currency: Iranian Toman (IRT) ONLY. 1 toman = 10 rial; rial is never accepted or stored.
// Every amount is a whole number of toman: a JSON integer, never a string, never a fraction, never negative or zero.
const { AppError } = require('../errors');

const CURRENCY = 'IRT', UNIT = 'toman';
const MAX_TX = 100000000000;          // 100,000,000,000 toman: largest single movement
const MAX_BALANCE = 10000000000000;   // 10,000,000,000,000 toman: largest value of one balance bucket (so sums always stay exact in JavaScript)
const IDEM_RE = /^[A-Za-z0-9_.:-]{8,100}$/;
const REF_TYPE_RE = /^[a-z][a-z0-9_]{1,29}$/, REF_ID_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUSTOMER_NO_RE = /^MI-[A-Z0-9]{8}$/;

const fail = (code, message, fields, status = 400) => { throw new AppError(status, code, message, fields); };
const validation = fields => fail('VALIDATION', 'Some values are not valid.', fields);

// Returns the amount as a safe integer or throws INVALID_AMOUNT.
function amount(v, { field = 'amountToman', max = MAX_TX } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('INVALID_AMOUNT', 'The amount must be a whole number of toman (a JSON number).', { [field]: 'not_a_number' });
  if (!Number.isInteger(v) || !Number.isSafeInteger(v)) fail('INVALID_AMOUNT', 'The amount must be a whole number of toman (no decimals).', { [field]: 'not_an_integer' });
  if (v <= 0) fail('INVALID_AMOUNT', 'The amount must be greater than zero.', { [field]: 'not_positive' });
  if (v > max) fail('INVALID_AMOUNT', 'The amount is too large.', { [field]: 'too_large', maxToman: max });
  return v;
}
// If a currency is sent it must be exactly "IRT". Rial ("IRR") is refused on purpose: the two units differ by a factor of 10.
function currency(v) {
  if (v === undefined) return CURRENCY;
  if (v !== CURRENCY) fail('CURRENCY_MISMATCH', 'Wallet amounts are in Iranian Toman (IRT) only. 1 toman = 10 rial; rial is not accepted.', { currency: 'must_be_IRT' });
  return CURRENCY;
}
function idempotencyKey(v) {
  if (v === undefined || v === null || v === '') fail('IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (8 to 100 characters: letters, digits, _ . : -) with every money request.', { idempotencyKey: 'required' });
  if (typeof v !== 'string' || !IDEM_RE.test(v)) fail('INVALID_IDEMPOTENCY_KEY', 'The Idempotency-Key must be 8 to 100 characters: letters, digits, _ . : -', { idempotencyKey: 'invalid' });
  return v;
}
function reference(v, { required = false } = {}) {
  if (v === undefined || v === null) { if (required) validation({ reference: 'required' }); return null; }
  if (typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some(k => k !== 'type' && k !== 'id')) validation({ reference: 'invalid' });
  if (typeof v.type !== 'string' || !REF_TYPE_RE.test(v.type) || typeof v.id !== 'string' || !REF_ID_RE.test(v.id)) validation({ reference: 'invalid' });
  return { type: v.type, id: v.id };
}
const uuid = (v, field) => { if (typeof v !== 'string' || !UUID_RE.test(v)) validation({ [field]: 'invalid' }); return v.toLowerCase(); };
const customerNo = (v, field = 'customerNo') => { const s = typeof v === 'string' ? v.trim().toUpperCase() : ''; if (!CUSTOMER_NO_RE.test(s)) validation({ [field]: 'invalid' }); return s; };
const text = (v, field, { min = 0, max = 200, required = false } = {}) => {
  if (v === undefined || v === null || v === '') { if (required || min > 0) validation({ [field]: 'required' }); return null; }
  if (typeof v !== 'string') validation({ [field]: 'invalid' });
  const s = v.normalize('NFKC').replace(/[\u0000-\u001F\u007F<>]/g, '').replace(/\s+/g, ' ').trim();
  if (s.length < min) validation({ [field]: min > 0 ? 'required' : 'invalid' }); if (s.length > max) validation({ [field]: 'too_long' });
  return s || null;
};
// Rejects fields that are not part of the request (catches typos such as "amount" instead of "amountToman").
function only(body, allowed) { const extra = Object.keys(body).filter(k => !allowed.includes(k)); if (extra.length) validation(Object.fromEntries(extra.slice(0, 5).map(k => [String(k).slice(0, 40), 'unknown_field']))); return body; }
// A database bigint arrives from pg as a string; it is always within the safe range because of the CHECK constraints.
const num = v => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new Error('UNSAFE_INTEGER'); return n; };

module.exports = { CURRENCY, UNIT, MAX_TX, MAX_BALANCE, IDEM_RE, UUID_RE, CUSTOMER_NO_RE, amount, currency, idempotencyKey, reference, uuid, customerNo, text, only, num, fail, validation };
