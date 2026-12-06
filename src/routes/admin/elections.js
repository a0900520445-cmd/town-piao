'use strict';
const router = require('express').Router();
const h = require('../../utils/asyncHandler');
const { db, unwrap, fetchAll } = require('../../db');
const { requireRole } = require('../../middleware/auth');
const { schemas, parse } = require('../../validators');
const { HttpError } = require('../../utils/httpError');
const { electionDto } = require('../../utils/mappers');
const audit = require('../../services/audit');
const publisher = require('../../services/publisher');
const snapshots = require('../../services/snapshots');
const autocount = require('../../services/autocount');

const superOnly = requireRole('super');
const toRow = (d) => ({
  name: d.name,
  area: d.area,
  commission_name: d.commissionName,
  election_date: d.electionDate,
  total_electors: d.totalElectors,
  is_demo: d.isDemo,
});

async function find(id) {
  const rows = unwrap(await db.from('elections').select('*').eq('id', id).limit(1));
  if (!rows[0]) throw new HttpError(404, '找不到這個選舉');
  return rows[0];
}

router.get(
  '/',
  h(async (req, res) => {
    const rows = unwrap(await db.from('elections').select('*').order('created_at', { ascending: false }));
    res.json(rows.map(electionDto));
  })
);

router.post(
  '/',
  superOnly,
  h(async (req, res) => {
    const data = parse(schemas.election, req.body);
    const current = unwrap(await db.from('elections').select('id').eq('is_current', true).limit(1));
    const [row] = unwrap(
      await db.from('elections').insert({ ...toRow(data), is_current: current.length === 0 }).select()
    );
    await audit.log(req, 'election.create', row.name);
    if (row.is_current) await publisher.publish();
    res.status(201).json(electionDto(row));
  })
);

router.put(
  '/:id',
  superOnly,
  h(async (req, res) => {
    const data = parse(schemas.election, req.body);
    await find(req.params.id);
    if (data.totalElectors > 0) {
      const usedRows = await fetchAll(() => db.from('stations').select('electors').eq('election_id', req.params.id).order('id'));
      const used = usedRows.reduce((a, s) => a + s.electors, 0);
      if (data.totalElectors < used) {
        throw new HttpError(422, `總選舉人數不可小於各投開票所已分配的 ${used.toLocaleString('en-US')} 人`, 'VALIDATION', 'totalElectors');
      }
    }
    const [row] = unwrap(await db.from('elections').update(toRow(data)).eq('id', req.params.id).select());
    await audit.log(req, 'election.update', row.name);
    if (row.is_current) await publisher.publish();
    res.json(electionDto(row));
  })
);

/** 切換「目前選舉」：前台只會顯示目前選舉 */
router.post(
  '/:id/activate',
  superOnly,
  h(async (req, res) => {
    const target = await find(req.params.id);
    if (autocount.isRunning()) throw new HttpError(409, '自動開票進行中，請先停止再切換選舉');
    unwrap(await db.from('elections').update({ is_current: false }).eq('is_current', true));
    unwrap(await db.from('elections').update({ is_current: true }).eq('id', target.id));
    await audit.log(req, 'election.activate', target.name);
    await publisher.publish();
    res.json({ ok: true });
  })
);

/** 開始開票 / 結束開票 / 重新開啟 */
router.post(
  '/:id/status',
  h(async (req, res) => {
    const { status } = parse(schemas.electionStatus, req.body);
    const election = await find(req.params.id);
    if (election.status === status) return res.json(electionDto(election));
    if (autocount.isRunning(election.id)) throw new HttpError(409, '自動開票進行中，請先到「自動開票」停止，或按「立即完成」');

    // 結束後要重新開啟，影響已公布的結果，只有超級管理員可以操作
    if (election.status === 'finished' && req.admin.role !== 'super') {
      throw new HttpError(403, '只有超級管理員可以重新開啟已結束的選舉');
    }
    if (status === 'preparing' && req.admin.role !== 'super') {
      throw new HttpError(403, '只有超級管理員可以將選舉退回準備中');
    }

    const patch = { status, finished_at: status === 'finished' ? new Date().toISOString() : null };
    const [row] = unwrap(await db.from('elections').update(patch).eq('id', election.id).select());

    // 離開「已結束」時，當選標記一併清除，之後需重新宣布
    if (election.status === 'finished') {
      unwrap(await db.from('candidates').update({ is_elected: false }).eq('election_id', election.id));
    }
    await audit.log(req, 'election.status', election.name, { from: election.status, to: status });
    if (row.is_current) await publisher.publish();
    res.json(electionDto(row));
  })
);

router.delete(
  '/:id',
  superOnly,
  h(async (req, res) => {
    const election = await find(req.params.id);
    if (election.is_current) throw new HttpError(409, '無法刪除目前使用中的選舉，請先切換到其他選舉');
    await snapshots.clear(election.id);
    unwrap(await db.from('elections').delete().eq('id', election.id));
    await audit.log(req, 'election.delete', election.name);
    res.json({ ok: true });
  })
);

module.exports = router;
