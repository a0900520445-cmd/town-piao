'use strict';
/** 開票作業：輸入各投開票所的得票數 */
const router = require('express').Router();
const h = require('../../utils/asyncHandler');
const { db, unwrap, fetchAll } = require('../../db');
const { schemas, parse } = require('../../validators');
const { HttpError } = require('../../utils/httpError');
const { stationDto, candidateDto } = require('../../utils/mappers');
const { requireCurrent } = require('../../services/elections');
const audit = require('../../services/audit');
const publisher = require('../../services/publisher');

const sum = (arr) => arr.reduce((a, b) => a + b, 0);

async function findStation(id, election) {
  const rows = unwrap(await db.from('stations').select('*').eq('id', id).eq('election_id', election.id).limit(1));
  if (!rows[0]) throw new HttpError(404, '找不到這個投開票所');
  return rows[0];
}

/** 開票作業清單：所有投開票所與目前輸入的票數合計 */
router.get(
  '/',
  h(async (req, res) => {
    const election = await requireCurrent();
    const [candidates, stations, votes] = await Promise.all([
      db.from('candidates').select('*').eq('election_id', election.id).order('number').then(unwrap),
      fetchAll(() => db.from('stations').select('*').eq('election_id', election.id).order('code')),
      fetchAll(() =>
        db.from('station_votes').select('station_id,votes').eq('election_id', election.id).order('station_id').order('candidate_id')
      ),
    ]);
    const validBy = new Map();
    votes.forEach((v) => validBy.set(v.station_id, (validBy.get(v.station_id) || 0) + v.votes));

    res.json({
      election: { id: election.id, name: election.name, status: election.status },
      candidates: candidates.map(candidateDto),
      stations: stations.map((s) => ({ ...stationDto(s), valid: validBy.get(s.id) || 0 })),
    });
  })
);

/** 單一投開票所目前的輸入內容 */
router.get(
  '/:stationId',
  h(async (req, res) => {
    const election = await requireCurrent();
    const station = await findStation(req.params.stationId, election);
    const rows = unwrap(await db.from('station_votes').select('candidate_id,votes').eq('station_id', station.id));
    const votes = {};
    rows.forEach((r) => (votes[r.candidate_id] = r.votes));
    res.json({ station: stationDto(station), votes });
  })
);

/** 儲存開票結果；status 為 done 時才會列入前台公布的數字 */
router.put(
  '/:stationId',
  h(async (req, res) => {
    const election = await requireCurrent();
    if (election.status === 'preparing') throw new HttpError(409, '尚未開始開票，請先在「總覽」按下「開始開票」');
    if (election.status === 'finished') throw new HttpError(409, '選舉已結束，無法修改開票結果');

    const station = await findStation(req.params.stationId, election);
    const data = parse(schemas.count, req.body);

    // 樂觀鎖：避免兩位人員同時修改同一個投開票所而互相覆蓋
    if (data.expectedUpdatedAt && new Date(data.expectedUpdatedAt).getTime() !== new Date(station.updated_at).getTime()) {
      throw new HttpError(409, '這個投開票所剛剛已被其他人員更新，請關閉後重新開啟再輸入');
    }

    const candidates = unwrap(await db.from('candidates').select('id').eq('election_id', election.id));
    const ids = new Set(candidates.map((c) => c.id));
    for (const id of Object.keys(data.votes)) {
      if (!ids.has(id)) throw new HttpError(422, '資料中包含不屬於本次選舉的候選人');
    }
    const votes = Object.fromEntries(candidates.map((c) => [c.id, data.votes[c.id] || 0]));
    const valid = sum(Object.values(votes));
    const cast = valid + data.invalid;

    if (data.status === 'done') {
      if (cast === 0) throw new HttpError(422, '尚未輸入任何票數，無法標示為開票完成');
      if (station.electors > 0 && cast > station.electors) {
        throw new HttpError(422, `投票數 ${cast.toLocaleString('en-US')} 超過選舉人數 ${station.electors.toLocaleString('en-US')}，請檢查輸入是否正確`);
      }
    }

    unwrap(
      await db.from('station_votes').upsert(
        candidates.map((c) => ({ station_id: station.id, candidate_id: c.id, election_id: election.id, votes: votes[c.id] })),
        { onConflict: 'station_id,candidate_id' }
      )
    );
    const [row] = unwrap(
      await db
        .from('stations')
        .update({
          status: data.status,
          invalid_votes: data.invalid,
          counted_at: data.status === 'done' ? station.counted_at || new Date().toISOString() : null,
          updated_by: req.admin.username,
        })
        .eq('id', station.id)
        .select()
    );

    await audit.log(req, 'count.save', `${row.code} ${row.name}`, { status: data.status, valid, invalid: data.invalid });
    await publisher.publish();
    res.json({ ok: true, station: stationDto(row) });
  })
);

module.exports = router;
