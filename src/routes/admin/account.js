'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const h = require('../../utils/asyncHandler');
const { db, unwrap } = require('../../db');
const { HttpError } = require('../../utils/httpError');
const { schemas, parse } = require('../../validators');
const { setSessionCookie } = require('../../middleware/auth');
const { getBundle } = require('../../services/results');
const realtime = require('../../realtime');
const audit = require('../../services/audit');

const router = express.Router();

router.get('/me', (req, res) => {
  const a = req.admin;
  res.json({ id: a.id, username: a.username, displayName: a.display_name, role: a.role });
});

/** 總覽頁資料：目前結果、線上人數 */
router.get(
  '/overview',
  h(async (req, res) => {
    const bundle = await getBundle(true);
    res.json({ results: bundle ? bundle.results : null, viewers: realtime.clientCount(), serverTime: new Date().toISOString() });
  })
);

router.post(
  '/account/password',
  h(async (req, res) => {
    const { currentPassword, newPassword } = parse(schemas.changePassword, req.body);
    if (!(await bcrypt.compare(currentPassword, req.admin.password_hash))) {
      throw new HttpError(422, '目前密碼不正確', 'VALIDATION', 'currentPassword');
    }
    const tokenVersion = req.admin.token_version + 1; // 讓其他裝置上的登入全部失效
    unwrap(
      await db
        .from('admins')
        .update({ password_hash: await bcrypt.hash(newPassword, 10), token_version: tokenVersion })
        .eq('id', req.admin.id)
    );
    await audit.log(req, 'account.password', req.admin.username);
    setSessionCookie(res, { ...req.admin, token_version: tokenVersion });
    res.json({ ok: true });
  })
);

module.exports = router;
