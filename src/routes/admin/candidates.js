'use strict';
const router = require('express').Router();
const multer = require('multer');
const config = require('../../config');
const h = require('../../utils/asyncHandler');
const { db, unwrap } = require('../../db');
const { requireRole } = require('../../middleware/auth');
const { schemas, parse } = require('../../validators');
const { HttpError } = require('../../utils/httpError');
const { candidateDto } = require('../../utils/mappers');
const { requireCurrent } = require('../../services/elections');
const audit = require('../../services/audit');
const publisher = require('../../services/publisher');

const canWrite = requireRole('super', 'manager');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) =>
    ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)
      ? cb(null, true)
      : cb(new HttpError(422, '照片僅支援 JPG、PNG 或 WebP 格式')),
});

const toRow = (d) => ({
  number: d.number,
  name: d.name,
  party: d.party,
  party_color: d.partyColor,
  slogan: d.slogan,
  bio: d.bio,
  photo_url: d.photoUrl,
});

async function findInElection(id, election) {
  const rows = unwrap(await db.from('candidates').select('*').eq('id', id).eq('election_id', election.id).limit(1));
  if (!rows[0]) throw new HttpError(404, '找不到這位候選人');
  return rows[0];
}

/** 已經有開票資料時，不允許更動會影響結果的設定（刪除或改號次） */
async function hasVotes(candidateId) {
  const rows = unwrap(await db.from('station_votes').select('votes').eq('candidate_id', candidateId).gt('votes', 0).limit(1));
  return rows.length > 0;
}

router.get(
  '/',
  h(async (req, res) => {
    const election = await requireCurrent();
    const rows = unwrap(await db.from('candidates').select('*').eq('election_id', election.id).order('number'));
    res.json({ election: { id: election.id, status: election.status }, candidates: rows.map(candidateDto) });
  })
);

router.post(
  '/',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    if (election.status === 'finished') throw new HttpError(409, '選舉已結束，無法新增候選人');
    const data = parse(schemas.candidate, req.body);
    const [row] = unwrap(await db.from('candidates').insert({ ...toRow(data), election_id: election.id }).select());
    await audit.log(req, 'candidate.create', `${row.number} ${row.name}`);
    await publisher.publish();
    res.status(201).json(candidateDto(row));
  })
);

router.put(
  '/:id',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const current = await findInElection(req.params.id, election);
    const data = parse(schemas.candidate, req.body);
    if (data.number !== current.number && election.status !== 'preparing' && (await hasVotes(current.id))) {
      throw new HttpError(409, '已有開票資料，無法變更號次');
    }
    const [row] = unwrap(await db.from('candidates').update(toRow(data)).eq('id', current.id).select());
    await audit.log(req, 'candidate.update', `${row.number} ${row.name}`);
    await publisher.publish();
    res.json(candidateDto(row));
  })
);

router.delete(
  '/:id',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const current = await findInElection(req.params.id, election);
    if (election.status !== 'preparing' && (await hasVotes(current.id))) {
      throw new HttpError(409, '已有開票資料，無法刪除候選人');
    }
    unwrap(await db.from('candidates').delete().eq('id', current.id));
    await audit.log(req, 'candidate.delete', `${current.number} ${current.name}`);
    await publisher.publish();
    res.json({ ok: true });
  })
);

/** 上傳候選人照片到 Supabase Storage */
router.post(
  '/:id/photo',
  canWrite,
  upload.single('photo'),
  h(async (req, res) => {
    if (!req.file) throw new HttpError(422, '請選擇要上傳的照片');
    const election = await requireCurrent();
    const current = await findInElection(req.params.id, election);
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[req.file.mimetype];
    const path = `${election.id}/${current.id}-${Date.now()}.${ext}`;

    const { error } = await db.storage.from(config.storageBucket).upload(path, req.file.buffer, {
      contentType: req.file.mimetype,
      upsert: true,
      cacheControl: '31536000',
    });
    if (error) throw new HttpError(502, `照片上傳失敗：${error.message}`);

    const { data } = db.storage.from(config.storageBucket).getPublicUrl(path);
    const [row] = unwrap(await db.from('candidates').update({ photo_url: data.publicUrl }).eq('id', current.id).select());
    await audit.log(req, 'candidate.photo', `${row.number} ${row.name}`);
    await publisher.publish();
    res.json(candidateDto(row));
  })
);

/** 宣布 / 撤銷當選：開始開票後即可由人員自行宣布（不限定是否已結束），同時只會有一位當選人 */
router.post(
  '/:id/elect',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const current = await findInElection(req.params.id, election);
    const elected = req.body && req.body.elected === true;

    if (elected) {
      if (election.status === 'preparing') throw new HttpError(409, '尚未開始開票，無法宣布當選');
      unwrap(await db.from('candidates').update({ is_elected: false }).eq('election_id', election.id));
    }
    const [row] = unwrap(await db.from('candidates').update({ is_elected: elected }).eq('id', current.id).select());
    await audit.log(req, elected ? 'candidate.elect' : 'candidate.unelect', `${row.number} ${row.name}`);
    await publisher.publish();
    res.json(candidateDto(row));
  })
);

module.exports = router;
