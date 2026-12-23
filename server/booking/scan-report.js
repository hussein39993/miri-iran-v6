'use strict';
// R7.2.1 optional technical report about ONE passport scan, sent only when the customer presses the button (after seeing what is sent).
// It carries NO image and NO passport content: only measurements (sizes, light, angle, confidences), which checks passed and the
// warning codes. Every key and value is checked against this list; anything else is refused. Stored as one audit row.
const { AppError } = require('../errors');
const { writeAudit } = require('../customers/audit');
const NUM = { imageW: [1, 20000], imageH: [1, 20000], sharpness: [0, 1e7], contrast: [0, 255], brightness: [0, 255], glare: [0, 1], angle: [-360, 360], lineConf1: [0, 1], lineConf2: [0, 1],
  glyphs1: [0, 200], glyphs2: [0, 200], unreadable1: [0, 44], unreadable2: [0, 44], checksPassed: [0, 5], attempts: [0, 200], ms: [0, 600000], variant: [0, 10], fileKb: [0, 30000] };
const ENUM = { device: ['iphone', 'ipad', 'android', 'mac', 'windows', 'linux', 'other'], browser: ['safari', 'chrome', 'firefox', 'edge', 'samsung', 'other'], source: ['camera', 'camera_auto', 'upload', 'pdf', 'text'],
  method: ['geometric', 'search', 'none'], outcome: ['read', 'partial', 'not_found', 'error'], located: ['yes', 'no'] };
const CHECKS = ['documentNumber', 'birthDate', 'expiryDate', 'personalNumber', 'composite'];
// exact list of the scanner's warning codes: an arbitrary capital-letter word (a name) can never pass as a "code"
const CODES = new Set(['NOT_A_PASSPORT_MRZ', 'NAME_SPLIT_UNCERTAIN', 'NO_GIVEN_NAMES', 'NAME_CHARACTER_UNREADABLE', 'NAME_MAY_BE_TRUNCATED', 'DIGITS_IN_NAME_REPAIRED', 'COMPOSITE_CHECK_FAILED',
  'DOCUMENT_NUMBER_REPAIRED', 'DOCUMENT_NUMBER_AMBIGUOUS', 'PASSPORT_EXPIRED', 'SEX_NOT_SPECIFIED', 'NATIONALITY_UNKNOWN', 'ISSUER_UNKNOWN', 'NATIONALITY_SPECIAL_CODE', 'ISSUER_SPECIAL_CODE',
  'COUNTRY_CODE_REPAIRED', 'LINE_ALIGNMENT_REPAIRED', 'LINE1_ALIGNMENT_REPAIRED', 'CHARACTER_REPAIRED_BY_CHECK_DIGIT', 'NAME_FILLER_SUSPECT']);
function clean(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AppError(422, 'VALIDATION_ERROR', 'Invalid report.');
  const out = {}, bad = k => { throw new AppError(422, 'VALIDATION_ERROR', 'Invalid report.', { [k]: 'invalid' }); };
  for (const [k, v] of Object.entries(b)) {
    if (NUM[k]) { if (typeof v !== 'number' || !Number.isFinite(v) || v < NUM[k][0] || v > NUM[k][1]) bad(k); out[k] = Math.round(v * 1000) / 1000; }
    else if (ENUM[k]) { if (!ENUM[k].includes(v)) bad(k); out[k] = v; }
    else if (k === 'checks') { if (!v || typeof v !== 'object' || Array.isArray(v)) bad(k); out.checks = {}; for (const [c, ok] of Object.entries(v)) { if (!CHECKS.includes(c) || typeof ok !== 'boolean') bad(k); out.checks[c] = ok; } }
    else if (k === 'warnings') { if (!Array.isArray(v) || v.length > 20 || v.some(x => !CODES.has(x))) bad(k); out.warnings = Array.from(new Set(v)); }
    else bad(k);
  }
  if (!out.outcome) bad('outcome'); return out;
}
async function saveReport(db, customerId, body, ctx) { const meta = clean(body); await db.tx(c => writeAudit(c, { actorType: 'customer', actorId: customerId, action: 'passport_scan_report', entityType: 'scan', entityId: null, ipHash: (ctx && ctx.ipHash) || null, meta })); return { saved: true }; }
module.exports = { clean, saveReport, CODES };
