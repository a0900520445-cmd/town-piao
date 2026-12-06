'use strict';
const config = require('../config');
const { HttpError } = require('../utils/httpError');

function notFound(req, res, next) {
  next(new HttpError(404, '找不到您要的頁面'));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // 上傳被拒絕時，請求內容可能還在傳輸中：先把剩餘內容丟掉，連線才不會被硬切斷，使用者才看得到錯誤訊息
  if (!req.complete) req.resume();

  let status = err.status || 500;
  let message = err.message || '發生未知錯誤';

  if (err.code === '23505') {
    status = 409;
    message = '資料重複：號次或代碼已經存在';
  } else if (err.code === '23503') {
    status = 409;
    message = '此資料仍被其他項目使用，無法完成操作';
  } else if (err.type === 'entity.parse.failed') {
    status = 400;
    message = '請求格式錯誤';
  } else if (err.code === 'LIMIT_FILE_SIZE') {
    status = 413;
    message = '照片大小不可超過 10 MB';
  }

  if (status >= 500) {
    console.error('[error]', req.method, req.originalUrl, err);
    if (config.isProd) message = '系統發生錯誤，請稍後再試';
  }

  const wantsJson =
    req.originalUrl.startsWith('/api') ||
    req.originalUrl.startsWith('/admin/api') ||
    (req.get('accept') || '').includes('application/json');

  if (wantsJson) return res.status(status).json({ error: message, code: err.code, field: err.field });

  res.status(status).render('error', {
    title: status === 404 ? '找不到頁面' : '發生錯誤',
    page: 'error',
    status,
    message,
  });
}

module.exports = { notFound, errorHandler };
