'use strict';
// Picks the single-use token out of the sandbox mail outbox. listOutbox() returns the NEWEST mail first, so a lookup by template
// alone returns the mail of whoever registered last. Always select by template AND recipient (Stage 3B fix, see docs/STAGE3B-FIX-ROOT-CAUSES.md).
function tokenFromOutbox(rows, template, to) {
  const want = String(to || '').toLowerCase();
  const m = (rows || []).find(x => x.template === template && String(x.to_email).toLowerCase() === want);
  const t = m && /#\/[a-z]+\/([A-Za-z0-9_-]{43})/.exec(m.body);
  return t ? t[1] : null;
}
module.exports = { tokenFromOutbox };
