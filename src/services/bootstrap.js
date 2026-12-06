'use strict';
const bcrypt = require('bcryptjs');
const config = require('../config');
const { db, unwrap } = require('../db');

async function run() {
  const admins = unwrap(await db.from('admins').select('id').limit(1));
  if (!admins.length) {
    const { username, password } = config.bootstrapAdmin;
    if (!password || password.length < 8) {
      console.warn('[bootstrap] 目前沒有任何管理員，且 ADMIN_PASSWORD 未設定（至少 8 碼）。請設定後重新啟動。');
    } else {
      unwrap(
        await db.from('admins').insert({
          username,
          display_name: '系統管理員',
          role: 'super',
          password_hash: await bcrypt.hash(password, 10),
        })
      );
      console.log(`[bootstrap] 已建立初始管理員：${username}`);
    }
  }
  // 候選人照片用的公開 bucket（單檔上限 10 MB）；已存在時改為更新設定
  const options = { public: true, fileSizeLimit: 10 * 1024 * 1024, allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'] };
  const created = await db.storage.createBucket(config.storageBucket, options).catch((e) => ({ error: e }));
  if (created && created.error) await db.storage.updateBucket(config.storageBucket, options).catch(() => {});
}

module.exports = { run };
