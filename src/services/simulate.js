'use strict';
/**
 * 模擬開票（示範與壓力測試用）
 * 每個候選人有固定的基本實力，再依「里」加上地方偏好，所以各里結果會有高低起伏，
 * 看起來像真實開票，而且同一個選舉每次模擬的趨勢一致。
 */
const { db, unwrap } = require('../db');
const { requireCurrent } = require('./elections');
const { allStations } = require('./data');
const { HttpError } = require('../utils/httpError');

/** 可重現的亂數（mulberry32） */
function seeded(text) {
  let h = 2166136261;
  for (const ch of text) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weightsFor(election, candidates, village) {
  return candidates.map((c) => {
    const strength = 0.55 + seeded(`${election.id}:${c.number}`)() * 0.9;
    const bias = 0.72 + seeded(`${village}:${c.number}`)() * 0.6;
    return strength * bias;
  });
}

function allocate(valid, weights, rnd) {
  const noisy = weights.map((w) => w * (0.92 + rnd() * 0.16));
  const total = noisy.reduce((a, b) => a + b, 0);
  const votes = noisy.map((w) => Math.floor((valid * w) / total));
  const rest = valid - votes.reduce((a, b) => a + b, 0);
  votes[noisy.indexOf(Math.max(...noisy))] += rest;
  return votes;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 隨機挑 count 個尚未完成的投開票所，產生擬真結果並標示為已完成 */
async function step(count = 1, adminName = 'simulator') {
  const election = await requireCurrent();
  if (election.status === 'finished') throw new HttpError(409, '選舉已結束，無法再模擬開票');

  if (election.status === 'preparing') {
    unwrap(await db.from('elections').update({ status: 'counting' }).eq('id', election.id));
  }

  const candidates = unwrap(await db.from('candidates').select('*').eq('election_id', election.id).order('number'));
  if (candidates.length < 2) throw new HttpError(409, '至少需要兩位候選人才能模擬開票');

  const pending = (await allStations(election.id)).filter((s) => s.status !== 'done');
  const picked = shuffle(pending).slice(0, count);

  for (const s of picked) {
    const rnd = Math.random;
    const cast = Math.round(s.electors * (0.58 + rnd() * 0.2));
    const invalid = Math.round(cast * (0.012 + rnd() * 0.015));
    const votes = allocate(cast - invalid, weightsFor(election, candidates, s.village), rnd);

    unwrap(
      await db.from('station_votes').upsert(
        candidates.map((c, i) => ({ station_id: s.id, candidate_id: c.id, election_id: election.id, votes: votes[i] })),
        { onConflict: 'station_id,candidate_id' }
      )
    );
    unwrap(
      await db
        .from('stations')
        .update({ status: 'done', invalid_votes: invalid, counted_at: new Date().toISOString(), updated_by: adminName })
        .eq('id', s.id)
    );
  }
  return { counted: picked.length, remaining: pending.length - picked.length };
}

module.exports = { step };
