'use strict';
const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');
const config = require('./config');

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
 * Supabase 單次查詢預設最多回傳 1000 筆，這裡自動分頁取完。
 * buildQuery 必須每次回傳「新的」查詢物件，且要有穩定的 order。
 */
async function fetchAll(buildQuery, pageSize = 1000) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw new DbError(error);
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows;
}

module.exports = { db, unwrap, fetchAll, DbError };
