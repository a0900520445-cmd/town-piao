'use strict';
/**
 * 開票結果計算
 * ------------------------------------------------------------
 * 規則：
 *   1. 狀態為「已完成」的投開票所，票數為確定數字。
 *   2. 狀態為「開票中」的投開票所，工作人員按「輸入票數」後的票數會先以「暫計」列入，
 *      讓觀眾可以即時看到票數成長；按「儲存票數」完成後才算確定。
 *   3. 「未開票」的投開票所不列入。
 *   4. 得票率 ＝ 候選人得票數 ÷ 有效票總數。
 *   5. 投票率 ＝ 已完成投開票所的投票數（有效＋無效）÷ 這些投開票所的選舉人數。
 */
const crypto = require('crypto');
const { db, unwrap } = require('../db');
const { allStations, allVotes } = require('./data');

const TTL_MS = 2000;
let cache = null; // { at, data }
let inflight = null;

const sha = (value) => crypto.createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 12);
const sum = (arr) => arr.reduce((a, b) => a + b, 0);

async function getCurrentElection() {
  const rows = unwrap(await db.from('elections').select('*').eq('is_current', true).limit(1));
  return rows[0] || null;
}

/** 候選人與公告（資料量小，自動開票期間快取 15 秒） */
async function loadMeta(election) {
  const [candidates, announcements] = await Promise.all([
    db.from('candidates').select('*').eq('election_id', election.id).order('number').then(unwrap),
    db
      .from('announcements')
      .select('id,title,body,level,pinned,created_at,updated_at')
      .eq('published', true)
      .or(`election_id.is.null,election_id.eq.${election.id}`)
      .order('pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(30)
      .then(unwrap),
  ]);
  return { at: Date.now(), election, candidates, announcements };
}

/** 投開票所與各所票數（可能上千所，必須分頁讀完） */
async function loadStations(election) {
  const [stations, votes] = await Promise.all([allStations(election.id), allVotes(election.id)]);
  return { stations, votes };
}

// 自動開票進行中，票數由伺服器記憶體直接算出，不必每秒讀寫資料庫
let overlayFn = null;
function setOverlay(fn) {
  overlayFn = fn;
}
let meta = null;

/** 純函式：由原始資料算出前台需要的所有數字 */
function compute(election, raw) {
  const { candidates, stations, votes, announcements } = raw;

  // stationId -> Map(candidateId -> votes)
  const byStation = new Map();
  for (const v of votes) {
    if (!byStation.has(v.station_id)) byStation.set(v.station_id, new Map());
    byStation.get(v.station_id).set(v.candidate_id, v.votes);
  }
  const stationValid = (s) => sum([...(byStation.get(s.id) || new Map()).values()]);

  const done = stations.filter((s) => s.status === 'done');
  const active = stations.filter((s) => s.status === 'counting');
  const counted = stations.filter((s) => s.status !== 'pending'); // 已完成 ＋ 開票中（暫計）

  const totals = new Map(candidates.map((c) => [c.id, 0]));
  let invalid = 0;
  for (const s of counted) {
    invalid += s.invalid_votes;
    const m = byStation.get(s.id);
    if (!m) continue;
    for (const [cid, n] of m) if (totals.has(cid)) totals.set(cid, totals.get(cid) + n);
  }
  const valid = sum([...totals.values()]);
  const cast = valid + invalid;

  // 投票率只用「已完成」的投開票所計算，避免暫計中的半成品拉低數字
  const castDone = sum(done.map((s) => stationValid(s) + s.invalid_votes));
  const electorsDone = sum(done.map((s) => s.electors));
  const castActive = sum(active.map((s) => stationValid(s) + s.invalid_votes));

  const stationElectors = sum(stations.map((s) => s.electors));
  const electorsAll = election.total_electors > 0 ? election.total_electors : stationElectors;
  // 還可能再增加的票數上限：未完成投開票所的選舉人數，扣掉已經點出的票
  const remaining = Math.max(0, sum(stations.filter((s) => s.status !== 'done').map((s) => s.electors)) - castActive);

  /* 候選人（依號次排序，另附名次） */
  const list = candidates.map((c) => ({
    id: c.id,
    number: c.number,
    name: c.name,
    party: c.party,
    partyColor: c.party_color,
    slogan: c.slogan,
    photoUrl: c.photo_url,
    isElected: c.is_elected,
    votes: totals.get(c.id) || 0,
    share: 0,
    rank: 0,
  }));
  const ranked = [...list].sort((a, b) => b.votes - a.votes || a.number - b.number);
  let prevVotes = null;
  let prevRank = 0;
  ranked.forEach((c, i) => {
    c.share = valid > 0 ? c.votes / valid : 0;
    c.rank = c.votes === prevVotes ? prevRank : i + 1;
    prevVotes = c.votes;
    prevRank = c.rank;
  });

  /* 領先與「確定當選」判斷：領先票差大於所有可能再增加的票數，後面的人就追不上了 */
  const first = ranked[0];
  const second = ranked[1];
  const lead = first && second ? first.votes - second.votes : first ? first.votes : 0;
  const secured = Boolean(first) && cast > 0 && (second ? lead > remaining : done.length === stations.length);

  /* 最新開出的投開票所 */
  const recent = done
    .filter((s) => s.counted_at)
    .sort((a, b) => new Date(b.counted_at) - new Date(a.counted_at))
    .slice(0, 10)
    .map((s) => {
      const m = byStation.get(s.id) || new Map();
      let leaderId = null;
      let best = -1;
      for (const [cid, n] of m) if (n > best) { best = n; leaderId = cid; }
      return { id: s.id, code: s.code, name: s.name, village: s.village, countedAt: s.counted_at, valid: stationValid(s), invalid: s.invalid_votes, leaderId };
    });

  /* 各里彙整 */
  const villageMap = new Map();
  for (const s of stations) {
    if (!villageMap.has(s.village)) villageMap.set(s.village, []);
    villageMap.get(s.village).push(s);
  }
  const villages = [...villageMap.entries()].map(([name, group]) => {
    const vTotals = {};
    candidates.forEach((c) => (vTotals[c.id] = 0));
    let vInvalid = 0;
    let vCastDone = 0;
    let vElectorsDone = 0;
    const rows = group.map((s) => {
      const m = byStation.get(s.id) || new Map();
      const isCounted = s.status !== 'pending';
      const stVotes = {};
      if (isCounted) {
        candidates.forEach((c) => {
          stVotes[c.id] = m.get(c.id) || 0;
          vTotals[c.id] += stVotes[c.id];
        });
        vInvalid += s.invalid_votes;
      }
      const stValid = sum(Object.values(stVotes));
      if (s.status === 'done') {
        vCastDone += stValid + s.invalid_votes;
        vElectorsDone += s.electors;
      }
      return {
        id: s.id,
        code: s.code,
        name: s.name,
        status: s.status,
        electors: s.electors,
        votes: isCounted ? stVotes : null,
        valid: isCounted ? stValid : null,
        invalid: isCounted ? s.invalid_votes : null,
        countedAt: s.counted_at,
      };
    });
    const vValid = sum(Object.values(vTotals));
    let leaderId = null;
    let best = 0;
    for (const [cid, n] of Object.entries(vTotals)) if (n > best) { best = n; leaderId = cid; }
    const doneCount = group.filter((s) => s.status === 'done').length;
    return {
      name,
      stationCount: group.length,
      doneCount,
      status: doneCount === group.length ? 'done' : group.some((s) => s.status !== 'pending') ? 'counting' : 'pending',
      electors: sum(group.map((s) => s.electors)),
      votes: vTotals,
      valid: vValid,
      invalid: vInvalid,
      turnout: vElectorsDone > 0 ? vCastDone / vElectorsDone : 0,
      leaderId,
      stations: rows,
    };
  });

  /* 資料版本：票數或畫面內容有變才會改變，供前端判斷是否需要更新 */
  const tallyKey = sha([done.length, active.length, [...totals], invalid]);
  const version = sha([
    tallyKey,
    election.status,
    election.updated_at,
    election.is_demo,
    candidates.map((c) => [c.id, c.number, c.name, c.party, c.party_color, c.photo_url, c.is_elected]),
    announcements.map((a) => [a.id, a.updated_at]),
  ]);

  const lastChange = [election.updated_at, ...done.map((s) => s.counted_at)].filter(Boolean).sort().pop();

  const results = {
    version,
    serverTime: new Date().toISOString(),
    lastChangedAt: lastChange,
    election: {
      id: election.id,
      name: election.name,
      area: election.area,
      commissionName: election.commission_name,
      electionDate: election.election_date,
      status: election.status,
      isDemo: election.is_demo,
      finishedAt: election.finished_at,
    },
    progress: {
      total: stations.length,
      done: done.length,
      counting: active.length,
      percent: stations.length ? done.length / stations.length : 0,
    },
    turnout: {
      electors: electorsAll,
      electorsCounted: electorsDone,
      cast,
      valid,
      invalid,
      rate: electorsDone > 0 ? castDone / electorsDone : 0,
    },
    candidates: list,
    leader: first ? { id: first.id, lead, secured } : null,
    recent,
    announcements: announcements.map((a) => ({ id: a.id, title: a.title, level: a.level, pinned: a.pinned, createdAt: a.created_at })),
  };

  // 各里彙整（不含各投開票所）與各里的投開票所明細分開提供，1980 所也不會讓單一回應過大
  const villageSummary = villages.map(({ stations: _omit, ...rest }) => rest);
  const villageStations = new Map(villages.map((v) => [v.name, v.stations]));

  return { results, villages, villageSummary, villageStations, tallyKey };
}

async function build(light) {
  let m = meta;
  if (!(light && m && Date.now() - m.at < 15000)) {
    const election = await getCurrentElection();
    if (!election) {
      meta = null;
      return null;
    }
    m = meta = await loadMeta(election);
  }
  const live = overlayFn ? overlayFn(m.election) : null;
  const body = live || (await loadStations(m.election));
  return compute(m.election, { candidates: m.candidates, announcements: m.announcements, ...body });
}

/**
 * 取得目前選舉的完整計算結果（2 秒快取，避免大量連線同時打資料庫）
 * force：略過快取；light：沿用已快取的選舉與公告（僅自動開票使用）
 */
async function getBundle(force = false, { light = false } = {}) {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.data;
  if (inflight) {
    if (!force) return inflight;
    await inflight.catch(() => {}); // 強制重算時，先等進行中的那次結束，避免拿到寫入之前的舊資料
  }
  inflight = (async () => {
    try {
      const data = await build(light);
      cache = { at: Date.now(), data };
      return data;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

function invalidate() {
  cache = null;
}

module.exports = { getBundle, getCurrentElection, compute, invalidate, setOverlay };
