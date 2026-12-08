'use strict';
const express = require('express');
const { attachAdmin, requireAdminApi, requireRole, sameOrigin, noStore } = require('../../middleware/auth');
const authRoutes = require('./auth');
const pageRoutes = require('./pages');

const api = express.Router();
api.use(sameOrigin, requireAdminApi);
api.use('/', require('./account'));
api.use('/elections', requireRole('super', 'manager'), require('./elections'));
api.use('/candidates', require('./candidates'));
api.use('/stations', require('./stations'));
api.use('/count', require('./count'));
api.use('/auto', require('./auto'));
api.use('/announcements', require('./announcements'));
api.use('/users', requireRole('super'), require('./users'));
api.use('/audit', requireRole('super', 'manager'), require('./audit'));
api.use('/tools', require('./tools'));

const router = express.Router();
router.use(attachAdmin, noStore);
router.use(authRoutes);
router.use('/api', api);
router.use(pageRoutes);

module.exports = router;
