'use strict';
/**
 * 自動開票
 * ------------------------------------------------------------
 * 管理員設定「各候選人最終票數」與「開票時間」，伺服器依計畫在時間內陸續加票：
 *   1. 先把最終票數分配到每個投開票所（各所加總剛好等於設定值，且不超過該所選舉人數）。
 *   2. 為每個投開票所安排開始與完成的時間，有的密集、有的稀疏，所以票數有時跳得快、有時慢。
 *   3. 每個投開票所開票期間，各候選人的票數以不同速度成長，所以名次會有起伏，
 *      但時間一到，所有人都剛好停在設定的最終票數。
 * 計畫完全由「已經過的時間比例」決定，伺服器重新啟動後也能接著跑。
 */
const { db, unwrap, fetchAll } = require('../db');
const { requireCurrent } = require('./elections');
const snapshots = require('./snapshots');
const publisher = require('./publisher');
const { HttpError } = require('../utils/httpError');
const { allocateInt } = require('../utils/allocate');

const MAX_TURNOUT = 0.92; // 總投票數不得超過所有投開票所選舉人數的 92%
const VOLATILITY = {
  low: { bias: 0.12, gamma: 0.07 },
  mid: { bias: 0.22, gamma: 0.16 },
  high: { bias: 0.34, gamma: 0.28 },
};

let current = null; // { row, plan }
const lastApplied = new Map(); // stationId -> 上次寫入的內容簽章
let busy = false;

const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round4 = (x) => Math.round(x * 10000) / 10000;

/** 可重現的亂數（mulberry32） */
function rng(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), t | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(rnd) {
  let u = 0;
  let v = 0;
  while (!u) u = rnd();
  while (!v) v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function shuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 把最終票數分配到每個投開票所，回傳 null 代表這次的分配超過某所選舉人數 */
function allocate(stations, candidates, targets, invalidTotal, vol, rnd) {
  const T = candidates.map((c) => targets[c.id] || 0);
  const validTotal = sum(T);

  const sw = stations.map((s) => s.electors * (0.9 + rnd() * 0.2));
  const swSum = sum(sw);
  const V = sw.map((w) => (validTotal * w) / swSum); // 每所預期的有效票

  // 各里對各候選人的偏好，讓不同里有不同的強弱
  const bias = new Map();
  const M = stations.map((s) =>
    candidates.map((c, j) => {
      const key = `${s.village}|${j}`;
      if (!bias.has(key)) bias.set(key, Math.exp(gauss(rnd) * vol.bias));
      return bias.get(key) * (0.92 + rnd() * 0.16) * (T[j] / validTotal);
    })
  );
  // 調整矩陣，使每所加總接近 V、每位候選人加總接近 T
  for (let it = 0; it < 40; it++) {
    M.forEach((row, i) => {
      const rs = sum(row);
      if (rs > 0) row.forEach((_, j) => (row[j] *= V[i] / rs));
    });
    candidates.forEach((_, j) => {
      const cs = sum(M.map((r) => r[j]));
      if (cs > 0) M.forEach((r) => (r[j] *= T[j] / cs));
    });
  }

  const votes = stations.map(() => ({}));
  candidates.forEach((c, j) => {
    allocateInt(T[j], M.map((r) => r[j])).forEach((n, i) => (votes[i][c.id] = n));
  });
  const validPer = votes.map((v) => sum(Object.values(v)));
  const inv = allocateInt(invalidTotal, validPer);

  for (let i = 0; i < stations.length; i++) {
    if (validPer[i] + inv[i] > stations[i].electors) return null;
  }
  return stations.map((s, i) => ({ votes: votes[i], invalid: inv[i] }));
}

/** 為每個投開票所安排開始與完成的時間（佔總時間的比例 0～1） */
function schedule(n, pace, rnd) {
  let pos;
  if (pace === 'steady') {
    pos = Array.from({ length: n }, (_, i) => (n > 1 ? i / (n - 1) : 0)).map((p) => clamp(p + (rnd() - 0.5) * (0.5 / n), 0, 1));
  } else if (pace === 'late') {
    pos = Array.from({ length: n }, (_, i) => Math.pow(n > 1 ? i / (n - 1) : 0, 0.6)).map((p) => clamp(p + (rnd() - 0.5) * (0.3 / n), 0, 1));
  } else {
    // 忽快忽慢：有時連續好幾所同時開出，有時隔很久才開一所
    const gaps = Array.from({ length: n }, () => (rnd() < 0.38 ? 0.04 + rnd() * 0.16 : 0.7 + rnd() * 2.4));
    let acc = 0;
    pos = gaps.map((g) => (acc += g));
    const first = pos[0];
    const span = pos[n - 1] - first || 1;
    pos = pos.map((p) => (p - first) / span);
  }
  pos.sort((a, b) => a - b);
  const order = shuffle([...Array(n).keys()], rnd);
  const slots = new Array(n);
  pos.forEach((p, k) => {
    const start = round4(p * 0.82);
    const len = (pace === 'steady' ? 0.1 : 0.06) + rnd() * 0.17;
    slots[order[k]] = { start, end: round4(Math.min(1, start + len)) };
  });
  // 至少要有一所剛好在最後一刻完成
  let last = 0;
  slots.forEach((s, i) => { if (s.end > slots[last].end) last = i; });
  slots[last].end = 1;
  return slots;
}

function buildPlan({ stations, candidates, targets, invalidTotal, volatility, pace, seed }) {
  const vol = VOLATILITY[volatility] || VOLATILITY.mid;
  for (let attempt = 0; attempt < 40; attempt++) {
    const rnd = rng(seed + attempt * 7919);
    const alloc = allocate(stations, candidates, targets, invalidTotal, vol, rnd);
    if (!alloc) continue;
    const slots = schedule(stations.length, pace, rnd);
    return {
      version: 1,
      seed,
      stations: stations.map((s, i) => ({
        id: s.id,
        start: slots[i].start,
        end: slots[i].end,
        invalid: alloc[i].invalid,
        votes: alloc[i].votes,
        // 每位候選人在這個投開票所的成長速度不同：<1 代表前段就衝得快，>1 代表後段才追上
        gammas: Object.fromEntries(candidates.map((c) => [c.id, round4(clamp(Math.exp(gauss(rnd) * vol.gamma), 0.6, 1.7))])),
      })),
    };
  }
  throw new HttpError(422, '最終票數太高，無法在各投開票所的選舉人數範圍內分配。請調降票數，或增加投開票所的選舉人數。');
}

/** 時間進度 f（0～1）時，每個投開票所應該呈現的狀態 */
function stateAt(plan, f) {
  return plan.stations.map((st) => {
    if (f >= st.end) return { id: st.id, status: 'done', invalid: st.invalid, votes: st.votes };
    if (f < st.start) return { id: st.id, status: 'pending', invalid: 0, votes: null };
    const x = (f - st.start) / (st.end - st.start);
    const votes = {};
    for (const [cid, final] of Object.entries(st.votes)) {
      votes[cid] = Math.min(final, Math.floor(final * Math.pow(x, st.gammas[cid] || 1)));
    }
    return { id: st.id, status: 'counting', invalid: Math.floor(st.invalid * x), votes };
  });
}

const signature = (s) => `${s.status}|${s.invalid}|${s.votes ? Object.keys(s.votes).sort().map((k) => s.votes[k]).join(',') : ''}`;

/** 把某個時間點的狀態寫進資料庫，只寫有變動的投開票所，回傳是否有變動 */
async function apply(row, plan, f) {
  const startMs = Date.parse(row.started_at);
  const durMs = row.duration_sec * 1000;
  const endById = new Map(plan.stations.map((s) => [s.id, s.end]));
  const changed = stateAt(plan, f).filter((s) => lastApplied.get(s.id) !== signature(s));
  if (!changed.length) return false;

  const voteRows = [];
  changed.forEach((s) => {
    if (!s.votes) return;
    Object.entries(s.votes).forEach(([cid, n]) => voteRows.push({ station_id: s.id, candidate_id: cid, election_id: row.election_id, votes: n }));
  });
  if (voteRows.length) {
    for (let i = 0; i < voteRows.length; i += 500) {
      unwrap(await db.from('station_votes').upsert(voteRows.slice(i, i + 500), { onConflict: 'station_id,candidate_id' }));
    }
  }
  await Promise.all(
    changed.map(async (s) =>
      unwrap(
        await db
          .from('stations')
          .update({
            status: s.status,
            invalid_votes: s.invalid,
            counted_at: s.status === 'done' ? new Date(startMs + endById.get(s.id) * durMs).toISOString() : null,
            updated_by: '自動開票',
          })
          .eq('id', s.id)
      )
    )
  );
  changed.forEach((s) => lastApplied.set(s.id, signature(s)));
  return true;
}

async function complete(row) {
  const now = new Date().toISOString();
  unwrap(await db.from('auto_plans').update({ status: 'finished', ended_at: now }).eq('id', row.id));
  if (row.finish_action === 'finish' || row.finish_action === 'declare') {
    unwrap(await db.from('elections').update({ status: 'finished', finished_at: now }).eq('id', row.election_id));
  }
  if (row.finish_action === 'declare' && row.winner_id) {
    unwrap(await db.from('candidates').update({ is_elected: false }).eq('election_id', row.election_id));
    unwrap(await db.from('candidates').update({ is_elected: true }).eq('id', row.winner_id));
  }
  current = null;
  lastApplied.clear();
  await publisher.publish();
}

/** 每 1～2 秒由 server.js 呼叫一次；now 可傳入以便測試 */
async function tick(now = Date.now()) {
  if (busy || !current) return;
  busy = true;
  try {
    const { row, plan } = current;
    const f = (now - Date.parse(row.started_at)) / (row.duration_sec * 1000);
    const changed = await apply(row, plan, Math.min(1, Math.max(0, f)));
    if (f >= 1) await complete(row);
    else if (changed) await publisher.publish();
  } catch (err) {
    console.error('[autocount]', err.message);
  } finally {
    busy = false;
  }
}

async function resetData(electionId) {
  unwrap(await db.from('station_votes').delete().eq('election_id', electionId));
  unwrap(await db.from('stations').update({ status: 'pending', invalid_votes: 0, counted_at: null, updated_by: null }).eq('election_id', electionId));
  unwrap(await db.from('candidates').update({ is_elected: false }).eq('election_id', electionId));
  unwrap(await db.from('elections').update({ finished_at: null }).eq('id', electionId));
  await snapshots.clear(electionId);
}

async function start(input) {
  const election = await requireCurrent();
  if (current) throw new HttpError(409, '已有自動開票正在進行中');
  if (election.status === 'finished') throw new HttpError(409, '選舉已結束，請先由超級管理員重新開啟，才能自動開票');

  const candidates = unwrap(await db.from('candidates').select('*').eq('election_id', election.id).order('number'));
  const stations = await fetchAll(() => db.from('stations').select('*').eq('election_id', election.id).order('code'));
  if (candidates.length < 2) throw new HttpError(409, '至少需要兩位候選人才能自動開票');
  if (!stations.length) throw new HttpError(409, '尚未建立投開票所');

  const ids = new Set(candidates.map((c) => c.id));
  for (const id of Object.keys(input.targets)) if (!ids.has(id)) throw new HttpError(422, '設定中包含不屬於本次選舉的候選人');
  const targets = Object.fromEntries(candidates.map((c) => [c.id, input.targets[c.id] || 0]));

  const ranked = [...candidates].sort((a, b) => targets[b.id] - targets[a.id]);
  const validTotal = sum(Object.values(targets));
  if (validTotal <= 0) throw new HttpError(422, '請至少為一位候選人設定最終票數');
  if (targets[ranked[0].id] === targets[ranked[1].id]) throw new HttpError(422, '最高票的兩位候選人票數相同，請調整成有明確的第一名');

  let winnerId = input.winnerId;
  if (winnerId && winnerId !== ranked[0].id) throw new HttpError(422, '預設當選人的最終票數必須是所有候選人中最高的');
  if (input.finishAction === 'declare' && !winnerId) winnerId = ranked[0].id;

  const electors = sum(stations.map((s) => s.electors));
  const cast = validTotal + input.invalid;
  const limit = Math.floor(electors * MAX_TURNOUT);
  if (cast > limit) {
    throw new HttpError(422, `總投票數 ${cast.toLocaleString('en-US')} 超過所有投開票所選舉人數（${electors.toLocaleString('en-US')}）的 92%，上限為 ${limit.toLocaleString('en-US')}，請調降最終票數`);
  }

  const plan = buildPlan({
    stations,
    candidates,
    targets,
    invalidTotal: input.invalid,
    volatility: input.volatility,
    pace: input.pace,
    seed: Math.floor(Math.random() * 2 ** 31),
  });

  await resetData(election.id);
  if (election.status === 'preparing') unwrap(await db.from('elections').update({ status: 'counting' }).eq('id', election.id));

  const [row] = unwrap(
    await db
      .from('auto_plans')
      .insert({
        election_id: election.id,
        duration_sec: input.durationSec,
        finish_action: input.finishAction,
        winner_id: winnerId || null,
        targets,
        invalid_total: input.invalid,
        plan,
      })
      .select()
  );
  current = { row, plan };
  lastApplied.clear();
  await tick();
  return row;
}

async function closeCurrent(status) {
  if (!current) throw new HttpError(409, '目前沒有進行中的自動開票');
  const { row } = current;
  unwrap(await db.from('auto_plans').update({ status, ended_at: new Date().toISOString() }).eq('id', row.id));
  current = null;
  lastApplied.clear();
  await publisher.publish();
  return row;
}

/** 停止自動開票：目前票數維持原狀，之後可改用手動輸入接手 */
const stop = () => closeCurrent('stopped');

/** 立即完成：直接跳到最終票數 */
async function finishNow() {
  if (!current) throw new HttpError(409, '目前沒有進行中的自動開票');
  while (busy) await new Promise((r) => setTimeout(r, 20));
  busy = true;
  try {
    const { row, plan } = current;
    await apply(row, plan, 1);
    await complete(row);
  } finally {
    busy = false;
  }
}

/** 其他功能（重設資料等）需要強制結束時使用，沒有進行中時不報錯 */
async function abort() {
  if (current) await closeCurrent('stopped');
}

/** 伺服器啟動時，接續上次尚未完成的計畫 */
async function init() {
  const rows = unwrap(await db.from('auto_plans').select('*').eq('status', 'running').limit(1));
  if (rows[0]) {
    current = { row: rows[0], plan: rows[0].plan };
    lastApplied.clear();
    console.log('[autocount] 接續進行中的自動開票');
  }
}

const isRunning = (electionId) => Boolean(current && (!electionId || current.row.election_id === electionId));

function summary(row) {
  if (!row) return null;
  const startMs = Date.parse(row.started_at);
  return {
    id: row.id,
    status: row.status,
    startedAt: row.started_at,
    endsAt: new Date(startMs + row.duration_sec * 1000).toISOString(),
    durationSec: row.duration_sec,
    finishAction: row.finish_action,
    winnerId: row.winner_id,
    targets: row.targets,
    invalidTotal: row.invalid_total,
    endedAt: row.ended_at,
  };
}

async function latest(electionId) {
  const rows = unwrap(await db.from('auto_plans').select('*').eq('election_id', electionId).order('created_at', { ascending: false }).limit(1));
  return summary(rows[0]);
}

module.exports = { start, stop, finishNow, abort, tick, init, isRunning, latest, buildPlan, stateAt };
