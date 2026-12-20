'use strict';
// Visitor IP behind Render's proxy, for rate limits and login lockouts.
// Render forwards a client-supplied X-Forwarded-For unchanged and only APPENDS to it, so its FIRST entry is attacker-controlled:
// rotating a fake first entry would bypass the admin login lockout and the API rate limit.
// Render always sits behind Cloudflare, which ALWAYS sets CF-Connecting-IP from the real TCP peer (overwriting any client value):
// use it first. True-Client-IP comes second, because Cloudflare adds it only when its "Add True-Client-IP" transform is enabled;
// otherwise a client-supplied value could pass through unchanged (R6.3 review).
// Fallback: the LAST X-Forwarded-For entry (added by the proxy closest to us), never the first. Without trustProxy: the socket address.
const IP_RE = /^[0-9a-fA-F:.]{3,45}$/;
function clientIpFrom(headers, remoteAddress, trustProxy) {
  if (trustProxy) {
    for (const h of ['cf-connecting-ip', 'true-client-ip']) { const v = String(headers[h] || '').trim(); if (IP_RE.test(v)) return v; }
    const parts = String(headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean), last = parts[parts.length - 1];
    if (last && IP_RE.test(last)) return last;
  }
  return remoteAddress || 'unknown';
}
module.exports = { clientIpFrom };
