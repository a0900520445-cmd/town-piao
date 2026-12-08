'use strict';
/** 資料有異動時呼叫：重算結果 → 記錄走勢 → 即時推播給所有連線中的瀏覽器 */
const results = require('./results');
const snapshots = require('./snapshots');
const realtime = require('../realtime');

/**
 * light：自動開票每秒呼叫，沿用快取的選舉與公告資料，只重算票數（完全不碰資料庫）
 * throttle：限制走勢快照的寫入頻率
 */
async function publish({ light = false, throttle = false } = {}) {
  results.invalidate();
  const bundle = await results.getBundle(true, { light });
  try {
    await snapshots.record(bundle, { minIntervalMs: throttle ? 4000 : 0 });
  } catch (err) {
    console.error('[snapshot]', err.message);
  }
  realtime.broadcastResults(bundle ? bundle.results : null);
  return bundle;
}

module.exports = { publish };
