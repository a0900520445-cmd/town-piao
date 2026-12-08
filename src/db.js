'use strict';
const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');
const config = require('./config');

// 本系統不使用 Supabase Realtime，但新版 supabase-js 在建立連線物件時，
// 會要求 Node 22 以上的內建 WebSocket。明確指定 ws，Node 18／20 也能正常啟動。
const db = createClient(config.supabaseUrl, config.supabaseKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: { transport: WebSocket },
});

class DbError extends Error {
  constructor(error) {
    super(error.message);
    this.code = error.code;
    this.details = error.details;
    this.status = 500;
  }
}

/** 解開 Supabase 回傳的 { data, error }，有錯就丟出例外 */
function unwrap(result) {
  if (result.error) throw new DbError(result.error);
  return result.data;
}

/**
 * Supabase（PostgREST）單次查詢最多只回傳 1000 筆，不管 .limit() 設多大，
 * 所以資料可能超過 1000 筆的查詢（投開票所、各所票數、走勢快照…）一律要用這個函式分頁讀完。
 * 第一頁讀完若剛好滿頁，後面的頁以 4 頁為一批平行讀取，1980 所只需要 2～3 個來回。
 * buildQuery 必須每次回傳「新的」查詢物件，且要有穩定的 order。
 */
async function fetchAll(buildQuery, pageSize = 1000, concurrency = 4) {
  const page = async (n) => {
    const { data, error } = await buildQuery().range(n * pageSize, n * pageSize + pageSize - 1);
    if (error) throw new DbError(error);
    return data;
  };
  const rows = [];
  const first = await page(0);
  rows.push(...first);
  if (first.length < pageSize) return rows;
  for (let start = 1; ; start += concurrency) {
    const parts = await Promise.all(Array.from({ length: concurrency }, (_, k) => page(start + k)));
    let finished = false;
    for (const part of parts) {
      rows.push(...part);
      if (part.length < pageSize) { finished = true; break; }
    }
    if (finished) return rows;
  }
}

module.exports = { db, unwrap, fetchAll, DbError };
