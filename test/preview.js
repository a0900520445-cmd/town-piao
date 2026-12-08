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
  // PREVIEW_BIG=1980：改成 1980 個投開票所；PREVIEW_CANDS=8：改成 8 位候選人
  if (process.env.PREVIEW_BIG) {
    const n = Number(process.env.PREVIEW_BIG);
    const rows = Array.from({ length: n }, (_, i) => ({
      election_id: election.id, code: `S${String(i + 1).padStart(4, '0')}`, name: `預覽第${i + 1}投開票所`, village: `第${(i % 66) + 1}里`, electors: 700 + (i % 9) * 40,
    }));
    await fake.db.from('stations').delete().eq('election_id', election.id);
    await fake.db.from('stations').insert(rows);
    const total = rows.reduce((a, r) => a + r.electors, 0);
    await fake.db.from('elections').update({ total_electors: total }).eq('id', election.id);
  }
  if (process.env.PREVIEW_CANDS) {
    const names = ['林志豪', '周怡君', '蔡宗翰', '許雅婷', '鄭文傑', '謝佩珊'];
    const colors = ['#c0392b', '#16a085', '#8e6e1b', '#34495e', '#d35400', '#2980b9'];
    const extra = Math.max(0, Number(process.env.PREVIEW_CANDS) - 4);
    await fake.db.from('candidates').insert(Array.from({ length: extra }, (_, i) => ({ election_id: election.id, number: 5 + i, name: names[i], party: '無黨籍', party_color: colors[i], slogan: '' })));
  }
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
    const stationsAll = (await db.from('stations').select('electors').eq('election_id', election.id)).data;
    const electorsAll = (await (async () => { let t = 0; for (let p = 0; ; p++) { const r = (await db.from('stations').select('electors').eq('election_id', election.id).range(p * 1000, p * 1000 + 999)).data; t += r.reduce((a, x) => a + x.electors, 0); if (r.length < 1000) break; } return t; })());
    void stationsAll;
    const cast = Math.round(electorsAll * 0.7);
    const shares = [0.34, 0.27, 0.17, 0.12, 0.05, 0.03, 0.01, 0.01].slice(0, cands.length);
    const norm = shares.reduce((a, b) => a + b, 0);
    const invalid = Math.round(cast * 0.015);
    const targets = Object.fromEntries(cands.map((c, i) => [c.id, Math.round(((cast - invalid) * shares[i]) / norm)]));
    await autocount.start({
      targets,
      invalid,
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
