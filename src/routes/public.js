'use strict';
const express = require('express');
const h = require('../utils/asyncHandler');
const { db, unwrap } = require('../db');
const { getBundle } = require('../services/results');
const { HttpError } = require('../utils/httpError');
const { announcementDto } = require('../utils/mappers');

const router = express.Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 每個前台頁面都需要選舉名稱、狀態等資料，統一在這裡準備
router.use(
  h(async (req, res, next) => {
    const bundle = await getBundle();
    const e = bundle ? bundle.results.election : null;
    res.locals.bundle = bundle;
    res.locals.site = {
      commission: e ? e.commissionName : '選舉委員會',
      electionName: e ? e.name : '選舉開票系統',
      area: e ? e.area : '',
      status: e ? e.status : '',
      isDemo: Boolean(e && e.isDemo),
    };
    next();
  })
);

const needElection = (req, res, next) => (res.locals.bundle ? next() : res.status(503).render('empty', { title: '尚未開放', page: 'empty' }));

router.get('/', needElection, (req, res) => {
  res.render('index', { title: '即時開票', page: 'index', results: res.locals.bundle.results });
});

router.get('/villages', needElection, (req, res) => {
  res.render('villages', { title: '各里開票明細', page: 'villages', results: res.locals.bundle.results });
});

router.get(
  '/candidates/:id',
  needElection,
  h(async (req, res) => {
    const results = res.locals.bundle.results;
    if (!UUID.test(req.params.id)) throw new HttpError(404, '找不到這位候選人');
    const rows = unwrap(
      await db.from('candidates').select('*').eq('id', req.params.id).eq('election_id', results.election.id).limit(1)
    );
    if (!rows[0]) throw new HttpError(404, '找不到這位候選人');
    res.render('candidate', { title: rows[0].name, page: 'candidate', results, candidate: rows[0] });
  })
);

router.get(
  '/news',
  needElection,
  h(async (req, res) => {
    const results = res.locals.bundle.results;
    const rows = unwrap(
      await db
        .from('announcements')
        .select('*')
        .eq('published', true)
        .or(`election_id.is.null,election_id.eq.${results.election.id}`)
        .order('pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(100)
    );
    res.render('news', { title: '最新公告', page: 'news', results, items: rows.map(announcementDto) });
  })
);

router.get('/about', needElection, (req, res) => {
  res.render('about', { title: '資料說明', page: 'about', results: res.locals.bundle.results });
});

module.exports = router;
