'use strict';
// Visitor IP behind Render's proxy, for rate limits and login lockouts.
// Render forwards a client-supplied X-Forwarded-For unchanged and only APPENDS to it, so its FIRST entry is attacker-controlled:
// rotating a fake first entry would bypass the admin login lockout and the API rate limit. Render always sits behind Cloudflare,
// which sets True-Client-IP / CF-Connecting-IP from the real TCP peer (a client cannot spoof it there): use that first.
// Fallback: the LAST X-Forwarded-For entry (added by the proxy closest to us), never the first. Without trustProxy: the socket address.
const IP_RE = /^[0-9a-fA-F:.]{3,45}$/;
function clientIpFrom(headers, remoteAddress, trustProxy) {
  if (trustProxy) {
    for (const h of ['true-client-ip', 'cf-connecting-ip']) { const v = String(headers[h] || '').trim(); if (IP_RE.test(v)) return v; }
    const parts = String(headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean), last = parts[parts.length - 1];
    if (last && IP_RE.test(last)) return last;
  }
  return remoteAddress || 'unknown';
}
module.exports = { clientIpFrom };
