'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const config = require('../../config');
const h = require('../../utils/asyncHandler');
const { db, unwrap } = require('../../db');
const { HttpError } = require('../../utils/httpError');
const { schemas, parse } = require('../../validators');
const { setSessionCookie, clearSessionCookie, sameOrigin } = require('../../middleware/auth');
const audit = require('../../services/audit');

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync('timing-safe-placeholder', 10);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '嘗試登入的次數過多，請 15 分鐘後再試' },
});

router.get('/login', (req, res) => {
  if (req.admin) return res.redirect('/admin/dashboard');
  res.render('admin/login', { title: '管理員登入' });
});

router.post(
  '/login',
  sameOrigin,
  loginLimiter,
  h(async (req, res) => {
    const { username, password } = parse(schemas.login, req.body);
    const rows = unwrap(await db.from('admins').select('*').eq('username', username).limit(1));
    const admin = rows[0];
    const fail = () => new HttpError(401, '帳號或密碼錯誤');

    if (!admin || !admin.is_active) {
      await bcrypt.compare(password, DUMMY_HASH); // 讓「帳號不存在」與「密碼錯誤」的回應時間相近
      throw fail();
    }
    if (admin.locked_until && new Date(admin.locked_until) > new Date()) {
      throw new HttpError(423, `登入失敗次數過多，帳號已暫時鎖定，請 ${config.lockMinutes} 分鐘後再試`);
    }

    const ok = await bcrypt.compare(password, admin.password_hash);
    if (!ok) {
      const failures = admin.failed_attempts + 1;
      const patch = { failed_attempts: failures };
      if (failures >= config.maxLoginFailures) {
        patch.failed_attempts = 0;
        patch.locked_until = new Date(Date.now() + config.lockMinutes * 60000).toISOString();
      }
      unwrap(await db.from('admins').update(patch).eq('id', admin.id));
      await audit.log({ ...req, admin }, 'login.failed', username);
      throw fail();
    }

    unwrap(
      await db
        .from('admins')
        .update({ failed_attempts: 0, locked_until: null, last_login_at: new Date().toISOString() })
        .eq('id', admin.id)
    );
    setSessionCookie(res, admin);
    req.admin = admin;
    await audit.log(req, 'login', username);

    const next = typeof req.query.next === 'string' && /^\/admin\/[a-z]+$/.test(req.query.next) ? req.query.next : '/admin/dashboard';
    res.json({ ok: true, next });
  })
);

router.post('/logout', sameOrigin, (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

module.exports = router;
