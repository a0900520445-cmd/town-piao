/* 首頁：候選人得票即時更新 */
(function () {
  'use strict';
  const { Live, fmtInt, fmtPct, fmtTime, esc, animateNumber, flip } = window.TEC;

  const $ = (id) => document.getElementById(id);
  const listEl = $('cand-list');
  const rows = new Map();
  const lastVotes = new Map();
  const seenFeed = new Set();
  let firstPaint = true;
  let feedSig = '';

  let sortMode = 'votes';
  try { if (localStorage.getItem('tec-sort') === 'number') sortMode = 'number'; } catch { /* 無痕模式 */ }

  /* ── 候選人列 ─────────────────────────────── */
  function buildRow(c) {
    const el = document.createElement('article');
    el.className = 'cand';
    el.dataset.id = c.id;
    el.innerHTML = `
      <div class="cand-no" aria-label="第 ${c.number} 號">${c.number}</div>
      <a class="cand-photo" href="/candidates/${c.id}" tabindex="-1" aria-hidden="true"><img alt="" width="72" height="86"></a>
      <div class="cand-id">
        <div class="cand-line"><a class="cand-name" href="/candidates/${c.id}"></a><span class="stamp" hidden><img src="/img/elected.svg" alt="" width="60" height="60"><b>當選</b></span></div>
        <span class="party"><i></i><span class="party-n"></span></span>
      </div>
      <div class="cand-votes"><span class="num" data-v>0</span><span class="unit">票</span></div>
      <div class="cand-share"><span class="num" data-s>0.00%</span></div>
      <div class="cand-bar"><i></i></div>`;
    return el;
  }

  function updateRow(el, c, started) {
    el.style.setProperty('--party', c.partyColor);
    el.querySelector('.cand-name').textContent = c.name;
    el.querySelector('.party-n').textContent = c.party;
    const img = el.querySelector('img');
    const src = c.photoUrl || '/img/silhouette.svg';
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);

    const v = el.querySelector('[data-v]');
    const s = el.querySelector('[data-s]');
    if (started) {
      animateNumber(v, c.votes);
      v.parentElement.classList.toggle('long', String(c.votes).length >= 8); // 千萬票以上縮小字級，避免和得票率重疊
      animateNumber(s, c.share, { format: (x) => fmtPct(x), integer: false });
    } else {
      v._cur = 0; s._cur = 0;
      v.textContent = '—';
      s.textContent = '—';
    }
    el.querySelector('.cand-bar i').style.width = started ? (c.share * 100).toFixed(2) + '%' : '0%';
    el.classList.toggle('is-leading', started && c.votes > 0 && c.rank === 1);
    el.classList.toggle('is-elected', c.isElected);
    el.querySelector('.stamp').hidden = !c.isElected;

    if (!firstPaint && lastVotes.has(c.id) && lastVotes.get(c.id) !== c.votes) {
      el.classList.remove('is-pulse');
      void el.offsetWidth; // 重新觸發動畫
      el.classList.add('is-pulse');
    }
    lastVotes.set(c.id, c.votes);
  }

  /* ── 側欄 ─────────────────────────────────── */
  function paintSide(res, started) {
    animateNumber($('p-done'), res.progress.done);
    $('p-total').textContent = fmtInt(res.progress.total);
    const pct = res.progress.percent;
    $('p-bar').firstElementChild.style.width = (pct * 100).toFixed(2) + '%';
    $('p-bar').setAttribute('aria-valuenow', Math.round(pct * 100));
    $('p-pct').textContent = fmtPct(pct);
    $('p-counting').textContent = res.progress.counting;
    $('p-pending').textContent = Math.max(0, res.progress.total - res.progress.done - res.progress.counting);

    const t = res.turnout;
    animateNumber($('s-electors'), t.electors);
    animateNumber($('s-counted'), t.electorsCounted);
    $('s-rate').textContent = started && res.progress.done ? fmtPct(t.rate) : '—';
    $('s-lead').textContent = started && res.progress.done && res.leader ? fmtInt(res.leader.lead) : '—';
    animateNumber($('f-valid'), t.valid);
    animateNumber($('f-invalid'), t.invalid);
    animateNumber($('f-cast'), t.cast);
    const prov = $('prov');
    prov.hidden = !(res.progress.counting > 0);
    prov.textContent = `含 ${res.progress.counting} 所開票中的暫計票數`;
  }

  function paintFeed(res) {
    const recent = res.recent.slice(0, 7);
    const sig = recent.map((r) => r.id + r.countedAt).join('|');
    if (sig === feedSig) return;
    feedSig = sig;
    const feed = $('feed');
    if (!recent.length) {
      feed.innerHTML = '<li class="feed-empty">尚未有投開票所完成開票</li>';
      return;
    }
    const names = new Map(res.candidates.map((c) => [c.id, c.name]));
    feed.innerHTML = recent
      .map((r) => {
        const fresh = !firstPaint && !seenFeed.has(r.id + r.countedAt);
        seenFeed.add(r.id + r.countedAt);
        const lead = r.leaderId && r.valid > 0 ? `，本所最高票 ${esc(names.get(r.leaderId) || '')}` : '';
        return `<li class="${fresh ? 'is-new' : ''}"><time>${fmtTime(r.countedAt)}</time><div><b>${esc(r.code)} ${esc(r.name)}</b><span>${esc(r.village)}${lead}</span></div></li>`;
      })
      .join('');
    if (firstPaint) recent.forEach((r) => seenFeed.add(r.id + r.countedAt));
  }

  function paintBanner(res) {
    const el = $('banner');
    const st = res.election.status;
    const winner = res.candidates.find((c) => c.isElected);
    el.classList.remove('is-final');
    if (st === 'preparing') {
      el.hidden = false;
      el.innerHTML = '<b>尚未開始開票。</b>開票後，本頁的數字會自動更新，不需要重新整理。';
    } else if (winner) {
      el.hidden = false;
      el.classList.add('is-final');
      el.innerHTML = `<b>當選人：${esc(winner.name)}</b>（${winner.number} 號，${esc(winner.party)}），得票 ${fmtInt(winner.votes)} 票，得票率 ${fmtPct(winner.share)}。`;
    } else if (st === 'finished') {
      el.hidden = false;
      el.innerHTML = '<b>開票已結束。</b>當選結果待選舉委員會確認後公告。';
    } else {
      el.hidden = true;
    }
  }

  /* ── 主流程 ───────────────────────────────── */
  function render(res) {
    if (!res) return;
    const started = res.election.status !== 'preparing';
    const byRank = (a, b) => a.rank - b.rank || a.number - b.number;
    const byNumber = (a, b) => a.number - b.number;
    const list = [...res.candidates].sort(sortMode === 'votes' && started ? byRank : byNumber);

    list.forEach((c) => {
      let el = rows.get(c.id);
      if (!el) {
        el = buildRow(c);
        rows.set(c.id, el);
        listEl.appendChild(el);
      }
      updateRow(el, c, started);
    });
    for (const [id, el] of rows) {
      if (!list.some((c) => c.id === id)) { el.remove(); rows.delete(id); lastVotes.delete(id); }
    }
    const ordered = list.map((c) => rows.get(c.id));
    const current = [...listEl.children];
    if (ordered.some((el, i) => el !== current[i])) flip(listEl, ordered);

    paintSide(res, started);
    paintFeed(res);
    paintBanner(res);
    firstPaint = false;
  }

  document.querySelectorAll('.seg button').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.sort === sortMode));
    btn.addEventListener('click', () => {
      sortMode = btn.dataset.sort;
      try { localStorage.setItem('tec-sort', sortMode); } catch { /* 略過 */ }
      document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      render(Live.latest);
    });
  });

  /* 走勢圖：票數變動後稍等一下再重畫，避免連續推播時一直重抓 */
  const trend = window.TrendChart.mount($('trend'), $('legend'));
  let trendTimer = null;
  async function loadTrend() {
    try {
      const res = await fetch('/api/trend', { cache: 'no-store' });
      if (res.ok && Live.latest) trend.draw(await res.json(), Live.latest.candidates);
    } catch { /* 走勢圖失敗不影響主要資訊 */ }
  }

  Live.on('results', (res) => {
    render(res);
    clearTimeout(trendTimer);
    trendTimer = setTimeout(loadTrend, 400);
  });
  render(Live.latest);
  loadTrend();
})();
