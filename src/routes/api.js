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

router.get(
  '/villages',
  h(async (req, res) => {
    const bundle = await getBundle();
    if (!bundle) return res.json({ version: null, villages: [] });
    res.json({ version: bundle.results.version, villages: bundle.villages });
  })
);

router.get(
  '/trend',
  h(async (req, res) => {
    const bundle = await getBundle();
    if (!bundle) return res.json([]);
    res.json(await snapshots.list(bundle.results.election.id));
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
