'use strict';
// Passport / document numbers are encrypted before they reach the database (AES-256-GCM, a fresh random IV per value, the passenger id is bound as additional data
// so a ciphertext cannot be moved to another passenger). The key lives only in the server environment (BOOKING_PII_KEY, 64 hex characters), never in the repository.
const crypto = require('crypto');
function createPiiCipher(hexKey) {
  if (!/^[0-9a-fA-F]{64}$/.test(String(hexKey || ''))) { const e = new Error('BOOKING_PII_KEY must be 64 hexadecimal characters (32 bytes)'); e.code = 'PII_KEY_INVALID'; throw e; }
  const key = Buffer.from(hexKey, 'hex');
  return {
    encrypt(plain, aad) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(String(aad))); const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]); return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); },
    decrypt(enc, aad) { const raw = Buffer.from(String(enc).replace(/^v1:/, ''), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12)); d.setAAD(Buffer.from(String(aad))); d.setAuthTag(raw.subarray(12, 28)); return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'); }
  };
}
const last3 = doc => String(doc).slice(-3);
const mask = l3 => '******' + String(l3 || '');
module.exports = { createPiiCipher, last3, mask };
