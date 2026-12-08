/* 開票快訊：像電視新聞下方的跑馬燈。
   每一則字幕在「捲進畫面的那一刻」才依最新票數產生，所以內容永遠是最新的。 */
(function () {
  'use strict';
  const { Live, fmtInt, fmtPct, reduceMotion } = window.TEC;
  const view = document.getElementById('ticker-view');
  const track = document.getElementById('ticker-track');
  if (!view || !track) return;

  const SPEED = 92; // 每秒捲動的像素
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const rankedOf = (r) => [...r.candidates].sort((a, b) => a.rank - b.rank || a.number - b.number);
  const started = (r) => r.election.status !== 'preparing' && r.turnout.valid > 0;
  const nm = (c) => c.name;
  const pp = (x) => (x * 100).toFixed(1);

  /* ── 話術：每個函式依目前票數回傳一則字幕，不適用時回傳 null ── */
  const producers = [
    // 尚未開票
    (r) => r.election.status !== 'preparing' ? null : { text: pick([
      `${r.election.name}即將開票，開票後數字會即時更新，不需要重新整理頁面`,
      `本次共有 ${r.candidates.length} 位候選人參選，設有 ${r.progress.total} 個投開票所`,
      '請稍候，第一批投開票所結果出爐後會立即顯示在本頁',
      `${r.election.name}開票作業準備中`,
    ]) },
    // 開始了但還沒有票
    (r) => r.election.status !== 'counting' || started(r) ? null : { text: pick([
      '開票作業已經開始，第一批投開票所結果即將公布',
      '各投開票所正在唱票，請稍候第一批數字',
    ]) },
    // 領先
    (r) => {
      if (!started(r)) return null;
      const [a, b] = rankedOf(r);
      const fin = r.election.status === 'finished';
      const w = fin ? '得票最高' : pick(['暫居領先', '目前領先', '暫時領先']);
      return { text: pick([
        `${nm(a)} ${w}，累計 ${fmtInt(a.votes)} 票，得票率 ${fmtPct(a.share)}`,
        `最新統計：${nm(a)} ${w}，${nm(b)} 居次`,
        `${nm(a)}（${a.party}）${w}，已獲得 ${fmtInt(a.votes)} 票`,
        `目前票數最多的是 ${a.number} 號 ${nm(a)}，得票率 ${fmtPct(a.share, 1)}`,
      ]) };
    },
    // 票差
    (r) => {
      if (!started(r) || r.candidates.length < 2) return null;
      const [a, b] = rankedOf(r);
      const diff = a.votes - b.votes;
      const ratio = r.turnout.valid ? diff / r.turnout.valid : 0;
      if (diff === 0) return { text: `${nm(a)} 與 ${nm(b)} 目前票數相同，勝負難分` };
      if (ratio < 0.01) return { text: pick([
        `${nm(a)} 與 ${nm(b)} 票差只有 ${fmtInt(diff)} 票，雙方咬得很緊`,
        `勝負難料！${nm(a)} 僅領先 ${nm(b)} ${fmtInt(diff)} 票`,
        `前兩名差距不到 ${fmtInt(Math.max(50, Math.ceil((diff + 1) / 50) * 50))} 票，每一個投開票所都是關鍵`,
        `膠著！${nm(a)} 與 ${nm(b)} 票差 ${fmtInt(diff)} 票`,
      ]), imp: true };
      if (ratio < 0.05) return { text: pick([
        `${nm(a)} 領先 ${nm(b)} ${fmtInt(diff)} 票，差距約 ${pp(ratio)} 個百分點`,
        `${nm(b)} 落後 ${fmtInt(diff)} 票，仍有機會追趕`,
        `${nm(a)} 小幅領先，與第二名 ${nm(b)} 相差 ${fmtInt(diff)} 票`,
      ]) };
      if (ratio < 0.12) return { text: pick([
        `${nm(a)} 逐步拉開，領先 ${nm(b)} ${fmtInt(diff)} 票`,
        `${nm(a)} 領先優勢擴大，票差來到 ${fmtInt(diff)} 票`,
      ]) };
      return { text: pick([
        `${nm(a)} 大幅領先，與第二名 ${nm(b)} 相差 ${fmtInt(diff)} 票`,
        `${nm(a)} 領先優勢明顯，票差達 ${fmtInt(diff)} 票`,
        `${nm(a)} 一路領先，${nm(b)} 追趕不易`,
      ]) };
    },
    // 第二名
    (r) => {
      if (!started(r) || r.candidates.length < 2) return null;
      const [a, b] = rankedOf(r);
      return { text: pick([
        `${nm(b)} 目前居第二，得票 ${fmtInt(b.votes)} 票，得票率 ${fmtPct(b.share)}`,
        `${nm(b)} 緊追在後，與 ${nm(a)} 相差 ${fmtInt(a.votes - b.votes)} 票`,
        `${b.number} 號 ${nm(b)}（${b.party}）暫居第二`,
      ]) };
    },
    // 第三名
    (r) => {
      if (!started(r) || r.candidates.length < 3) return null;
      const c = rankedOf(r)[2];
      return { text: pick([
        `${nm(c)} 目前排名第三，得票 ${fmtInt(c.votes)} 票，得票率 ${fmtPct(c.share)}`,
        `${c.number} 號 ${nm(c)} 暫居第三，累計 ${fmtInt(c.votes)} 票`,
      ]) };
    },
    // 第四名以後
    (r) => {
      if (!started(r) || r.candidates.length < 4) return null;
      const c = pick(rankedOf(r).slice(3));
      return { text: `${c.number} 號 ${nm(c)} 目前得票 ${fmtInt(c.votes)} 票，得票率 ${fmtPct(c.share)}` };
    },
    // 票數速報
    (r) => !started(r) ? null : { text: '票數速報：' + rankedOf(r).map((c) => `${nm(c)} ${fmtInt(c.votes)}`).join('　／　') },
    // 開票進度
    (r) => r.election.status === 'preparing' ? null : { text: pick([
      `目前已開出 ${r.progress.done} 個投開票所，共 ${r.progress.total} 所，開票進度 ${fmtPct(r.progress.percent, 1)}`,
      r.progress.done < r.progress.total ? `還有 ${r.progress.total - r.progress.done} 個投開票所尚未開票完成` : `全部 ${r.progress.total} 個投開票所皆已開票完成`,
      r.progress.counting > 0 ? `目前有 ${r.progress.counting} 個投開票所正在唱票，票數持續累計中` : `開票進度 ${r.progress.done} / ${r.progress.total}`,
    ]) },
    // 投票率與有效票
    (r) => !started(r) || r.progress.done === 0 ? null : { text: pick([
      `已開票所的投票率為 ${fmtPct(r.turnout.rate)}`,
      `目前有效票 ${fmtInt(r.turnout.valid)} 票、無效票 ${fmtInt(r.turnout.invalid)} 票`,
      `累計投票數 ${fmtInt(r.turnout.cast)} 票`,
    ]) },
    // 最新開出的投開票所
    (r) => {
      const s = r.recent[0];
      if (!s) return null;
      const c = r.candidates.find((x) => x.id === s.leaderId);
      return { text: c
        ? `${s.code} ${s.name}（${s.village}）剛開票完成，${nm(c)} 在該所得票最高`
        : `${s.code} ${s.name}（${s.village}）剛開票完成` };
    },
    // 確定當選
    (r) => {
      if (!r.leader || !r.leader.secured || r.candidates.some((c) => c.isElected)) return null;
      const a = r.candidates.find((c) => c.id === r.leader.id);
      return { text: `${nm(a)} 領先的票數已超過所有未開票所的選舉人數，勝選底定`, imp: true };
    },
    // 當選
    (r) => {
      const w = r.candidates.find((c) => c.isElected);
      if (!w) return null;
      return { text: pick([
        `恭喜 ${nm(w)} 當選 ${r.election.name}！得票 ${fmtInt(w.votes)} 票，得票率 ${fmtPct(w.share)}`,
        `${nm(w)}（${w.party}）以 ${fmtInt(w.votes)} 票勝出，當選 ${r.election.name}`,
        `選舉結果出爐，${nm(w)} 當選，得票率 ${fmtPct(w.share)}`,
      ]), imp: true };
    },
    // 結束但尚未公告
    (r) => r.election.status !== 'finished' || r.candidates.some((c) => c.isElected) ? null : { text: `開票結束，共開出 ${r.progress.done} 個投開票所，當選結果待選舉委員會公告` },
    // 一般提醒
    (r) => ({ text: pick(['本站數字會即時更新，不需要重新整理頁面', '開票結果以選舉委員會公告為準', '點選候選人姓名，可查看各里得票情形']) }),
  ];

  /* ── 公告 ── */
  function announcementProducers(r) {
    return r.announcements.map((a) => () => ({ text: (a.level === 'important' ? '【重要】' : '') + a.title, imp: a.level === 'important' }));
  }

  /* ── 排程：每輪把話術與公告洗牌後輪流播出 ── */
  let round = [];
  const urgent = [];
  function nextItem() {
    if (urgent.length) return urgent.shift();
    const r = Live.latest;
    if (!r) return { text: '開票資料載入中…' };
    for (let guard = 0; guard < 40; guard++) {
      if (!round.length) {
        round = [...producers, ...announcementProducers(r)];
        for (let i = round.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [round[i], round[j]] = [round[j], round[i]]; }
      }
      const item = round.shift()(Live.latest);
      if (item) return item;
    }
    return { text: '開票結果持續更新中' };
  }

  /* ── 重大變化立刻插播（領先易主、新的當選人…）── */
  let prev = null;
  function watch(r) {
    if (!r) return;
    const ranked = rankedOf(r);
    const snap = { leader: started(r) ? ranked[0].id : null, second: started(r) && ranked[1] ? ranked[1].id : null, elected: (r.candidates.find((c) => c.isElected) || {}).id || null, secured: Boolean(r.leader && r.leader.secured), status: r.election.status, valid: r.turnout.valid };
    if (prev) {
      const by = (id) => r.candidates.find((c) => c.id === id);
      if (snap.leader && prev.leader && snap.leader !== prev.leader) {
        const a = by(snap.leader);
        const b = by(prev.leader);
        urgent.push({ text: pick([
          `反超！${nm(a)} 超越 ${nm(b)}，登上第一名`,
          `領先易主！${nm(a)} 取代 ${nm(b)} 成為目前第一`,
          `${nm(a)} 一路追趕，反超 ${nm(b)} 暫居第一，票差 ${fmtInt(a.votes - b.votes)} 票`,
          `票數翻轉！${nm(a)} 目前領先 ${nm(b)}`,
        ]), imp: true });
      } else if (snap.second && prev.second && snap.second !== prev.second && snap.leader === prev.leader) {
        urgent.push({ text: `${nm(by(snap.second))} 超越 ${nm(by(prev.second))}，躍居第二名` });
      }
      if (!prev.valid && snap.valid && snap.leader) urgent.push({ text: `開票開始！第一批結果出爐，${nm(by(snap.leader))} 暫居領先`, imp: true });
      if (snap.elected && snap.elected !== prev.elected) {
        const w = by(snap.elected);
        urgent.push({ text: `恭喜 ${nm(w)} 當選 ${r.election.name}！得票 ${fmtInt(w.votes)} 票，得票率 ${fmtPct(w.share)}`, imp: true });
      }
      if (snap.secured && !prev.secured && !snap.elected) {
        urgent.push({ text: `${nm(by(snap.leader))} 領先票數已超過未開票所的選舉人數，勝選底定`, imp: true });
      }
      if (snap.status === 'finished' && prev.status !== 'finished') urgent.push({ text: '開票結束！各投開票所皆已完成開票', imp: true });
    }
    prev = snap;
    if (urgent.length > 4) urgent.splice(0, urgent.length - 4);
  }
  Live.on('results', watch);
  watch(Live.latest);

  /* ── 捲動引擎 ── */
  function makeEl(item) {
    const el = document.createElement('span');
    el.className = 'tk-item' + (item.imp ? ' imp' : '');
    el.textContent = item.text;
    return el;
  }

  if (reduceMotion) {
    // 偏好減少動態：不捲動，每 7 秒換一則
    track.style.position = 'static';
    const show = () => { track.replaceChildren(makeEl(nextItem())); };
    show();
    setInterval(show, 7000);
    return;
  }

  let x = 0;
  let last = performance.now();
  let paused = false;
  view.addEventListener('mouseenter', () => { paused = true; });
  view.addEventListener('mouseleave', () => { paused = false; });

  function fill() {
    let guard = 0;
    while (track.offsetWidth + x < view.clientWidth + 240 && guard++ < 30) track.appendChild(makeEl(nextItem()));
  }
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!paused) {
      x -= SPEED * dt;
      let first = track.firstElementChild;
      while (first && x + first.offsetWidth < 0) {
        x += first.offsetWidth;
        first.remove();
        first = track.firstElementChild;
      }
      fill();
      track.style.transform = `translate3d(${x.toFixed(2)}px,0,0)`;
    }
    requestAnimationFrame(frame);
  }
  fill();
  requestAnimationFrame(frame);
})();
