'use strict';
const router = require('express').Router();
const h = require('../../utils/asyncHandler');
const { db, unwrap } = require('../../db');
const { requireRole } = require('../../middleware/auth');
const { schemas, parse } = require('../../validators');
const { HttpError } = require('../../utils/httpError');
const { announcementDto } = require('../../utils/mappers');
const { requireCurrent } = require('../../services/elections');
const audit = require('../../services/audit');
const publisher = require('../../services/publisher');

const canWrite = requireRole('super', 'manager');
const toRow = (d) => ({ title: d.title, body: d.body, level: d.level, pinned: d.pinned, published: d.published });

async function find(id, election) {
  const rows = unwrap(await db.from('announcements').select('*').eq('id', id).eq('election_id', election.id).limit(1));
  if (!rows[0]) throw new HttpError(404, '找不到這則公告');
  return rows[0];
}

router.get(
  '/',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const rows = unwrap(
      await db
        .from('announcements')
        .select('*')
        .or(`election_id.is.null,election_id.eq.${election.id}`)
        .order('pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(200)
    );
    res.json(rows.map(announcementDto));
  })
);

router.post(
  '/',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const data = parse(schemas.announcement, req.body);
    const [row] = unwrap(await db.from('announcements').insert({ ...toRow(data), election_id: election.id }).select());
    await audit.log(req, 'announcement.create', row.title);
    await publisher.publish();
    res.status(201).json(announcementDto(row));
  })
);

router.put(
  '/:id',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const current = await find(req.params.id, election);
    const data = parse(schemas.announcement, req.body);
    const [row] = unwrap(await db.from('announcements').update(toRow(data)).eq('id', current.id).select());
    await audit.log(req, 'announcement.update', row.title);
    await publisher.publish();
    res.json(announcementDto(row));
  })
);

router.delete(
  '/:id',
  canWrite,
  h(async (req, res) => {
    const election = await requireCurrent();
    const current = await find(req.params.id, election);
    unwrap(await db.from('announcements').delete().eq('id', current.id));
    await audit.log(req, 'announcement.delete', current.title);
    await publisher.publish();
    res.json({ ok: true });
  })
);

module.exports = router;
