'use strict';
const router = require('express').Router();
const h = require('../../utils/asyncHandler');
const { db, unwrap } = require('../../db');
const { auditDto } = require('../../utils/mappers');

/** 操作紀錄，新的在前。before 為上一頁最後一筆的 id，用來載入更多 */
router.get(
  '/',
  h(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    let query = db.from('audit_logs').select('*').order('id', { ascending: false }).limit(limit + 1);
    const before = Number(req.query.before);
    if (Number.isInteger(before) && before > 0) query = query.lt('id', before);
    const action = typeof req.query.action === 'string' ? req.query.action.trim() : '';
    if (/^[a-z_.]{1,40}$/.test(action)) query = query.like('action', `${action}%`);

    const rows = unwrap(await query);
    res.json({ items: rows.slice(0, limit).map(auditDto), hasMore: rows.length > limit });
  })
);

module.exports = router;
