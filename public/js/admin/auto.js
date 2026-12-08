/* 自動開票：設定各候選人的最終票數與開票時間，系統在時間內自動、忽快忽慢地加票 */
(function () {
  'use strict';
  const A = window.A;
  const { esc, fmtInt, fmtPct, fmtTime } = A;
  const view = document.getElementById('view');
  const { Live } = window.TEC;

  let info = null;
  let offset = 0; // 伺服器時間與本機時間的差
  let tick = null;
  let poll = null;
  let form = { winnerId: '', turnout: 68, votes: {}, invalid: 0, minutes: 5, pace: 'bursty', volatility: 'mid', finishAction: 'declare' };

  const ACTIONS = {
    none: '保持開票中，我自己按「結束開票」與宣布當選',
    finish: '自動結束開票，當選由我自己宣布',
    declare: '自動結束開票，並宣布預設的當選人',
  };
  const PACE = { bursty: '忽快忽慢（最像真的開票）', steady: '平穩', late: '前慢後快' };
  const VOL = { low: '低（名次變動少）', mid: '中', high: '高（名次可能多次互換）' };

  async function load() {
    try {
      info = await A.api('GET', '/auto');
      offset = Date.parse(info.serverNow) - Date.now();
      if (!form.winnerId && info.candidates.length) form.winnerId = info.candidates[0].id;
      draw();
    } catch (err) {
      view.innerHTML = `<div class="panel"><p class="empty">${esc(err.message)}</p></div>`;
    }
  }

  /* ── 依預設當選人自動產生一組合理的最終票數 ── */
  function suggest() {
    const cands = info.candidates;
    const cast = Math.round((info.electors * form.turnout) / 100);
    const inv = Math.round(cast * (0.013 + Math.random() * 0.012));
    const valid = cast - inv;
    const n = cands.length;
    const winShare = n === 2 ? 0.52 + Math.random() * 0.1 : 0.34 + Math.random() * 0.14;
    const others = cands.filter((c) => c.id !== form.winnerId);
    // 隨機分配其餘票數，並確保第二名比當選人至少少 2 個百分點
    let shares = null;
    for (let i = 0; i < 80 && !shares; i++) {
      const w = others.map(() => 0.4 + Math.random() * 1.2);
      const sum = w.reduce((x, y) => x + y, 0);
      const trial = w.map((x) => (x / sum) * (1 - winShare));
      if (Math.max(...trial) <= winShare - 0.02) shares = trial;
    }
    if (!shares) shares = others.map(() => (1 - winShare) / others.length);
    const votes = {};
    others.forEach((c, i) => (votes[c.id] = Math.round(valid * shares[i])));
    const used = Object.values(votes).reduce((a, b) => a + b, 0);
    votes[form.winnerId] = valid - used;
    form.votes = votes;
    form.invalid = inv;
  }

  const total = () => Object.values(form.votes).reduce((a, b) => a + (Number(b) || 0), 0);
  function topId() {
    const e = Object.entries(form.votes).sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0));
    return e.length && Number(e[0][1]) > 0 ? e[0][0] : null;
  }

  function validate() {
    const msgs = [];
    const v = total();
    const cast = v + (Number(form.invalid) || 0);
    const limit = Math.floor(info.electors * 0.92);
    const ranked = Object.entries(form.votes).map(([id, n]) => [id, Number(n) || 0]).sort((a, b) => b[1] - a[1]);
    if (v <= 0) msgs.push('請設定各候選人的最終票數');
    else if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) msgs.push('最高票的兩位候選人票數相同，請調整成有明確的第一名');
    if (cast > limit) msgs.push(`總投票數 ${fmtInt(cast)} 超過上限 ${fmtInt(limit)}（所有投開票所選舉人數的 92%）`);
    if (form.winnerId && topId() && topId() !== form.winnerId) {
      const c = info.candidates.find((x) => x.id === topId());
      msgs.push(`預設當選人的票數不是最高票，目前最高票是 ${c.name}`);
    }
    return msgs;
  }

  /* ── 畫面 ─────────────────────────────────── */
  function draw() {
    clearInterval(tick);
    const running = info.running && info.plan && info.plan.status === 'running';
    const st = info.election.status;
    let html = '';

    if (running) html += runningHtml();
    else {
      if (st === 'finished') html += '<div class="note danger">選舉已結束，無法自動開票。需要重新開始時，請由超級管理員先到「總覽」按「重新開啟開票」。</div>';
      else html += '<div class="note info">自動開票會<b>先清除目前所有開票資料</b>，再依下方設定，在指定時間內陸續把票數加到各候選人的最終票數；時間一到，票數剛好停在您設定的數字。過程中隨時可以停止、改用手動接手。</div>';
      html += formHtml(st === 'finished');
      if (info.plan && info.plan.status !== 'running') html += lastHtml();
    }
    view.innerHTML = html;
    bind();
    if (running) { tickClock(); tick = setInterval(tickClock, 250); }
  }

  function runningHtml() {
    const p = info.plan;
    const rows = info.candidates.map((c) => `<tr><td class="num">${c.number}</td><td><i class="dot" style="background:${esc(c.partyColor)}"></i><b>${esc(c.name)}</b></td>
      <td class="r big" data-now="${c.id}">0</td><td class="r muted">${fmtInt(p.targets[c.id] || 0)}</td><td class="r" data-pct="${c.id}">0%</td>
      <td class="acts"><button class="btn btn-sm btn-primary" data-eact="${c.id}">宣布當選</button></td></tr>`).join('');
    return `<div class="panel"><div class="panel-h"><h2>自動開票進行中</h2><span class="badge counting">${esc(ACTIONS[p.finishAction])}</span></div>
      <div class="run"><div class="cd"><div class="t" id="cd">00:00</div><small>剩餘時間</small></div>
        <div class="run-b"><div class="meta"><span>開票進度 <b id="pg">0%</b></span><span>已完成投開票所 <b id="st">0 / 0</b></span><span>預計完成 <b>${fmtTime(p.endsAt)}</b></span></div>
          <div class="bar lg"><i id="pgbar" style="width:0%"></i></div>
          <div class="btns"><button class="btn btn-danger" id="stop">停止（改手動接手）</button><button class="btn" id="now">立即完成</button><a class="btn" href="/" target="_blank" rel="noopener">檢視前台</a></div></div></div></div>
      <div class="panel"><div class="panel-h"><h2>目前票數與最終票數</h2></div><div class="tbl-wrap"><table class="tbl cards">
        <thead><tr><th>號次</th><th>候選人</th><th class="r">目前票數</th><th class="r">最終票數</th><th class="r">完成度</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }

  function tickClock() {
    const p = info.plan;
    const now = Date.now() + offset;
    const left = Math.max(0, Date.parse(p.endsAt) - now);
    const f = Math.min(1, (now - Date.parse(p.startedAt)) / (p.durationSec * 1000));
    const s = Math.ceil(left / 1000);
    const cd = document.getElementById('cd');
    if (!cd) return;
    cd.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    document.getElementById('pg').textContent = fmtPct(f, 1);
    document.getElementById('pgbar').style.width = (f * 100).toFixed(1) + '%';
    if (left <= 0 && !tickClock.done) { tickClock.done = true; setTimeout(() => { tickClock.done = false; load(); }, 2500); }
  }

  function paintLive(r) {
    if (!r || !info || !info.plan) return;
    const st = document.getElementById('st');
    if (st) st.textContent = `${r.progress.done} / ${r.progress.total}`;
    r.candidates.forEach((c) => {
      const el = document.querySelector(`[data-now="${c.id}"]`);
      if (!el) return;
      el.textContent = fmtInt(c.votes);
      const t = info.plan.targets[c.id] || 0;
      document.querySelector(`[data-pct="${c.id}"]`).textContent = t ? fmtPct(c.votes / t, 0) : '—';
      const eb = document.querySelector(`[data-eact="${c.id}"]`);
      if (eb) { eb.textContent = c.isElected ? '撤銷當選' : '宣布當選'; eb.classList.toggle('btn-danger', c.isElected); eb.classList.toggle('btn-primary', !c.isElected); }
    });
  }

  function formHtml(locked) {
    const opts = info.candidates.map((c) => `<option value="${c.id}"${c.id === form.winnerId ? ' selected' : ''}>${c.number} 號 ${esc(c.name)}（${esc(c.party)}）</option>`).join('');
    const cards = info.candidates.map((c) => `<div class="tcard${c.id === form.winnerId ? ' win' : ''}" style="--party:${esc(c.partyColor)}" data-card="${c.id}">
      <div class="hd"><span class="no">${c.number}</span><span class="nm">${esc(c.name)}<small>${esc(c.party)}</small></span></div>
      <input inputmode="numeric" data-t="${c.id}" value="${form.votes[c.id] ? fmtInt(form.votes[c.id]) : ''}" placeholder="0" aria-label="${esc(c.name)}最終票數" ${locked ? 'disabled' : ''}>
      <div class="sh"><span data-sh="${c.id}">—</span><span>${c.id === form.winnerId ? '預設當選' : ''}</span></div></div>`).join('');
    const sel = (id, map, val) => `<select id="${id}" ${locked ? 'disabled' : ''}>${Object.entries(map).map(([k, v]) => `<option value="${k}"${k === val ? ' selected' : ''}>${v}</option>`).join('')}</select>`;
    return `<div class="panel"><div class="panel-h"><h2>設定最終票數</h2><span class="muted">共 ${info.stationCount} 個投開票所，選舉人數合計 ${fmtInt(info.electors)}</span></div>
      <div class="panel-b">
        <div class="row3">
          <div class="field"><label for="winner">預設當選人</label><select id="winner" ${locked ? 'disabled' : ''}>${opts}</select><small>最終票數最高的就是當選人</small></div>
          <div class="field"><label for="turnout">預估投票率（%）</label><input id="turnout" type="number" min="20" max="90" step="1" value="${form.turnout}" ${locked ? 'disabled' : ''}></div>
          <div class="field"><label>&nbsp;</label><button class="btn btn-block" id="suggest" ${locked ? 'disabled' : ''}>依預設當選人自動產生票數</button></div>
        </div>
        <div class="tgrid">${cards}</div>
        <div class="row3">
          <div class="field"><label for="invalid">無效票總數</label><input id="invalid" inputmode="numeric" value="${form.invalid ? fmtInt(form.invalid) : ''}" placeholder="0" ${locked ? 'disabled' : ''}></div>
        </div>
        <div class="count-sum" id="sum"></div>
        <div id="problems"></div>
      </div></div>

      <div class="panel"><div class="panel-h"><h2>開票時間與方式</h2></div><div class="panel-b">
        <div class="auto-opts">
          <div class="field"><label for="minutes">開票時間（分鐘）</label><input id="minutes" type="number" min="0.5" max="240" step="0.5" value="${form.minutes}" ${locked ? 'disabled' : ''}><small>時間到時，票數剛好達到最終票數</small></div>
          <div class="field"><label for="pace">開票步調</label>${sel('pace', PACE, form.pace)}<small>影響投開票所開出的節奏</small></div>
          <div class="field"><label for="vol">名次起伏</label>${sel('vol', VOL, form.volatility)}<small>越高，過程中候選人票數的有多有少越明顯</small></div>
          <div class="field"><label for="finish">時間到之後</label>${sel('finish', ACTIONS, form.finishAction)}</div>
        </div>
        <button class="btn btn-accent btn-lg" id="go" ${locked ? 'disabled' : ''}>開始自動開票</button>
      </div></div>`;
  }

  function lastHtml() {
    const p = info.plan;
    const label = { finished: '已完成', stopped: '已停止' }[p.status];
    return `<p class="muted" style="font-size:13px">上一次自動開票：${A.dateTime(p.startedAt)} 開始，共 ${Math.round(p.durationSec / 60 * 10) / 10} 分鐘，${label}。</p>`;
  }

  /* 即時更新設定區的百分比、合計與提醒，不重畫（避免輸入時失去焦點） */
  function paintForm() {
    const v = total();
    const inv = Number(form.invalid) || 0;
    info.candidates.forEach((c) => {
      const el = view.querySelector(`[data-sh="${c.id}"]`);
      if (el) el.textContent = v ? fmtPct((Number(form.votes[c.id]) || 0) / v) : '—';
    });
    const sum = view.querySelector('#sum');
    if (!sum) return;
    const cast = v + inv;
    sum.innerHTML = `<span>有效票<b>${fmtInt(v)}</b></span><span>無效票<b>${fmtInt(inv)}</b></span><span>投票數<b>${fmtInt(cast)}</b></span><span>投票率<b>${info.electors ? fmtPct(cast / info.electors) : '—'}</b></span><span>未投票<b>${fmtInt(Math.max(0, info.electors - cast))}</b>人</span>`;
    const msgs = validate();
    view.querySelector('#problems').innerHTML = msgs.map((m) => `<div class="note danger" style="margin:8px 0 0">${esc(m)}</div>`).join('');
    const go = view.querySelector('#go');
    if (go && info.election.status !== 'finished') go.disabled = msgs.length > 0;
    view.querySelectorAll('.tcard').forEach((el) => el.classList.toggle('win', el.dataset.card === form.winnerId));
  }

  function bind() {
    if (info.running) {
      view.querySelector('#stop').addEventListener('click', async () => {
        if (!(await A.confirm('停止後，目前的票數會維持原狀，之後可到「開票作業」手動接手輸入。確定要停止？', { title: '停止自動開票', okText: '停止', danger: true }))) return;
        try { await A.api('POST', '/auto/stop'); A.toast('已停止自動開票，票數維持原狀', 'ok'); load(); } catch (err) { A.fail(err); }
      });
      view.querySelector('#now').addEventListener('click', async () => {
        if (!(await A.confirm('將立即跳到各候選人的最終票數，並依設定結束開票。確定要立即完成？', { title: '立即完成', okText: '立即完成' }))) return;
        try { await A.api('POST', '/auto/finish-now'); A.toast('已立即完成自動開票', 'ok'); load(); } catch (err) { A.fail(err); }
      });
      view.querySelectorAll('[data-eact]').forEach((b) => b.addEventListener('click', async () => {
        const c = Live.latest && Live.latest.candidates.find((x) => x.id === b.dataset.eact);
        if (!c) return;
        const on = !c.isElected;
        if (!(await A.confirm(on ? `確定宣布「${c.name}」當選？前台會立即蓋上圈選章「卜」。自動開票仍會繼續進行。` : `確定撤銷「${c.name}」的當選標示？`, { title: on ? '宣布當選' : '撤銷當選', okText: on ? '宣布當選' : '撤銷', danger: !on }))) return;
        try { await A.api('POST', `/candidates/${c.id}/elect`, { elected: on }); A.toast(on ? `已宣布 ${c.name} 當選` : '已撤銷當選', 'ok'); } catch (err) { A.fail(err); }
      }));
      paintLive(Live.latest);
      return;
    }
    const $ = (id) => view.querySelector(id);
    if (!$('#winner')) return;
    $('#winner').addEventListener('change', (e) => { form.winnerId = e.target.value; paintForm(); });
    $('#turnout').addEventListener('input', (e) => { form.turnout = Number(e.target.value) || 68; });
    $('#suggest').addEventListener('click', () => { suggest(); draw(); paintForm(); });
    view.querySelectorAll('[data-t]').forEach((el) => el.addEventListener('input', () => { form.votes[el.dataset.t] = Number(String(el.value).replace(/[,\s]/g, '')) || 0; paintForm(); }));
    $('#invalid').addEventListener('input', (e) => { form.invalid = Number(String(e.target.value).replace(/[,\s]/g, '')) || 0; paintForm(); });
    $('#minutes').addEventListener('input', (e) => { form.minutes = Number(e.target.value); });
    $('#pace').addEventListener('change', (e) => { form.pace = e.target.value; });
    $('#vol').addEventListener('change', (e) => { form.volatility = e.target.value; });
    $('#finish').addEventListener('change', (e) => { form.finishAction = e.target.value; });
    $('#go').addEventListener('click', async () => {
      const winner = info.candidates.find((c) => c.id === form.winnerId);
      const msg = `將清除目前所有開票資料，並在 ${form.minutes} 分鐘內自動開票至設定的最終票數（預設當選人：${winner ? winner.name : '依票數'}）。確定開始？`;
      if (!(await A.confirm(msg, { title: '開始自動開票', okText: '開始', danger: true }))) return;
      try {
        await A.api('POST', '/auto/start', {
          targets: form.votes,
          invalid: Number(form.invalid) || 0,
          minutes: form.minutes,
          finishAction: form.finishAction,
          winnerId: form.winnerId,
          volatility: form.volatility,
          pace: form.pace,
        });
        A.toast('自動開票已開始', 'ok');
        load();
      } catch (err) { A.fail(err); }
    });
    paintForm();
  }

  Live.on('results', A.throttle((r) => { if (info && info.running) paintLive(r); }, 700));
  poll = setInterval(() => { if (info && info.running) load(); }, 4000);
  window.addEventListener('beforeunload', () => { clearInterval(tick); clearInterval(poll); });
  load();
})();
