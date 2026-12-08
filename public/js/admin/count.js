/* 開票作業：輸入各投開票所得票數
   「輸入票數」＝票數立刻（暫計）顯示在前台，這一所仍在開票中，可重複輸入
   「儲存票數」＝這一所開票完成，票數確定 */
(function () {
  'use strict';
  const A = window.A;
  const { esc, fmtInt, fmtPct } = A;
  const view = document.getElementById('view');

  let data = null;
  const filter = { village: '', status: '', q: '' };
  const PAGE = 60; // 一次只畫 60 所，上千個投開票所也不會卡
  let limit = PAGE;
  const BADGE = { pending: '', counting: 'counting', done: 'done' };

  async function load() {
    try {
      data = await A.api('GET', '/count');
      draw();
    } catch (err) {
      view.innerHTML = `<div class="panel"><p class="empty">${esc(err.message)}</p></div>`;
    }
  }

  function visible() {
    const q = filter.q.toLowerCase();
    return data.stations.filter(
      (s) =>
        (!filter.village || s.village === filter.village) &&
        (!filter.status || s.status === filter.status) &&
        (!q || (s.code + s.name + s.village).toLowerCase().includes(q))
    );
  }

  const canEdit = () => data.election.status === 'counting' && !data.autoRunning;

  const castOf = (s) => (s.status === 'pending' ? 0 : s.valid + s.invalidVotes);

  function draw() {
    const st = data.election.status;
    const done = data.stations.filter((s) => s.status === 'done').length;
    const active = data.stations.filter((s) => s.status === 'counting').length;
    const villages = [...new Set(data.stations.map((s) => s.village))];
    const electors = data.stations.reduce((a, s) => a + s.electors, 0);
    const cast = data.stations.reduce((a, s) => a + castOf(s), 0);
    const left = Math.max(0, electors - cast);

    let note = '';
    if (data.autoRunning) note = `<div class="note danger"><b>自動開票進行中，手動輸入已鎖定。</b>${A.can('super', 'manager') ? '要改為手動修改，請到「<a href="/admin/auto">自動開票</a>」按「停止」，目前票數會維持原狀讓您接手。' : '請聯絡資料管理員。'}</div>`;
    else if (st === 'preparing') note = '<div class="note">尚未開始開票。請由資料管理員或超級管理員先到「總覽」按下「開始開票」，才能輸入開票結果。</div>';
    else if (st === 'finished') note = '<div class="note info">選舉已結束，開票結果已鎖定，僅供檢視。</div>';

    view.innerHTML = `${note}
      <div class="kpis sm">
        <div class="kpi"><span>選舉人數合計</span><b>${fmtInt(electors)}</b><small>${data.stations.length} 個投開票所</small></div>
        <div class="kpi"><span>已開出票數</span><b>${fmtInt(cast)}</b><small>占選舉人數 ${electors ? fmtPct(cast / electors, 1) : '—'}</small></div>
        <div class="kpi"><span>剩餘人數</span><b>${fmtInt(left)}</b><small>尚未開出的選舉人</small></div>
        <div class="kpi"><span>開票進度</span><b>${done} / ${data.stations.length}</b><small>開票中 ${active} 所</small></div>
      </div>
      <div class="toolbar">
        <select id="f-village" aria-label="里別"><option value="">所有里</option>${villages.map((v) => `<option${v === filter.village ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
        <select id="f-status" aria-label="狀態">
          <option value="">所有狀態</option>
          ${Object.entries(A.STATION_STATUS).map(([k, v]) => `<option value="${k}"${k === filter.status ? ' selected' : ''}>${v}</option>`).join('')}
        </select>
        <input id="f-q" type="search" placeholder="搜尋代碼或名稱" value="${esc(filter.q)}" autocomplete="off">
      </div>
      <div class="panel only-d"><div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>代碼</th><th>投開票所</th><th>里別</th><th class="r">選舉人數</th><th>狀態</th><th class="r">已開票數</th><th class="r">剩餘人數</th><th>最後輸入</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div></div>
      <div class="slist only-m" id="slist"></div>`;
    view.insertAdjacentHTML('afterbegin', electHtml());
    drawRows();
  }

  /* ── 宣布當選：開票中或結束後，管理人員可以隨時自行宣布 ── */
  function electHtml() {
    if (!A.can('super', 'manager') || data.election.status === 'preparing') return '';
    const winner = data.candidates.find((c) => c.isElected);
    const items = [...data.candidates].sort((a, b) => b.votes - a.votes || a.number - b.number).map((c) => `
      <div class="eitem${c.isElected ? ' on' : ''}" style="--party:${esc(c.partyColor)}">
        <div class="en"><span class="no">${c.number}</span><div><b>${esc(c.name)}</b><small>${esc(c.party)}　${fmtInt(c.votes)} 票${c.rank ? `（第 ${c.rank} 名）` : ''}</small></div></div>
        ${c.isElected ? `${A.seal}<button class="btn btn-sm btn-danger" data-unelect="${c.id}">撤銷</button>` : `<button class="btn btn-sm btn-primary" data-elect="${c.id}">宣布當選</button>`}
      </div>`).join('');
    return `<details class="panel elect-box"${winner ? '' : ''}><summary>宣布當選<span class="muted">　${winner ? `目前已宣布：${esc(winner.name)}` : '尚未宣布'}（可隨時撤銷）</span></summary><div class="elect-grid">${items}</div></details>`;
  }

  async function elect(id, on) {
    const c = data.candidates.find((x) => x.id === id);
    const top = [...data.candidates].sort((a, b) => b.votes - a.votes)[0];
    let msg = on ? `確定宣布「${c.name}」當選？前台會立即蓋上圈選章「卜」。` : `確定撤銷「${c.name}」的當選標示？`;
    if (on && top && top.id !== id) msg += `\n\n注意：目前得票最高的是「${top.name}」，不是「${c.name}」。`;
    if (!(await A.confirm(msg, { title: on ? '宣布當選' : '撤銷當選', okText: on ? '宣布當選' : '撤銷', danger: !on }))) return;
    try {
      await A.api('POST', `/candidates/${id}/elect`, { elected: on });
      A.toast(on ? `已宣布 ${c.name} 當選` : '已撤銷當選', 'ok');
      load();
    } catch (err) { A.fail(err); }
  }

  const leftBadge = (s) => (s.electors > 0 && s.status !== 'pending' && castOf(s) >= s.electors ? ' ' + A.badge('done', '已滿') : '');

  function drawRows() {
    const all = visible();
    const list = all.slice(0, limit);
    const more = all.length > list.length ? `<button class="btn btn-block" data-more>顯示更多（還有 ${all.length - list.length} 所）</button>` : '';
    const ok = canEdit();
    const label = (s) => (s.status === 'done' ? '修改' : s.status === 'counting' ? '繼續輸入' : '輸入');
    document.getElementById('rows').innerHTML = list.length
      ? list
          .map((s) => `<tr>
            <td class="num">${esc(s.code)}</td><td>${esc(s.name)}</td><td>${esc(s.village)}</td>
            <td class="r">${fmtInt(s.electors)}</td><td>${A.badge(BADGE[s.status], A.STATION_STATUS[s.status])}</td>
            <td class="r">${s.status === 'pending' ? '—' : fmtInt(castOf(s))}</td>
            <td class="r">${s.status === 'pending' ? fmtInt(s.electors) : fmtInt(Math.max(0, s.electors - castOf(s)))}${leftBadge(s)}</td>
            <td class="muted">${s.updatedBy ? esc(s.updatedBy) : '—'}</td>
            <td class="acts"><button class="btn btn-sm ${s.status === 'done' ? '' : 'btn-primary'}" data-open="${s.id}" ${ok ? '' : 'disabled'}>${label(s)}</button></td></tr>`)
          .join('')
      : '<tr><td colspan="9" class="empty">沒有符合條件的投開票所</td></tr>';
    if (more) document.getElementById('rows').insertAdjacentHTML('beforeend', `<tr><td colspan="9" class="more-row">${more}</td></tr>`);

    // 手機：每一所精簡成一張卡片（代碼、名稱、已開幾票、剩幾人、輸入按鈕）
    document.getElementById('slist').innerHTML = list.length
      ? list
          .map((s) => {
            const cast = castOf(s);
            const pct = s.electors ? Math.min(100, (cast / s.electors) * 100) : 0;
            return `<article class="sitem">
              <div class="s1"><div><b class="num">${esc(s.code)}</b> ${esc(s.name)}</div>${A.badge(BADGE[s.status], A.STATION_STATUS[s.status])}</div>
              <div class="s2">${esc(s.village)}　選舉人 ${fmtInt(s.electors)}</div>
              <div class="s3"><div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>
                <span>已開 <b>${fmtInt(cast)}</b>　剩 <b>${fmtInt(Math.max(0, s.electors - cast))}</b> 人${leftBadge(s)}</span></div>
              <button class="btn ${s.status === 'done' ? '' : 'btn-primary'}" data-open="${s.id}" ${ok ? '' : 'disabled'}>${label(s)}</button></article>`;
          })
          .join('')
      : '<p class="empty">沒有符合條件的投開票所</p>';
    if (more) document.getElementById('slist').insertAdjacentHTML('beforeend', `<div class="more-row">${more}</div>`);
  }

  /* ── 輸入視窗 ─────────────────────────────── */
  async function openEntry(id) {
    let detail;
    try { detail = await A.api('GET', '/count/' + id); } catch (err) { return A.fail(err); }
    const s = detail.station;
    const cands = data.candidates;
    const isDone = s.status === 'done';

    // cur：目前已經送到前台的票數
    const cur = Object.fromEntries(cands.map((c) => [c.id, detail.votes[c.id] || 0]));
    let curInv = s.invalidVotes || 0;
    let stamp = s.updatedAt;

    const card = (c) => `<label class="ccard" style="--party:${esc(c.partyColor)}">
        <span class="hd"><span class="no">${c.number}</span><span class="nm">${esc(c.name)}<small>${esc(c.party)}</small></span></span>
        <span class="cur">目前已公布 <b data-cur="${c.id}">${fmtInt(cur[c.id])}</b></span>
        <input class="cin" inputmode="numeric" autocomplete="off" data-cid="${c.id}" placeholder="0" aria-label="${esc(c.name)}得票數">
        <span class="after" data-after="${c.id}"></span></label>`;

    const html = `<form class="dlg-form count-form" novalidate>
      <header><div><h2>${esc(s.code)} ${esc(s.name)}</h2><p class="meta">${esc(s.village)}　選舉人數 <b>${fmtInt(s.electors)}</b>　已公布 <b id="m-cast">0</b> 票　剩 <b id="m-left">0</b> 人　${A.badge(BADGE[s.status], A.STATION_STATUS[s.status])}</p></div>
        <button type="button" class="x" data-close aria-label="關閉">×</button></header>
      <div class="dlg-body cbody">
        <div class="cpane">
          <p class="rotate-tip"><svg viewBox="0 0 24 24"><rect x="4" y="7" width="16" height="10" rx="2"/><path d="M12 3v2M12 19v2"/></svg>橫放手機，所有候選人會排在同一個畫面。</p>
          <div class="cgrid">
            ${cands.map(card).join('')}
            <label class="ccard inv"><span class="hd"><span class="no">廢</span><span class="nm">無效票</span></span>
              <span class="cur">目前已公布 <b id="cur-inv">${fmtInt(curInv)}</b></span>
              <input class="cin" inputmode="numeric" autocomplete="off" id="inv" placeholder="0" aria-label="無效票"><span class="after" id="after-inv"></span></label>
          </div>
        </div>
        <div class="cside">
          <div class="cmode">
            <label class="check"><input type="checkbox" id="acc" ${isDone ? 'disabled' : ''}> 累加模式：輸入的數字加到目前票數上</label>
            <span class="muted">目前已公布　有效 <b class="num" id="cv">0</b>　無效 <b class="num" id="ci">0</b>　<span class="left-chip" id="cl">剩 0 人</span></span>
          </div>
          <div class="count-sum">
            <span>有效票<b id="sv">0</b></span><span>無效票<b id="si">0</b></span><span>投票數<b id="sc">0</b></span><span>投票率<b id="sr">0%</b></span><span>剩餘<b id="sl">0</b>人</span>
            <span class="warn" id="warn" hidden></span><span class="okmsg" id="full" hidden>票數剛好等於選舉人數，這一所已滿</span>
          </div>
          <p class="form-error" id="err" hidden></p>
        </div>
      </div>
      <footer class="cfoot">
        <label class="check"><input type="checkbox" id="next" checked> 儲存後開啟下一所</label>
        <span class="spacer"></span>
        ${s.status !== 'pending' ? '<button type="button" class="btn btn-danger" data-st="pending">退回未開票</button>' : ''}
        <button type="button" class="btn" data-close>關閉</button>
        ${isDone ? '' : '<button type="button" class="btn" data-st="counting" id="b-live">輸入票數</button>'}
        <button type="button" class="btn btn-primary" data-st="done" id="b-done">${isDone ? '儲存修改' : '儲存票數'}</button>
        ${isDone ? '' : '<p class="hint">「輸入票數」會讓票數立即顯示在前台（暫計），這一所仍在開票中；「儲存票數」代表這一所開票完成。</p>'}
      </footer></form>`;

    const closed = A.show(html, 'wide');
    const form = A.dialogEl.querySelector('form');
    const cinputs = [...form.querySelectorAll('input.cin[data-cid]')];
    const invInput = form.querySelector('#inv');
    const all = [...cinputs, invInput];
    const acc = form.querySelector('#acc');
    const num = (el) => Number(String(el.value).replace(/[,\s]/g, '')) || 0;

    // 依模式算出「要送出的總票數」：累加模式＝目前 ＋ 輸入；覆蓋模式＝輸入的數字
    function totals() {
      const add = acc.checked;
      const votes = {};
      cinputs.forEach((el) => { votes[el.dataset.cid] = add ? cur[el.dataset.cid] + num(el) : num(el); });
      return { votes, invalid: add ? curInv + num(invInput) : num(invInput) };
    }
    function fillFromCur() {
      cinputs.forEach((el) => { el.value = acc.checked || !cur[el.dataset.cid] ? '' : cur[el.dataset.cid]; });
      invInput.value = acc.checked || !curInv ? '' : curInv;
    }
    function refresh() {
      const t = totals();
      const valid = Object.values(t.votes).reduce((a, b) => a + b, 0);
      const cast = valid + t.invalid;
      form.querySelector('#sv').textContent = fmtInt(valid);
      form.querySelector('#si').textContent = fmtInt(t.invalid);
      form.querySelector('#sc').textContent = fmtInt(cast);
      form.querySelector('#sr').textContent = s.electors ? fmtPct(cast / s.electors) : '—';
      const curValid = Object.values(cur).reduce((a, b) => a + b, 0);
      form.querySelector('#cv').textContent = fmtInt(curValid);
      form.querySelector('#ci').textContent = fmtInt(curInv);
      // 已公布的票數與剩餘人數（目前送到前台的）；輸入中的數字則顯示在下方「剩餘」
      form.querySelector('#m-cast').textContent = fmtInt(curValid + curInv);
      form.querySelector('#m-left').textContent = fmtInt(Math.max(0, s.electors - curValid - curInv));
      form.querySelector('#cl').textContent = `剩 ${fmtInt(Math.max(0, s.electors - curValid - curInv))} 人`;
      form.querySelector('#sl').textContent = fmtInt(Math.max(0, s.electors - cast));
      form.querySelector('#full').hidden = !(s.electors > 0 && cast === s.electors);
      cinputs.forEach((el) => {
        const after = form.querySelector(`[data-after="${el.dataset.cid}"]`);
        after.textContent = acc.checked && num(el) ? `→ 新合計 ${fmtInt(t.votes[el.dataset.cid])}` : '';
        form.querySelector(`[data-cur="${el.dataset.cid}"]`).textContent = fmtInt(cur[el.dataset.cid]);
      });
      form.querySelector('#after-inv').textContent = acc.checked && num(invInput) ? `→ 新合計 ${fmtInt(t.invalid)}` : '';
      form.querySelector('#cur-inv').textContent = fmtInt(curInv);
      const warn = form.querySelector('#warn');
      warn.hidden = !(s.electors && cast > s.electors);
      warn.textContent = `投票數超過選舉人數 ${fmtInt(s.electors)}，請檢查輸入是否正確`;
    }
    acc.addEventListener('change', () => { fillFromCur(); refresh(); });
    form.addEventListener('input', refresh);
    fillFromCur();
    refresh();
    cinputs[0].focus();
    cinputs[0].select();

    // Enter 跳到下一格，最後一格按 Enter 會「輸入票數」；Ctrl／Cmd ＋ Enter 直接「儲存票數」
    form.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) return save('done');
      const i = all.indexOf(e.target);
      if (i > -1 && i < all.length - 1) { all[i + 1].focus(); all[i + 1].select(); } else save(isDone ? 'done' : 'counting');
    });
    form.addEventListener('click', (e) => {
      const b = e.target.closest('[data-st]');
      if (b) save(b.dataset.st);
    });

    const buttons = [...form.querySelectorAll('[data-st]')];
    let busy = false;
    async function save(status) {
      if (busy) return;
      const errBox = form.querySelector('#err');
      errBox.hidden = true;
      if (status === 'pending' && !window.confirm('退回後，這個投開票所的票數會清空，前台也不再計入。確定要退回？')) return;
      busy = true;
      buttons.forEach((b) => (b.disabled = true));
      const t = totals();
      try {
        const r = await A.api('PUT', '/count/' + id, { votes: t.votes, invalid: t.invalid, status, expectedUpdatedAt: stamp });
        stamp = r.station.updatedAt;

        if (status === 'counting') {
          // 已送到前台：維持視窗開啟，方便繼續輸入下一批
          Object.assign(cur, t.votes);
          curInv = t.invalid;
          if (acc.checked) fillFromCur();
          refresh();
          A.toast(`${s.code} 票數已輸入到前台（暫計）`, 'ok');
          busy = false;
          buttons.forEach((b) => (b.disabled = false));
          form.querySelector('#b-live') && form.querySelector('#b-live').blur();
          cinputs[0].focus();
          load();
          return;
        }

        const goNext = form.querySelector('#next').checked && status === 'done';
        A.closeWith(true);
        A.toast(status === 'done' ? `${s.code} 已儲存，開票完成` : `${s.code} 已退回未開票`, 'ok');
        await load();
        if (goNext) {
          const idx = data.stations.findIndex((x) => x.id === id);
          const next = data.stations.slice(idx + 1).concat(data.stations.slice(0, idx)).find((x) => x.status !== 'done');
          if (next) openEntry(next.id);
          else A.toast('所有投開票所皆已完成開票', 'ok');
        }
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
        busy = false;
        buttons.forEach((b) => (b.disabled = false));
      }
    }
    await closed;
  }

  view.addEventListener('input', (e) => {
    if (e.target.id === 'f-q') { filter.q = e.target.value.trim(); limit = PAGE; drawRows(); }
  });
  view.addEventListener('change', (e) => {
    if (e.target.id === 'f-village') filter.village = e.target.value;
    if (e.target.id === 'f-status') filter.status = e.target.value;
    limit = PAGE;
    drawRows();
  });
  view.addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) { limit += PAGE; return drawRows(); }
    const el = e.target.closest('[data-elect]');
    if (el) return elect(el.dataset.elect, true);
    const un = e.target.closest('[data-unelect]');
    if (un) return elect(un.dataset.unelect, false);
    const b = e.target.closest('[data-open]');
    if (b) openEntry(b.dataset.open);
  });

  // 其他人員或自動開票有更新時，清單自動更新（輸入視窗開啟中不重畫，避免打斷輸入）
  window.TEC.Live.on('results', A.throttle(() => { if (!A.dialogEl.open) load(); }, 4000));
  load();
})();
