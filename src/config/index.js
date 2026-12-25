require('dotenv').config({ quiet: true });

// Fail fast: refuse to start if critical settings are missing
const required = ['DATABASE_URL'];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 4000,
  db: {
    url: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true',
  },
};

config.isProduction = config.env === 'production';

module.exports = config;