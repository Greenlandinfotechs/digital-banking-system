/**
 * Protection for sensitive identifiers (BVN / NIN).
 *
 * One master key (KYC_ENCRYPTION_KEY) is stretched into two separate sub-keys with HKDF:
 *  - encryption key: AES-256-GCM, so the bank can recover the BVN when it must call NIBSS
 *  - lookup key:     HMAC-SHA256, so the bank can ask "is this BVN already used?" without decrypting
 * Using separate sub-keys means one key is never used for two different jobs.
 */
const crypto = require('crypto');
const config = require('../config');

const masterKey = Buffer.from(config.kycEncryptionKey, 'hex');
const deriveKey = (purpose) => Buffer.from(crypto.hkdfSync('sha256', masterKey, Buffer.alloc(0), purpose, 32));

const encryptionKey = deriveKey('kyc-encryption-v1');
const lookupKey = deriveKey('kyc-lookup-hash-v1');

/** Returns "v1.<iv>.<authTag>.<ciphertext>" (base64 parts). A new random IV every time. */
function encrypt(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const cipherText = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return ['v1', iv, authTag, cipherText].map((part) => (Buffer.isBuffer(part) ? part.toString('base64') : part)).join('.');
}

/** Reverses encrypt(). Throws if the data was tampered with (GCM authentication fails). */
function decrypt(payload) {
  const [version, iv, authTag, cipherText] = String(payload).split('.');
  if (version !== 'v1') throw new Error('Unsupported ciphertext version');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(authTag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(cipherText, 'base64')), decipher.final()]).toString('utf8');
}

/** Deterministic keyed hash: the same BVN always gives the same value, but it cannot be reversed or guessed. */
function lookupHash(value) {
  return crypto.createHmac('sha256', lookupKey).update(String(value)).digest('hex');
}

module.exports = { encrypt, decrypt, lookupHash };