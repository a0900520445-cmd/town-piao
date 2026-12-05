'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');
const { db, unwrap } = require('../db');
const { HttpError } = require('../utils/httpError');

function signSession(admin) {
  return jwt.sign({ sub: admin.id, v: admin.token_version }, config.jwtSecret, {
    expiresIn: `${config.sessionHours}h`,
  });
}

function setSessionCookie(res, admin) {
  res.cookie(config.cookieName, signSession(admin), {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.isProd,
    maxAge: config.sessionHours * 3600 * 1000,
    path: '/',
  });
}

function clearSessionCookie(res) {
  res.clearCookie(config.cookieName, { path: '/' });
}

async function loadAdmin(req) {
  const token = req.cookies && req.cookies[config.cookieName];
  if (!token) return null;
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
  const rows = unwrap(await db.from('admins').select('*').eq('id', payload.sub).limit(1));
  const admin = rows[0];
  // 帳號停用、或改過密碼（token_version 變動）時，舊登入立即失效
  if (!admin || !admin.is_active || admin.token_version !== payload.v) return null;
  return admin;
}

/** 解析登入狀態，不強制登入 */
async function attachAdmin(req, res, next) {
  try {
    req.admin = await loadAdmin(req);
  } catch (err) {
    console.error('[auth]', err.message);
    req.admin = null;
  }
  next();
}

function requireAdminPage(req, res, next) {
  if (!req.admin) return res.redirect('/admin/login?next=' + encodeURIComponent(req.originalUrl));
  next();
}

function requireAdminApi(req, res, next) {
  if (!req.admin) return next(new HttpError(401, '登入已逾時，請重新登入'));
  next();
}

/** 限制角色：requireRole('super', 'manager') */
const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.admin.role) ? next() : next(new HttpError(403, '您的帳號沒有此操作的權限'));

/** 擋掉跨站請求：有帶 Origin 的寫入請求必須與本站相同 */
function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== req.get('host')) return next(new HttpError(403, '請求來源不符'));
    } catch {
      return next(new HttpError(403, '請求來源不符'));
    }
  }
  next();
}

function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

module.exports = {
  setSessionCookie,
  clearSessionCookie,
  attachAdmin,
  requireAdminPage,
  requireAdminApi,
  requireRole,
  sameOrigin,
  noStore,
};
