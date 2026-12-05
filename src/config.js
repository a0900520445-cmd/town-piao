'use strict';
require('dotenv').config();

const isProd = process.env.NODE_ENV === 'production';

function need(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`[config] 缺少環境變數 ${name}，請參考 .env.example`);
    process.exit(1);
  }
  return value;
}

const config = {
  isProd,
  port: Number(process.env.PORT) || 3000,
  supabaseUrl: need('SUPABASE_URL'),
  supabaseKey: need('SUPABASE_SERVICE_KEY'),
  jwtSecret: need('JWT_SECRET'),
  cookieName: 'tec_session',
  sessionHours: 12,
  maxLoginFailures: 5,
  lockMinutes: 15,
  storageBucket: process.env.STORAGE_BUCKET || 'candidate-photos',
  pollIntervalMs: Math.max(3000, Number(process.env.POLL_INTERVAL_MS) || 20000),
  bootstrapAdmin: {
    username: process.env.ADMIN_USERNAME || 'admin',
    password: process.env.ADMIN_PASSWORD || '',
  },
};

if (isProd && config.jwtSecret.length < 32) {
  console.error('[config] 正式環境的 JWT_SECRET 至少需要 32 個字元');
  process.exit(1);
}

module.exports = config;
