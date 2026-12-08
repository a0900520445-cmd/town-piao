'use strict';
const router = require('express').Router();
const h = require('../../utils/asyncHandler');
const { db, unwrap } = require('../../db');
const { stationTotals } = require('../../services/data');
const { requireRole } = require('../../middleware/auth');
const { schemas, parse } = require('../../validators');
const { requireCurrent } = require('../../services/elections');
const autocount = require('../../services/autocount');
const audit = require('../../services/audit');

router.use(requireRole('super', 'manager'));

/** 目前狀態與設定畫面需要的資料 */
router.get(
  '/',
  h(async (req, res) => {
    const election = await requireCurrent();
    const [candidates, totals, plan] = await Promise.all([
      db.from('candidates').select('id,number,name,party,party_color').eq('election_id', election.id).order('number').then(unwrap),
      // 自動開票進行中直接用記憶體的數字，不必每 4 秒讀一次上千所
      Promise.resolve(autocount.totals(election.id)).then((t) => t || stationTotals(election.id)),
      autocount.latest(election.id),
    ]);
    res.json({
      serverNow: new Date().toISOString(),
      election: { id: election.id, name: election.name, status: election.status },
      candidates: candidates.map((c) => ({ id: c.id, number: c.number, name: c.name, party: c.party, partyColor: c.party_color })),
      stationCount: totals.count,
      electors: totals.electors,
      running: autocount.isRunning(election.id),
      plan,
    });
  })
);

router.post(
  '/start',
  h(async (req, res) => {
    const data = parse(schemas.autoStart, req.body);
    const row = await autocount.start({
      targets: data.targets,
      invalid: data.invalid,
      durationSec: Math.round(data.minutes * 60),
      finishAction: data.finishAction,
      winnerId: data.winnerId,
      volatility: data.volatility,
      pace: data.pace,
    });
    await audit.log(req, 'auto.start', null, { minutes: data.minutes, finish: data.finishAction, pace: data.pace });
    res.json({ ok: true, plan: row.id });
  })
);

router.post(
  '/stop',
  h(async (req, res) => {
    await autocount.stop();
    await audit.log(req, 'auto.stop');
    res.json({ ok: true });
  })
);

router.post(
  '/finish-now',
  h(async (req, res) => {
    await autocount.finishNow();
    await audit.log(req, 'auto.finish_now');
    res.json({ ok: true });
  })
);

module.exports = router;
