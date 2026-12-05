'use strict';
const router = require('express').Router();
const h = require('../../utils/asyncHandler');
const { db, unwrap } = require('../../db');
const { requireRole } = require('../../middleware/auth');
const { schemas, parse } = require('../../validators');
const { HttpError } = require('../../utils/httpError');
const { stationDto } = require('../../utils/mappers');
const { requireCurrent } = require('../../services/elections');
const audit = require('../../services/audit');
const publisher = require('../../services/publisher');

const canWrite = requireRole('super', 'manager');
const toRow = (d) => ({ code: d.code, name: d.name, village: d.village, electors: d.electors });

async function findInElection(id, election) {
  const rows = unwrap(await db.from('stations').select('*').eq('id', id).eq('election_id', election.id).limit(1));
  if (!rows[0]) throw new HttpError(404, '找不到這個投開票所');
  return rows[0];
}

router.get(
  '/',
  h(async (req, res) => {
    const election = await requireCurrent();
    const rows = unwrap(await db.from('stations').select('*').eq('election_id', election.id).order('code').limit(5000));
    const totalFromStations = rows.reduce((a, s) => a + s.electors, 0);
    res.json({
      election: { id: election.id, status: election.status, totalElectors: election.total_electors },
      totalFromStations,
      stations: rows.map(stationDto),
    });
  })
);

router.post(
  '/',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    if (election.status === 'finished') throw new HttpError(409, '選舉已結束，無法新增投開票所');
    const data = parse(schemas.station, req.body);
    const [row] = unwrap(await db.from('stations').insert({ ...toRow(data), election_id: election.id }).select());
    await audit.log(req, 'station.create', `${row.code} ${row.name}`);
    await publisher.publish();
    res.status(201).json(stationDto(row));
  })
);

router.put(
  '/:id',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const current = await findInElection(req.params.id, election);
    const data = parse(schemas.station, req.body);
    const [row] = unwrap(await db.from('stations').update(toRow(data)).eq('id', current.id).select());
    await audit.log(req, 'station.update', `${row.code} ${row.name}`);
    await publisher.publish();
    res.json(stationDto(row));
  })
);

router.delete(
  '/:id',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const current = await findInElection(req.params.id, election);
    if (current.status === 'done') throw new HttpError(409, '此投開票所已完成開票，無法刪除');
    unwrap(await db.from('stations').delete().eq('id', current.id));
    await audit.log(req, 'station.delete', `${current.code} ${current.name}`);
    await publisher.publish();
    res.json({ ok: true });
  })
);

/**
 * 批次匯入：每行一個投開票所，欄位順序為「代碼, 名稱, 里別, 選舉人數」，
 * 可用逗號或 Tab 分隔（直接從 Excel 複製貼上即可）。代碼已存在的會更新。
 */
router.post(
  '/import',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    if (election.status === 'finished') throw new HttpError(409, '選舉已結束，無法匯入投開票所');
    const text = String((req.body && req.body.text) || '').trim();
    if (!text) throw new HttpError(422, '請貼上要匯入的資料');

    const rows = [];
    const errors = [];
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const cells = line.split(/\t|,|，/).map((c) => c.trim());
      if (i === 0 && /^(code|代碼)$/i.test(cells[0])) return; // 略過標題列
      const parsed = schemas.station.safeParse({ code: cells[0], name: cells[1], village: cells[2], electors: cells[3] });
      if (!parsed.success) errors.push(`第 ${i + 1} 行：${parsed.error.issues[0].message}`);
      else rows.push({ ...toRow(parsed.data), election_id: election.id });
    });

    if (errors.length) {
      const more = errors.length > 5 ? `（另有 ${errors.length - 5} 筆錯誤）` : '';
      throw new HttpError(422, errors.slice(0, 5).join('；') + more);
    }
    if (!rows.length) throw new HttpError(422, '沒有可匯入的資料');
    if (new Set(rows.map((r) => r.code)).size !== rows.length) throw new HttpError(422, '匯入資料中有重複的代碼');

    for (let i = 0; i < rows.length; i += 200) {
      unwrap(await db.from('stations').upsert(rows.slice(i, i + 200), { onConflict: 'election_id,code' }));
    }
    await audit.log(req, 'station.import', null, { count: rows.length });
    await publisher.publish();
    res.json({ ok: true, imported: rows.length });
  })
);

/** 用各投開票所的選舉人數加總，更新選舉的總選舉人數 */
router.post(
  '/sync-electors',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const rows = unwrap(await db.from('stations').select('electors').eq('election_id', election.id).limit(5000));
    const total = rows.reduce((a, s) => a + s.electors, 0);
    unwrap(await db.from('elections').update({ total_electors: total }).eq('id', election.id));
    await audit.log(req, 'election.sync_electors', election.name, { total });
    await publisher.publish();
    res.json({ ok: true, totalElectors: total });
  })
);

module.exports = router;
