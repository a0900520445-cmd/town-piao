'use strict';
/** 開票走勢：每次票數變動記錄一筆，供前台畫趨勢圖 */
const { db, unwrap, fetchAll } = require('../db');

async function record(bundle) {
  if (!bundle) return;
  const { results, tallyKey } = bundle;
  const electionId = results.election.id;

  const last = unwrap(
    await db.from('snapshots').select('version').eq('election_id', electionId).order('id', { ascending: false }).limit(1)
  );
  if (last[0] && last[0].version === tallyKey) return;
  if (!last.length && results.progress.done === 0) return; // 尚未開出任何一所就不用記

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
}

async function list(electionId) {
  const rows = await fetchAll(() =>
    db
      .from('snapshots')
      .select('id,taken_at,stations_done,stations_total,valid_votes,votes')
      .eq('election_id', electionId)
      .order('id')
  );
  // 自動開票會產生大量快照，超過 400 筆時均勻取樣（保留最後一筆），圖表不需要更多點
  const step = Math.ceil(rows.length / 400);
  const picked = step > 1 ? rows.filter((_, i) => i % step === 0 || i === rows.length - 1) : rows;
  return picked.map((r) => ({
    t: r.taken_at,
    done: r.stations_done,
    total: r.stations_total,
    valid: r.valid_votes,
    votes: r.votes,
  }));
}

async function clear(electionId) {
  unwrap(await db.from('snapshots').delete().eq('election_id', electionId));
}

module.exports = { record, list, clear };
