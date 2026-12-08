'use strict';
const http = require('http');
const config = require('./config');
const app = require('./app');
const realtime = require('./realtime');
const results = require('./services/results');
const bootstrap = require('./services/bootstrap');
const autocount = require('./services/autocount');

async function main() {
  await bootstrap.run();
  await autocount.init();

  const server = http.createServer(app);
  realtime.attach(server);
  server.listen(config.port, () => console.log(`[server] 已啟動 http://localhost:${config.port}`));

  // 定時比對資料版本：直接在 Supabase 後台改資料、或其他程式寫入時，也能推播給所有人
  const poller = setInterval(async () => {
    try {
      const bundle = await results.getBundle(true);
      const version = bundle ? bundle.results.version : null;
      if (version !== realtime.getLastVersion()) realtime.broadcastResults(bundle ? bundle.results : null);
    } catch (err) {
      console.error('[poll]', err.message);
    }
  }, config.pollIntervalMs);
  poller.unref();

  // 自動開票：每秒依時間推進一次票數（票數在記憶體計算，資料庫約每 6 秒批次寫入一次）
  setInterval(() => autocount.tick(), 1000).unref();

  const shutdown = (signal) => {
    console.log(`[server] 收到 ${signal}，準備關閉`);
    realtime.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[server] 啟動失敗', err);
  process.exit(1);
});
