'use strict';
// RFC 6238 TOTP (SHA-1, 30 s, 6 digits) as used by Google Authenticator / Microsoft Authenticator / Aegis.
const crypto = require('crypto');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) { let bits = 0, value = 0, out = ''; for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(value << (5 - bits)) & 31]; return out; }
function base32Decode(s) {
  const clean = String(s || '').toUpperCase().replace(/=+$/, '').replace(/\s/g, ''); if (!/^[A-Z2-7]+$/.test(clean)) return null;
  let bits = 0, value = 0; const out = []; for (const ch of clean) { value = (value << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out);
}
function hotp(key, counter) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest(), o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1000000)).padStart(6, '0');
}
// Returns the matching counter (for replay protection) or 0. Window: previous, current and next 30-second step.
function verify(secretB32, code, nowMs = Date.now(), lastCounter = 0) {
  const key = base32Decode(secretB32); if (!key || key.length < 10 || !/^\d{6}$/.test(String(code || ''))) return 0;
  const t = Math.floor(nowMs / 30000);
  for (const c of [t - 1, t, t + 1]) { if (c <= lastCounter) continue; const want = Buffer.from(hotp(key, c)), got = Buffer.from(String(code)); if (crypto.timingSafeEqual(want, got)) return c; }
  return 0;
}
const newSecret = () => base32Encode(crypto.randomBytes(20));
const otpauthUri = (secret, account, issuer = 'Miri Iran') => 'otpauth://totp/' + encodeURIComponent(issuer + ':' + account) + '?secret=' + secret + '&issuer=' + encodeURIComponent(issuer) + '&algorithm=SHA1&digits=6&period=30';
module.exports = { base32Encode, base32Decode, hotp, verify, newSecret, otpauthUri };
