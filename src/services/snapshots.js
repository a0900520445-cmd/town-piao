'use strict';
/** 開票走勢：票數變動時記錄一筆，供前台畫趨勢圖 */
const { db, unwrap, fetchAll } = require('../db');

const lastRecorded = new Map(); // electionId -> { key, at }
const listCache = new Map(); // electionId -> { at, data }，大量觀眾同時看圖表時只讀一次資料庫

/**
 * minIntervalMs：自動開票每秒都在變動，限制最短間隔，避免一場開票寫入上千筆快照
 */
async function record(bundle, { minIntervalMs = 0 } = {}) {
  if (!bundle) return;
  const { results, tallyKey } = bundle;
  const electionId = results.election.id;

  let last = lastRecorded.get(electionId);
  if (!last) {
    const rows = unwrap(await db.from('snapshots').select('version').eq('election_id', electionId).order('id', { ascending: false }).limit(1));
    last = { key: rows[0] ? rows[0].version : null, at: 0, had: rows.length > 0 };
    lastRecorded.set(electionId, last);
  }
  if (last.key === tallyKey) return;
  if (minIntervalMs && Date.now() - last.at < minIntervalMs) return;
  if (!last.had && results.turnout.valid === 0) return; // 還沒有任何票數就不用記

  const votes = {};
  results.candidates.forEach((c) => (votes[c.id] = c.votes));

  unwrap(
    await db.from('snapshots').insert({
      election_id: electionId,
      version: tallyKey,
      stations_done: results.progress.done,
      stations_total: results.progress.total,
      valid_votes: results.turnout.valid,
      votes,
    })
  );
  lastRecorded.set(electionId, { key: tallyKey, at: Date.now(), had: true });
  listCache.delete(electionId);
}

async function list(electionId) {
  const hit = listCache.get(electionId);
  if (hit && Date.now() - hit.at < 3000) return hit.data;
  const rows = await fetchAll(() =>
    db
      .from('snapshots')
      .select('id,taken_at,stations_done,stations_total,valid_votes,votes')
      .eq('election_id', electionId)
      .order('id')
  );
  // 超過 400 筆時均勻取樣（保留最後一筆），圖表不需要更多點
  const step = Math.ceil(rows.length / 400);
  const picked = step > 1 ? rows.filter((_, i) => i % step === 0 || i === rows.length - 1) : rows;
  const data = picked.map((r) => ({
    t: r.taken_at,
    done: r.stations_done,
    total: r.stations_total,
    valid: r.valid_votes,
    votes: r.votes,
  }));
  listCache.set(electionId, { at: Date.now(), data });
  return data;
}

async function clear(electionId) {
  unwrap(await db.from('snapshots').delete().eq('election_id', electionId));
  lastRecorded.delete(electionId);
  listCache.delete(electionId);
}

module.exports = { record, list, clear };
