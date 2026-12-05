'use strict';
const { getCurrentElection } = require('./results');
const { HttpError } = require('../utils/httpError');

/** 後台所有操作都針對「目前選舉」，沒有時給清楚的提示 */
async function requireCurrent() {
  const election = await getCurrentElection();
  if (!election) throw new HttpError(409, '尚未設定目前選舉，請先到「選舉設定」建立或啟用一個選舉');
  return election;
}

module.exports = { requireCurrent };
