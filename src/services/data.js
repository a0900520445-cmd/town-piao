'use strict';
/**
 * 會超過 1000 筆的資料一律從這裡讀取（Supabase 單次查詢最多回傳 1000 筆）。
 * 絕對不要對 stations / station_votes 直接用 .select().limit(N) 取全部資料。
 */
const { db, fetchAll } = require('../db');

const allStations = (electionId) =>
  fetchAll(() => db.from('stations').select('*').eq('election_id', electionId).order('code').order('id'));

/** 只需要人數時，不必把整列資料都載回來 */
async function stationTotals(electionId) {
  const rows = await fetchAll(() => db.from('stations').select('id,electors').eq('election_id', electionId).order('id'));
  return { count: rows.length, electors: rows.reduce((a, s) => a + s.electors, 0) };
}

const allVotes = (electionId) =>
  fetchAll(() =>
    db
      .from('station_votes')
      .select('station_id,candidate_id,votes')
      .eq('election_id', electionId)
      .order('station_id')
      .order('candidate_id')
  );

module.exports = { allStations, stationTotals, allVotes };
