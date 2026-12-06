'use strict';
/**
 * 不需要 Supabase 的本機預覽：npm run preview
 * 用記憶體內的資料庫啟動完整網站，並自動建立示範選舉、開出一部分投開票所。
 * 後台帳號 preview / preview-pass-1（資料只存在記憶體，重新啟動就會消失）。
 */
process.env.NODE_ENV = process.env.NODE_ENV || 'development';
process.env.SUPABASE_URL = 'http://fake.local';
process.env.SUPABASE_SERVICE_KEY = 'fake';
process.env.JWT_SECRET = 'preview-secret-preview-secret-preview-1234';
process.env.ADMIN_USERNAME = 'preview';
process.env.ADMIN_PASSWORD = 'preview-pass-1';
process.env.POLL_INTERVAL_MS = '5000';

const http = require('http');
const fake = require('./fake-supabase');
const dbPath = require.resolve('../src/db');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fake };

const app = require('../src/app');
const realtime = require('../src/realtime');
const bootstrap = require('../src/services/bootstrap');
const demo = require('../src/services/demo');
const simulate = require('../src/services/simulate');
const autocount = require('../src/services/autocount');
const publisher = require('../src/services/publisher');

(async () => {
  await bootstrap.run();
  const election = await demo.seed();
  const initial = Number(process.env.PREVIEW_STATIONS || 14);
  // 逐所開票並記錄快照，走勢圖才有資料可畫
  for (let i = 0; i < initial; i++) {
    await simulate.step(1, 'preview');
    await publisher.publish();
  }
  if (process.env.PREVIEW_FINISH === '1') {
    const { db } = fake;
    for (let i = 0; i < 100; i++) {
      const r = await simulate.step(1, 'preview');
      await publisher.publish();
      if (r.remaining <= 0) break;
    }
    await db.from('elections').update({ status: 'finished', finished_at: new Date().toISOString() }).eq('id', election.id);
    const cands = (await db.from('candidates').select('*').eq('election_id', election.id)).data;
    const votes = (await db.from('station_votes').select('*').eq('election_id', election.id)).data;
    const sums = {};
    votes.forEach((v) => (sums[v.candidate_id] = (sums[v.candidate_id] || 0) + v.votes));
    const top = cands.sort((a, b) => (sums[b.id] || 0) - (sums[a.id] || 0))[0];
    await db.from('candidates').update({ is_elected: true }).eq('id', top.id);
  }
  await publisher.publish();

  // PREVIEW_AUTO=分鐘數：啟動自動開票（陳建宏預設當選）
  if (process.env.PREVIEW_AUTO) {
    const { db } = fake;
    const cands = (await db.from('candidates').select('*').eq('election_id', election.id).order('number')).data;
    await autocount.start({
      targets: { [cands[0].id]: 9800, [cands[1].id]: 8200, [cands[2].id]: 5600, [cands[3].id]: 3300 },
      invalid: 520,
      durationSec: Math.round(Number(process.env.PREVIEW_AUTO) * 60),
      finishAction: 'declare',
      winnerId: cands[0].id,
      volatility: 'high',
      pace: 'bursty',
    });
    setInterval(() => autocount.tick(), 1500).unref();
  }

  const server = http.createServer(app);
  realtime.attach(server);
  const port = Number(process.env.PORT) || 3100;
  server.listen(port, () => console.log(`預覽網站：http://localhost:${port}　後台：/admin（preview / preview-pass-1）`));
})();
