'use strict';
// Booking state machine (Stage 3C, SANDBOX). The same transition list is stored in the database (migration 0005,
// booking_allowed_transitions) and a test keeps both identical. Reservation confirmation (`reserved`) is NOT ticket issuance (`ticketed`).
const TRANSITIONS = {
  created: ['funds_held', 'failed'],
  funds_held: ['submitting', 'awaiting_operator', 'expired', 'cancelled', 'failed'],
  submitting: ['reserved', 'failed', 'provider_unknown'],
  awaiting_operator: ['reserved', 'failed'],
  provider_unknown: ['reserved', 'ticketed', 'failed'],
  reserved: ['ticketing', 'cancel_requested', 'failed'],
  ticketing: ['ticketed', 'ticket_unknown', 'failed'],
  ticket_unknown: ['ticketed', 'reserved', 'failed'],
  ticketed: ['cancel_requested', 'completed'],
  cancel_requested: ['cancelled', 'partially_cancelled', 'cancel_unknown', 'ticketed', 'reserved'],
  cancel_unknown: ['cancelled', 'partially_cancelled', 'ticketed', 'reserved'],
  partially_cancelled: ['cancel_requested', 'cancelled', 'completed'],
  cancelled: [], failed: [], expired: [], completed: []
};
const STATES = Object.keys(TRANSITIONS);
const TERMINAL = new Set(STATES.filter(s => TRANSITIONS[s].length === 0));
// The provider outcome is not known. Money must stay exactly where it is until it is resolved.
const UNCERTAIN = new Set(['submitting', 'provider_unknown', 'ticketing', 'ticket_unknown', 'cancel_requested', 'cancel_unknown']);
const canTransition = (from, to) => !!TRANSITIONS[from] && TRANSITIONS[from].includes(to);
const isTerminal = s => TERMINAL.has(s);
const isUncertain = s => UNCERTAIN.has(s);

// Which ledger action is allowed to run when a booking LEAVES `from` for `to`. Nothing may release or capture money by guessing.
//  release: the provider definitely holds nothing for us.   capture: the provider definitely issued the ticket.   refund: a definite cancellation.
function ledgerActionFor(from, to) {
  if (!canTransition(from, to)) return { allowed: false, action: null, why: 'illegal transition' };
  if (to === 'ticketed') return { allowed: true, action: from === 'cancel_requested' || from === 'cancel_unknown' ? null : 'capture' };
  if (to === 'failed') return { allowed: true, action: from === 'created' ? null : 'release' };
  if (to === 'expired' || (to === 'cancelled' && from === 'funds_held')) return { allowed: true, action: 'release' };
  if (to === 'cancelled' || to === 'partially_cancelled') return { allowed: true, action: 'refund' };
  return { allowed: true, action: null };
}
// A transition INTO `failed` from an uncertain state is only legal with definite evidence (never as a timeout reaction).
const needsEvidence = (from, to) => (to === 'failed' && UNCERTAIN.has(from) && from !== 'submitting') || (from === 'provider_unknown' && to === 'ticketed') || (from === 'cancel_unknown' && to !== 'ticketed' && to !== 'reserved') || from === 'ticket_unknown';
module.exports = { TRANSITIONS, STATES, TERMINAL, UNCERTAIN, canTransition, isTerminal, isUncertain, ledgerActionFor, needsEvidence };
