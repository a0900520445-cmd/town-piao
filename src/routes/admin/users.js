'use strict';
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const h = require('../../utils/asyncHandler');
const { db, unwrap } = require('../../db');
const { schemas, parse } = require('../../validators');
const { HttpError } = require('../../utils/httpError');
const { adminDto } = require('../../utils/mappers');
const audit = require('../../services/audit');

async function find(id) {
  const rows = unwrap(await db.from('admins').select('*').eq('id', id).limit(1));
  if (!rows[0]) throw new HttpError(404, '找不到這個帳號');
  return rows[0];
}

/** 至少要保留一位啟用中的超級管理員，避免把自己鎖在系統外 */
async function assertAnotherSuper(excludeId) {
  const rows = unwrap(await db.from('admins').select('id').eq('role', 'super').eq('is_active', true).neq('id', excludeId));
  if (!rows.length) throw new HttpError(409, '系統至少需要保留一位啟用中的超級管理員');
}

router.get(
  '/',
  h(async (req, res) => {
    const rows = unwrap(await db.from('admins').select('*').order('created_at'));
    res.json(rows.map(adminDto));
  })
);

router.post(
  '/',
  h(async (req, res) => {
    const data = parse(schemas.userCreate, req.body);
    const [row] = unwrap(
      await db
        .from('admins')
        .insert({
          username: data.username,
          display_name: data.displayName,
          role: data.role,
          password_hash: await bcrypt.hash(data.password, 10),
        })
        .select()
    );
    await audit.log(req, 'user.create', row.username, { role: row.role });
    res.status(201).json(adminDto(row));
  })
);

router.put(
  '/:id',
  h(async (req, res) => {
    const current = await find(req.params.id);
    const data = parse(schemas.userUpdate, req.body);
    const isSelf = current.id === req.admin.id;

    if (isSelf && (!data.isActive || data.role !== 'super')) {
      throw new HttpError(409, '無法停用自己的帳號或降低自己的權限，請由其他超級管理員操作');
    }
    if (current.role === 'super' && current.is_active && (data.role !== 'super' || !data.isActive)) {
      await assertAnotherSuper(current.id);
    }

    const patch = { display_name: data.displayName, role: data.role, is_active: data.isActive };
    const sessionChanged = data.password || data.role !== current.role || data.isActive !== current.is_active;
    if (data.password) {
      patch.password_hash = await bcrypt.hash(data.password, 10);
      patch.failed_attempts = 0;
      patch.locked_until = null;
    }
    if (sessionChanged) patch.token_version = current.token_version + 1; // 對方目前的登入立即失效

    const [row] = unwrap(await db.from('admins').update(patch).eq('id', current.id).select());
    await audit.log(req, 'user.update', row.username, { role: row.role, active: row.is_active, passwordReset: Boolean(data.password) });
    res.json(adminDto(row));
  })
);

router.delete(
  '/:id',
  h(async (req, res) => {
    const current = await find(req.params.id);
    if (current.id === req.admin.id) throw new HttpError(409, '無法刪除自己的帳號');
    if (current.role === 'super' && current.is_active) await assertAnotherSuper(current.id);
    unwrap(await db.from('admins').delete().eq('id', current.id));
    await audit.log(req, 'user.delete', current.username);
    res.json({ ok: true });
  })
);

module.exports = router;
