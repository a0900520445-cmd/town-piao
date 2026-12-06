'use strict';
const router = require('express').Router();
const h = require('../../utils/asyncHandler');
const { db, unwrap, fetchAll } = require('../../db');
const { requireRole } = require('../../middleware/auth');
const { schemas, parse } = require('../../validators');
const { HttpError } = require('../../utils/httpError');
const { stationDto } = require('../../utils/mappers');
const { allocateInt } = require('../../utils/allocate');
const { requireCurrent } = require('../../services/elections');
const autocount = require('../../services/autocount');
const audit = require('../../services/audit');
const publisher = require('../../services/publisher');

const canWrite = requireRole('super', 'manager');
const toRow = (d) => ({ code: d.code, name: d.name, village: d.village, electors: d.electors });
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const fmt = (n) => Number(n).toLocaleString('en-US');

async function findInElection(id, election) {
  const rows = unwrap(await db.from('stations').select('*').eq('id', id).eq('election_id', election.id).limit(1));
  if (!rows[0]) throw new HttpError(404, '找不到這個投開票所');
  return rows[0];
}

const allStations = async (election) => unwrap(await db.from('stations').select('*').eq('election_id', election.id).order('code').limit(5000));

/** 各投開票所目前已開出的票數（有效＋無效）；調整選舉人數時不可低於此數 */
async function castMap(election, stations) {
  const votes = await fetchAll(() =>
    db.from('station_votes').select('station_id,votes').eq('election_id', election.id).order('station_id').order('candidate_id')
  );
  const map = new Map(stations.map((s) => [s.id, s.status === 'pending' ? 0 : s.invalid_votes]));
  const status = new Map(stations.map((s) => [s.id, s.status]));
  votes.forEach((v) => { if (status.get(v.station_id) !== 'pending') map.set(v.station_id, (map.get(v.station_id) || 0) + v.votes); });
  return map;
}

/** 設定這一所的選舉人數後，各所合計不可超過總選舉人數 */
function assertWithinTotal(election, others, electors) {
  if (election.total_electors > 0 && others + electors > election.total_electors) {
    const left = Math.max(0, election.total_electors - others);
    throw new HttpError(
      422,
      `各投開票所選舉人數合計將超過總選舉人數 ${fmt(election.total_electors)}。其他投開票所已分配 ${fmt(others)} 人，這一所最多還能設定 ${fmt(left)} 人`,
      'VALIDATION',
      'electors'
    );
  }
}

function assertNotRunning(election) {
  if (autocount.isRunning(election.id)) throw new HttpError(409, '自動開票進行中，請先停止再調整選舉人數');
}

router.get(
  '/',
  h(async (req, res) => {
    const election = await requireCurrent();
    const rows = await allStations(election);
    const allocated = sum(rows.map((s) => s.electors));
    res.json({
      election: { id: election.id, status: election.status, totalElectors: election.total_electors },
      totalFromStations: allocated,
      allocated,
      remaining: election.total_electors > 0 ? election.total_electors - allocated : null,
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
    assertNotRunning(election);
    const data = parse(schemas.station, req.body);
    const others = sum((await allStations(election)).map((s) => s.electors));
    assertWithinTotal(election, others, data.electors);
    const [row] = unwrap(await db.from('stations').insert({ ...toRow(data), election_id: election.id }).select());
    await audit.log(req, 'station.create', `${row.code} ${row.name}`);
    await publisher.publish();
    res.status(201).json(stationDto(row));
  })
);

// 注意：固定路徑（/total）必須寫在 /:id 之前，否則會被當成投開票所編號
/** 設定總選舉人數（不可小於各投開票所已分配的人數） */
router.put(
  '/total',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    assertNotRunning(election);
    const { totalElectors } = parse(schemas.electorsTotal, req.body);
    const used = sum((await allStations(election)).map((s) => s.electors));
    if (totalElectors > 0 && totalElectors < used) {
      throw new HttpError(422, `總選舉人數不可小於各投開票所已分配的 ${fmt(used)} 人`, 'VALIDATION', 'totalElectors');
    }
    unwrap(await db.from('elections').update({ total_electors: totalElectors }).eq('id', election.id));
    await audit.log(req, 'election.total_electors', election.name, { totalElectors });
    await publisher.publish();
    res.json({ ok: true, totalElectors });
  })
);

router.put(
  '/:id',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    assertNotRunning(election);
    const current = await findInElection(req.params.id, election);
    const data = parse(schemas.station, req.body);
    const stations = await allStations(election);
    assertWithinTotal(election, sum(stations.filter((s) => s.id !== current.id).map((s) => s.electors)), data.electors);
    const cast = (await castMap(election, stations)).get(current.id) || 0;
    if (data.electors < cast) {
      throw new HttpError(422, `這個投開票所已開出 ${fmt(cast)} 票，選舉人數不可低於此數`, 'VALIDATION', 'electors');
    }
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
    assertNotRunning(election);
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
    assertNotRunning(election);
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

    const existing = await allStations(election);
    const codes = new Set(rows.map((r) => r.code));
    const keep = sum(existing.filter((s) => !codes.has(s.code)).map((s) => s.electors));
    const incoming = sum(rows.map((r) => r.electors));
    if (election.total_electors > 0 && keep + incoming > election.total_electors) {
      throw new HttpError(422, `匯入後各投開票所選舉人數合計 ${fmt(keep + incoming)}，超過總選舉人數 ${fmt(election.total_electors)}（超出 ${fmt(keep + incoming - election.total_electors)} 人）。請先調高總選舉人數，或調整匯入的人數`);
    }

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
    assertNotRunning(election);
    const total = sum((await allStations(election)).map((s) => s.electors));
    unwrap(await db.from('elections').update({ total_electors: total }).eq('id', election.id));
    await audit.log(req, 'election.sync_electors', election.name, { total });
    await publisher.publish();
    res.json({ ok: true, totalElectors: total });
  })
);

/**
 * 自動分配選舉人數：把「總選舉人數」分配到各投開票所，加總剛好等於總數。
 *   mode：even 平均 ／ random 接近平均但各所略有不同 ／ proportional 依目前各所人數的比例縮放
 *   scope：all 全部重新分配 ／ empty 只分配給目前為 0 人的投開票所（其餘維持原樣，剩下的人數分給它們）
 */
router.post(
  '/distribute',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    if (election.status === 'finished') throw new HttpError(409, '選舉已結束，無法調整選舉人數');
    assertNotRunning(election);
    const { total, mode, scope } = parse(schemas.distribute, req.body);

    const stations = await allStations(election);
    if (!stations.length) throw new HttpError(409, '尚未建立投開票所');
    const targets = stations.filter((s) => scope === 'all' || s.electors === 0);
    if (!targets.length) throw new HttpError(422, '沒有人數為 0 的投開票所需要分配，請改選「全部重新分配」');

    const fixed = sum(stations.filter((s) => !targets.includes(s)).map((s) => s.electors));
    const pool = total - fixed;
    if (pool < 0) throw new HttpError(422, `其餘投開票所已分配 ${fmt(fixed)} 人，超過您輸入的總選舉人數 ${fmt(total)}`);
    if (pool < targets.length) {
      // 至少讓每所有一人以上，否則分配沒有意義
      throw new HttpError(422, `可分配的人數只有 ${fmt(pool)} 人，少於 ${targets.length} 個投開票所`);
    }

    let weights;
    if (mode === 'random') weights = targets.map(() => 0.8 + Math.random() * 0.4);
    else if (mode === 'proportional' && sum(targets.map((s) => s.electors)) > 0) weights = targets.map((s) => s.electors);
    else weights = targets.map(() => 1);
    const alloc = allocateInt(pool, weights);

    const cast = await castMap(election, stations);
    targets.forEach((s, i) => {
      const used = cast.get(s.id) || 0;
      if (alloc[i] < used) throw new HttpError(422, `${s.code} ${s.name} 已開出 ${fmt(used)} 票，分配到的 ${fmt(alloc[i])} 人不足`);
    });

    for (let i = 0; i < targets.length; i += 20) {
      await Promise.all(targets.slice(i, i + 20).map(async (s, k) => unwrap(await db.from('stations').update({ electors: alloc[i + k] }).eq('id', s.id))));
    }
    unwrap(await db.from('elections').update({ total_electors: total }).eq('id', election.id));
    await audit.log(req, 'station.distribute', election.name, { total, mode, scope, stations: targets.length });
    await publisher.publish();
    res.json({ ok: true, total, stations: targets.length, perStation: Math.round(pool / targets.length) });
  })
);

module.exports = router;
