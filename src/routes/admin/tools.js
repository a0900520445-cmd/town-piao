'use strict';
/** 匯出與工具：匯出報表、模擬開票、重設開票資料、建立示範選舉 */
const router = require('express').Router();
const h = require('../../utils/asyncHandler');
const { db, unwrap, fetchAll } = require('../../db');
const { requireRole } = require('../../middleware/auth');
const { schemas, parse } = require('../../validators');
const { toCsv, stamp } = require('../../utils/format');
const { requireCurrent } = require('../../services/elections');
const results = require('../../services/results');
const simulate = require('../../services/simulate');
const demo = require('../../services/demo');
const snapshots = require('../../services/snapshots');
const audit = require('../../services/audit');
const publisher = require('../../services/publisher');
const autocount = require('../../services/autocount');
const { HttpError } = require('../../utils/httpError');

const canExport = requireRole('super', 'manager');
const superOnly = requireRole('super');

function sendCsv(res, name, rows) {
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}-${stamp()}.csv`);
  res.send(toCsv(rows));
}

/** 各候選人得票彙總 */
router.get(
  '/export/results.csv',
  canExport,
  h(async (req, res) => {
    const bundle = await results.getBundle(true);
    if (!bundle) return res.status(409).json({ error: '尚未設定目前選舉' });
    const r = bundle.results;
    const rows = [[r.election.name], ['號次', '姓名', '推薦政黨', '得票數', '得票率', '名次', '當選']];
    [...r.candidates]
      .sort((a, b) => a.number - b.number)
      .forEach((c) => rows.push([c.number, c.name, c.party, c.votes, (c.share * 100).toFixed(2) + '%', c.rank, c.isElected ? '是' : '']));
    rows.push([]);
    rows.push(['有效票數', r.turnout.valid]);
    rows.push(['無效票數', r.turnout.invalid]);
    rows.push(['投票數', r.turnout.cast]);
    rows.push(['投票率', (r.turnout.rate * 100).toFixed(2) + '%']);
    rows.push(['已開票所數', `${r.progress.done}/${r.progress.total}`]);
    sendCsv(res, '開票結果彙總', rows);
  })
);

/** 各投開票所明細 */
router.get(
  '/export/stations.csv',
  canExport,
  h(async (req, res) => {
    const election = await requireCurrent();
    const [candidates, stations, votes] = await Promise.all([
      db.from('candidates').select('id,number,name').eq('election_id', election.id).order('number').then(unwrap),
      fetchAll(() => db.from('stations').select('*').eq('election_id', election.id).order('code')),
      fetchAll(() =>
        db.from('station_votes').select('station_id,candidate_id,votes').eq('election_id', election.id).order('station_id').order('candidate_id')
      ),
    ]);
    const by = new Map();
    votes.forEach((v) => by.set(`${v.station_id}:${v.candidate_id}`, v.votes));
    const statusText = { pending: '未開票', counting: '開票中', done: '已完成' };

    const rows = [['代碼', '投開票所', '里別', '選舉人數', '狀態', ...candidates.map((c) => `${c.number}號 ${c.name}`), '有效票', '無效票', '投票數', '投票率']];
    stations.forEach((s) => {
      const cv = candidates.map((c) => by.get(`${s.id}:${c.id}`) || 0);
      const valid = cv.reduce((a, b) => a + b, 0);
      const cast = valid + s.invalid_votes;
      const done = s.status === 'done';
      rows.push([
        s.code, s.name, s.village, s.electors, statusText[s.status],
        ...cv.map((n) => (done ? n : '')),
        done ? valid : '', done ? s.invalid_votes : '', done ? cast : '',
        done && s.electors ? ((cast / s.electors) * 100).toFixed(2) + '%' : '',
      ]);
    });
    sendCsv(res, '各投開票所明細', rows);
  })
);

/** 模擬開票：隨機讓幾個投開票所完成開票 */
router.post(
  '/simulate',
  superOnly,
  h(async (req, res) => {
    const { steps } = parse(schemas.simulate, req.body);
    if (autocount.isRunning()) throw new HttpError(409, '自動開票進行中，請先停止');
    const outcome = await simulate.step(steps, `${req.admin.username}（模擬）`);
    await audit.log(req, 'tools.simulate', null, outcome);
    await publisher.publish();
    res.json({ ok: true, ...outcome });
  })
);

/** 清除所有開票資料，選舉回到「準備中」 */
router.post(
  '/reset-counting',
  superOnly,
  h(async (req, res) => {
    const election = await requireCurrent();
    await autocount.abort();
    unwrap(await db.from('station_votes').delete().eq('election_id', election.id));
    unwrap(await db.from('stations').update({ status: 'pending', invalid_votes: 0, counted_at: null, updated_by: null }).eq('election_id', election.id));
    unwrap(await db.from('candidates').update({ is_elected: false }).eq('election_id', election.id));
    unwrap(await db.from('elections').update({ status: 'preparing', finished_at: null }).eq('id', election.id));
    await snapshots.clear(election.id);
    await audit.log(req, 'tools.reset', election.name);
    await publisher.publish();
    res.json({ ok: true });
  })
);

/** 建立虛構的示範選舉並設為目前選舉 */
router.post(
  '/seed-demo',
  superOnly,
  h(async (req, res) => {
    const election = await demo.seed();
    await audit.log(req, 'tools.seed_demo', election.name);
    await publisher.publish();
    res.json({ ok: true, electionId: election.id });
  })
);

module.exports = router;
