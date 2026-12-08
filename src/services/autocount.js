'use strict';
/**
 * 自動開票
 * ------------------------------------------------------------
 * 管理員設定「各候選人最終票數」與「開票時間」，伺服器依計畫在時間內陸續加票：
 *   1. 先把最終票數分配到每個投開票所（各所加總剛好等於設定值，且不超過該所選舉人數）。
 *   2. 為每個投開票所安排開始與完成的時間，有的密集、有的稀疏，所以票數有時跳得快、有時慢。
 *   3. 每個投開票所開票期間，各候選人的票數以不同速度成長，所以名次會有起伏，
 *      但時間一到，所有人都剛好停在設定的最終票數。
 *
 * 效能設計（上千個投開票所也不會卡）：
 *   - 進行中的票數完全由「已經過的時間比例」算出，直接放在伺服器記憶體，
 *     前台的結果、推播、各里彙整都從記憶體計算，不必每秒讀寫資料庫。
 *   - 資料庫約每 6 秒批次寫入一次（上千筆合成一次請求），結束或停止時一定會寫完。
 *   - 計畫存在資料庫，伺服器重新啟動後會接續。
 */
const { db, unwrap } = require('../db');
const { requireCurrent } = require('./elections');
const { allStations } = require('./data');
const results = require('./results');
const snapshots = require('./snapshots');
const publisher = require('./publisher');
const { HttpError } = require('../utils/httpError');
const { allocateInt } = require('../utils/allocate');

const MAX_TURNOUT = 0.92; // 總投票數不得超過所有投開票所選舉人數的 92%
const PERSIST_EVERY_MS = 6000;
const VOLATILITY = {
  low: { bias: 0.12, gamma: 0.07 },
  mid: { bias: 0.22, gamma: 0.16 },
  high: { bias: 0.34, gamma: 0.28 },
};
const PENDING_SIG = 'pending|0|';

let current = null; // { row, plan, base, startMs, durMs, states, sigs, persisted, lastPersist }
let busy = false;
let persistChain = Promise.resolve();

const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round4 = (x) => Math.round(x * 10000) / 10000;
const round3 = (x) => Math.round(x * 1000) / 1000;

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

  const votes = stations.map(() => []);
  candidates.forEach((_, j) => {
    allocateInt(T[j], M.map((r) => r[j])).forEach((n, i) => (votes[i][j] = n));
  });
  const validPer = votes.map((v) => sum(v));
  const inv = allocateInt(invalidTotal, validPer);

  for (let i = 0; i < stations.length; i++) {
    if (validPer[i] + inv[i] > stations[i].electors) return null;
  }
  return stations.map((s, i) => ({ v: votes[i], invalid: inv[i] }));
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

/**
 * 計畫格式（version 2，用陣列節省空間，2000 所約 300 KB）：
 *   cands：候選人 id 的順序；stations[i] = { id, start, end, invalid, v:[各候選人最終票數], g:[各候選人成長速度] }
 */
function buildPlan({ stations, candidates, targets, invalidTotal, volatility, pace, seed }) {
  const vol = VOLATILITY[volatility] || VOLATILITY.mid;
  for (let attempt = 0; attempt < 40; attempt++) {
    const rnd = rng(seed + attempt * 7919);
    const alloc = allocate(stations, candidates, targets, invalidTotal, vol, rnd);
    if (!alloc) continue;
    const slots = schedule(stations.length, pace, rnd);
    return {
      version: 2,
      seed,
      cands: candidates.map((c) => c.id),
      stations: stations.map((s, i) => ({
        id: s.id,
        start: slots[i].start,
        end: slots[i].end,
        invalid: alloc[i].invalid,
        v: alloc[i].v,
        // <1 代表前段就衝得快，>1 代表後段才追上
        g: candidates.map(() => round3(clamp(Math.exp(gauss(rnd) * vol.gamma), 0.6, 1.7))),
      })),
    };
  }
  throw new HttpError(422, '最終票數太高，無法在各投開票所的選舉人數範圍內分配。請調降票數，或增加投開票所的選舉人數。');
}

/** 時間進度 f（0～1）時，每個投開票所應該呈現的狀態 */
function stateAt(plan, f) {
  return plan.stations.map((st) => {
    if (f >= st.end) return { status: 'done', invalid: st.invalid, v: st.v };
    if (f < st.start) return { status: 'pending', invalid: 0, v: null };
    const x = (f - st.start) / (st.end - st.start);
    return {
      status: 'counting',
      invalid: Math.floor(st.invalid * x),
      v: st.v.map((fin, j) => Math.min(fin, Math.floor(fin * Math.pow(x, st.g[j])))),
    };
  });
}

const signature = (s) => `${s.status}|${s.invalid}|${s.v ? s.v.join(',') : ''}`;

function makeCurrent(row, base, persistedSig) {
  const plan = row.plan;
  return {
    row,
    plan,
    base,
    startMs: Date.parse(row.started_at),
    durMs: row.duration_sec * 1000,
    states: plan.stations.map(() => ({ status: 'pending', invalid: 0, v: null })),
    sigs: plan.stations.map(() => PENDING_SIG),
    persisted: plan.stations.map(() => persistedSig),
    lastPersist: 0,
  };
}

/** 把時間進度 f 的狀態放進記憶體，回傳是否有任何投開票所的票數改變 */
function applyTime(cur, f) {
  const states = stateAt(cur.plan, f);
  let changed = false;
  const sigs = states.map((s, i) => {
    const sg = signature(s);
    if (sg !== cur.sigs[i]) changed = true;
    return sg;
  });
  cur.states = states;
  cur.sigs = sigs;
  return changed;
}

const countedAt = (cur, i) => new Date(cur.startMs + cur.plan.stations[i].end * cur.durMs).toISOString();

/* ── 前台結果：直接由記憶體提供 ─────────────── */
results.setOverlay((election) => {
  if (!current || current.row.election_id !== election.id) return null;
  const { base, plan, states } = current;
  const stations = base.stations.map((s, i) => ({
    ...s,
    status: states[i].status,
    invalid_votes: states[i].invalid,
    counted_at: states[i].status === 'done' ? countedAt(current, i) : null,
  }));
  const votes = [];
  states.forEach((st, i) => {
    if (st.v) st.v.forEach((n, j) => votes.push({ station_id: base.stations[i].id, candidate_id: plan.cands[j], votes: n }));
  });
  return { stations, votes };
});

/* ── 批次寫入資料庫 ─────────────────────────── */
async function pool(tasks, limit) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, async () => {
      while (next < tasks.length) await tasks[next++]();
    })
  );
}
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

async function doPersist(cur) {
  if (!cur) return;
  const idx = [];
  cur.sigs.forEach((sg, i) => {
    if (cur.persisted[i] === sg) return;
    if (sg === PENDING_SIG && cur.persisted[i] === null) cur.persisted[i] = sg; // 重新啟動後，仍未開始的不必寫
    else idx.push(i);
  });
  if (!idx.length) return;

  const sigNow = idx.map((i) => cur.sigs[i]);
  const voteRows = [];
  const stationRows = idx.map((i) => {
    const st = cur.states[i];
    const b = cur.base.stations[i];
    if (st.v) st.v.forEach((n, j) => voteRows.push({ station_id: b.id, candidate_id: cur.plan.cands[j], election_id: cur.row.election_id, votes: n }));
    return { ...b, status: st.status, invalid_votes: st.invalid, counted_at: st.status === 'done' ? countedAt(cur, i) : null, updated_by: '自動開票' };
  });

  // 先寫票數、再寫狀態，確保「已完成」的投開票所一定有票數
  await pool(chunk(voteRows, 1000).map((rows) => async () => unwrap(await db.from('station_votes').upsert(rows, { onConflict: 'station_id,candidate_id' }))), 3);
  await pool(chunk(stationRows, 500).map((rows) => async () => unwrap(await db.from('stations').upsert(rows, { onConflict: 'id' }))), 3);
  idx.forEach((i, k) => { cur.persisted[i] = sigNow[k]; });
}

function persist() {
  const cur = current;
  persistChain = persistChain.then(() => doPersist(cur)).catch((err) => console.error('[autocount] 寫入資料庫失敗', err.message));
  return persistChain;
}

/* ── 完成、停止 ─────────────────────────────── */
async function complete(row) {
  await persist();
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
  await publisher.publish();
}

/** 每秒由 server.js 呼叫一次；now 可傳入以便測試 */
async function tick(now = Date.now()) {
  if (busy || !current) return;
  busy = true;
  try {
    const cur = current;
    const f = (now - cur.startMs) / cur.durMs;
    const changed = applyTime(cur, clamp(f, 0, 1));
    if (f >= 1) {
      await complete(cur.row);
    } else {
      if (changed) await publisher.publish({ light: true, throttle: true });
      if (Date.now() - cur.lastPersist > PERSIST_EVERY_MS) {
        cur.lastPersist = Date.now();
        persist(); // 背景寫入，不阻塞下一次推進
      }
    }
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
  const stations = await allStations(election.id);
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
  current = makeCurrent(row, { stations }, PENDING_SIG); // 資料庫剛重設，全部都是「未開票」
  await tick();
  return row;
}

async function closeCurrent(status) {
  if (!current) throw new HttpError(409, '目前沒有進行中的自動開票');
  const { row } = current;
  while (busy) await new Promise((r) => setTimeout(r, 20));
  await persist(); // 把記憶體裡的票數完整寫進資料庫，之後才能改手動接手
  unwrap(await db.from('auto_plans').update({ status, ended_at: new Date().toISOString() }).eq('id', row.id));
  current = null;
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
    applyTime(current, 1);
    await complete(current.row);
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
  const row = rows[0];
  if (!row) return;
  if (!row.plan || row.plan.version !== 2) {
    unwrap(await db.from('auto_plans').update({ status: 'stopped', ended_at: new Date().toISOString() }).eq('id', row.id));
    console.log('[autocount] 舊格式的自動開票計畫已停止');
    return;
  }
  const stations = await allStations(row.election_id);
  const byId = new Map(stations.map((s) => [s.id, s]));
  const ordered = row.plan.stations.map((p) => byId.get(p.id)).filter(Boolean);
  if (ordered.length !== row.plan.stations.length) {
    unwrap(await db.from('auto_plans').update({ status: 'stopped', ended_at: new Date().toISOString() }).eq('id', row.id));
    console.log('[autocount] 投開票所已變動，自動開票計畫已停止');
    return;
  }
  current = makeCurrent(row, { stations: ordered }, null);
  console.log('[autocount] 接續進行中的自動開票');
}

const isRunning = (electionId) => Boolean(current && (!electionId || current.row.election_id === electionId));

/** 進行中時，各投開票所的即時狀態（管理頁面用，免讀資料庫） */
function live(electionId) {
  if (!current || current.row.election_id !== electionId) return null;
  const map = new Map();
  current.states.forEach((st, i) => map.set(current.plan.stations[i].id, { status: st.status, invalid: st.invalid, valid: st.v ? sum(st.v) : 0, countedAt: st.status === 'done' ? countedAt(current, i) : null }));
  return map;
}

/** 進行中時，投開票所數量與選舉人數（免讀資料庫） */
function totals(electionId) {
  if (!current || current.row.election_id !== electionId) return null;
  const st = current.base.stations;
  return { count: st.length, electors: sum(st.map((s) => s.electors)) };
}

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
  // 不要連同 plan 一起讀出來（很大），管理頁面只需要摘要
  const rows = unwrap(
    await db
      .from('auto_plans')
      .select('id,status,started_at,duration_sec,finish_action,winner_id,targets,invalid_total,ended_at,created_at')
      .eq('election_id', electionId)
      .order('created_at', { ascending: false })
      .limit(1)
  );
  return summary(rows[0]);
}

module.exports = { start, stop, finishNow, abort, tick, init, isRunning, live, totals, latest, buildPlan, stateAt, persist };
