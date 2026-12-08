'use strict';
/** 公開 API：任何人都可以讀取，只提供已公布的開票資料 */
const express = require('express');
const h = require('../utils/asyncHandler');
const { db, unwrap } = require('../db');
const { getBundle } = require('../services/results');
const snapshots = require('../services/snapshots');
const { HttpError } = require('../utils/httpError');
const { candidateDto } = require('../utils/mappers');

const router = express.Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.use((req, res, next) => {
  res.set('Cache-Control', 'public, max-age=2');
  next();
});

router.get(
  '/results',
  h(async (req, res) => {
    const bundle = await getBundle();
    res.json(bundle ? bundle.results : null);
  })
);

/** 各里彙整（不含各投開票所，資料量小）；點開某個里時再用 /villages/:name 取得該里的投開票所 */
router.get(
  '/villages',
  h(async (req, res) => {
    const bundle = await getBundle();
    if (!bundle) return res.json({ version: null, villages: [] });
    res.json({ version: bundle.results.version, villages: bundle.villageSummary });
  })
);

router.get(
  '/villages/:name',
  h(async (req, res) => {
    const bundle = await getBundle();
    const stations = bundle && bundle.villageStations.get(req.params.name);
    if (!stations) throw new HttpError(404, '找不到這個里');
    res.json({ version: bundle.results.version, name: req.params.name, stations });
  })
);

/** 搜尋投開票所（代碼或名稱），最多 30 筆 */
router.get(
  '/stations',
  h(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 40);
    const bundle = await getBundle();
    if (!bundle || !q) return res.json([]);
    const hits = [];
    for (const [village, list] of bundle.villageStations) {
      for (const s of list) {
        if (hits.length >= 30) break;
        if ((s.code + s.name).toLowerCase().includes(q)) hits.push({ code: s.code, name: s.name, village, status: s.status });
      }
    }
    res.json(hits);
  })
);

router.get(
  '/trend',
  h(async (req, res) => {
    const bundle = await getBundle();
    res.json(bundle ? await snapshots.list(bundle.results.election.id) : []);
  })
);

router.get(
  '/candidates/:id',
  h(async (req, res) => {
    const bundle = await getBundle();
    if (!bundle || !UUID.test(req.params.id)) throw new HttpError(404, '找不到這位候選人');
    const rows = unwrap(
      await db.from('candidates').select('*').eq('id', req.params.id).eq('election_id', bundle.results.election.id).limit(1)
    );
    if (!rows[0]) throw new HttpError(404, '找不到這位候選人');
    const { isElected, ...profile } = candidateDto(rows[0]);
    res.json({ ...profile, isElected });
  })
);

module.exports = router;
