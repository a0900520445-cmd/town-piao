'use strict';
const { db } = require('../db');

/** 寫入操作紀錄。紀錄失敗不應影響主要操作，所以只印錯誤 */
async function log(req, action, target, detail) {
  try {
    const { error } = await db.from('audit_logs').insert({
      admin_id: req.admin ? req.admin.id : null,
      admin_name: req.admin ? req.admin.username : null,
      action,
      target: target || null,
      detail: detail || null,
      ip: req.ip,
    });
    if (error) console.error('[audit]', error.message);
  } catch (err) {
    console.error('[audit]', err.message);
  }
}

module.exports = { log };
