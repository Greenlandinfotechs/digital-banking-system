require('dotenv').config({ quiet: true });

// Fail fast: refuse to start if critical settings are missing
const required = ['DATABASE_URL', 'JWT_SECRET', 'NIBSS_API_KEY', 'NIBSS_API_SECRET', 'NIBSS_BANK_CODE', 'KYC_ENCRYPTION_KEY', 'WEBHOOK_SECRET'];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}
if (process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long');
}
if (!/^[0-9a-fA-F]{64}$/.test(process.env.KYC_ENCRYPTION_KEY)) {
  throw new Error('KYC_ENCRYPTION_KEY must be 64 hex characters (32 bytes)');
}
if (!/^[A-Za-z0-9_-]{32,}$/.test(process.env.WEBHOOK_SECRET)) {
  throw new Error('WEBHOOK_SECRET must be at least 32 letters, digits, - or _');
}

const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 4000,
  db: {
    url: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true',
  },
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '1h',
    issuer: 'digital-banking-system',
  },
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS) || 12,
  kycEncryptionKey: process.env.KYC_ENCRYPTION_KEY,
  webhookSecret: process.env.WEBHOOK_SECRET,
  nibss: {
    baseUrl: process.env.NIBSS_BASE_URL || 'https://nibssbyphoenix.onrender.com',
    apiKey: process.env.NIBSS_API_KEY,
    apiSecret: process.env.NIBSS_API_SECRET,
    bankCode: process.env.NIBSS_BANK_CODE,
    bankName: process.env.NIBSS_BANK_NAME || 'Digital Bank',
    timeoutMs: Number(process.env.NIBSS_TIMEOUT_MS) || 70000, // Render free tier can take ~50s to wake up
  },
};

config.isProduction = config.env === 'production';

module.exports = config;