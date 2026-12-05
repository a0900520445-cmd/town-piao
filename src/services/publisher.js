'use strict';
/** 資料有異動時呼叫：重算結果 → 記錄走勢 → 即時推播給所有連線中的瀏覽器 */
const results = require('./results');
const snapshots = require('./snapshots');
const realtime = require('../realtime');

async function publish() {
  results.invalidate();
  const bundle = await results.getBundle(true);
  try {
    await snapshots.record(bundle);
  } catch (err) {
    console.error('[snapshot]', err.message);
  }
  realtime.broadcastResults(bundle ? bundle.results : null);
  return bundle;
}

module.exports = { publish };
