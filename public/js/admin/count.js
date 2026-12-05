/* 開票作業：輸入各投開票所得票數 */
(function () {
  'use strict';
  const A = window.A;
  const { esc, fmtInt, fmtPct } = A;
  const view = document.getElementById('view');

  let data = null;
  const filter = { village: '', status: '', q: '' };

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

  function draw() {
    const st = data.election.status;
    const done = data.stations.filter((s) => s.status === 'done').length;
    const villages = [...new Set(data.stations.map((s) => s.village))];
    const canEdit = st === 'counting';

    const note =
      st === 'preparing'
        ? '<div class="note">尚未開始開票。請由資料管理員或超級管理員先到「總覽」按下「開始開票」，才能輸入開票結果。</div>'
        : st === 'finished'
          ? '<div class="note info">選舉已結束，開票結果已鎖定，僅供檢視。</div>'
          : '';

    view.innerHTML = `${note}
      <div class="toolbar">
        <select id="f-village" aria-label="里別"><option value="">所有里</option>${villages.map((v) => `<option${v === filter.village ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
        <select id="f-status" aria-label="狀態">
          <option value="">所有狀態</option>
          ${Object.entries(A.STATION_STATUS).map(([k, v]) => `<option value="${k}"${k === filter.status ? ' selected' : ''}>${v}</option>`).join('')}
        </select>
        <input id="f-q" type="search" placeholder="搜尋代碼或名稱" value="${esc(filter.q)}" autocomplete="off">
        <span class="grow"></span>
        <span class="muted">已完成 <b class="num">${done}</b> / ${data.stations.length} 所</span>
      </div>
      <div class="panel"><div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>代碼</th><th>投開票所</th><th>里別</th><th class="r">選舉人數</th><th>狀態</th><th class="r">有效票</th><th class="r">無效票</th><th>最後輸入</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div></div>`;
    drawRows(canEdit);
  }

  function drawRows(canEdit) {
    const list = visible();
    document.getElementById('rows').innerHTML = list.length
      ? list
          .map((s) => `<tr>
            <td class="num">${esc(s.code)}</td><td>${esc(s.name)}</td><td>${esc(s.village)}</td>
            <td class="r">${fmtInt(s.electors)}</td><td>${A.badge(BADGE[s.status], A.STATION_STATUS[s.status])}</td>
            <td class="r">${s.status === 'pending' && !s.valid ? '—' : fmtInt(s.valid)}</td>
            <td class="r">${s.status === 'pending' && !s.invalidVotes ? '—' : fmtInt(s.invalidVotes)}</td>
            <td class="muted">${s.updatedBy ? esc(s.updatedBy) : '—'}</td>
            <td class="acts"><button class="btn btn-sm ${s.status === 'done' ? '' : 'btn-primary'}" data-open="${s.id}" ${canEdit ? '' : 'disabled'}>${s.status === 'done' ? '修改' : '輸入'}</button></td></tr>`)
          .join('')
      : '<tr><td colspan="9" class="empty">沒有符合條件的投開票所</td></tr>';
  }

  /* ── 輸入視窗 ─────────────────────────────── */
  async function openEntry(id) {
    let detail;
    try { detail = await A.api('GET', '/count/' + id); } catch (err) { return A.fail(err); }
    const s = detail.station;
    const cands = data.candidates;

    const html = `<form class="dlg-form" novalidate>
      <header><h2>${esc(s.code)} ${esc(s.name)}</h2><button type="button" class="x" data-close aria-label="關閉">×</button></header>
      <div class="dlg-body">
        <p class="muted" style="margin-bottom:12px">${esc(s.village)}，選舉人數 <b class="num">${fmtInt(s.electors)}</b>　${A.badge(BADGE[s.status], A.STATION_STATUS[s.status])}</p>
        <div class="count-grid">
          ${cands.map((c) => `<label class="cnt"><span class="no">${c.number}</span>
            <span class="nm">${esc(c.name)}<small><i class="dot" style="background:${esc(c.partyColor)}"></i>${esc(c.party)}</small></span>
            <input inputmode="numeric" autocomplete="off" data-cid="${c.id}" value="${detail.votes[c.id] ?? ''}" placeholder="0" aria-label="${esc(c.name)}得票數"></label>`).join('')}
          <label class="cnt inv"><span class="no">廢</span><span class="nm">無效票</span>
            <input inputmode="numeric" autocomplete="off" id="inv" value="${s.invalidVotes || ''}" placeholder="0" aria-label="無效票"></label>
        </div>
        <div class="count-sum">
          <span>有效票<b id="sv">0</b></span><span>無效票<b id="si">0</b></span><span>投票數<b id="sc">0</b></span><span>投票率<b id="sr">0%</b></span>
          <span class="warn" id="warn" hidden></span>
        </div>
        <p class="form-error" id="err" hidden></p>
      </div>
      <footer>
        <label class="check"><input type="checkbox" id="next" checked> 完成後開啟下一所</label>
        <span class="spacer"></span>
        ${s.status !== 'pending' ? '<button type="button" class="btn btn-danger" data-st="pending">退回未開票</button>' : ''}
        <button type="button" class="btn" data-close>取消</button>
        ${s.status === 'done' ? '' : '<button type="button" class="btn" data-st="counting">暫存</button>'}
        <button type="button" class="btn btn-primary" data-st="done">${s.status === 'done' ? '儲存修改' : '確認開票完成'}</button>
      </footer></form>`;

    const closed = A.show(html, 'wide');
    const form = A.dialogEl.querySelector('form');
    const inputs = [...form.querySelectorAll('input[inputmode]')];
    const num = (el) => Number(String(el.value).replace(/[,\s]/g, '')) || 0;

    function recalc() {
      const valid = inputs.slice(0, -1).reduce((a, el) => a + num(el), 0);
      const inv = num(inputs[inputs.length - 1]);
      const cast = valid + inv;
      form.querySelector('#sv').textContent = fmtInt(valid);
      form.querySelector('#si').textContent = fmtInt(inv);
      form.querySelector('#sc').textContent = fmtInt(cast);
      form.querySelector('#sr').textContent = s.electors ? fmtPct(cast / s.electors) : '—';
      const warn = form.querySelector('#warn');
      warn.hidden = !(s.electors && cast > s.electors);
      warn.textContent = `投票數超過選舉人數 ${fmtInt(s.electors)}，請檢查輸入是否正確`;
    }
    form.addEventListener('input', recalc);
    recalc();
    inputs[0].focus();
    inputs[0].select();

    // Enter 跳到下一格；Ctrl／Cmd + Enter 直接送出「開票完成」
    form.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) return save('done');
      const i = inputs.indexOf(e.target);
      if (i > -1 && i < inputs.length - 1) { inputs[i + 1].focus(); inputs[i + 1].select(); } else save('done');
    });
    form.addEventListener('click', (e) => {
      const b = e.target.closest('[data-st]');
      if (b) save(b.dataset.st);
    });

    let busy = false;
    async function save(status) {
      if (busy) return;
      const errBox = form.querySelector('#err');
      errBox.hidden = true;
      if (status === 'pending' && !(await confirmReturn())) return;
      busy = true;
      const votes = {};
      inputs.slice(0, -1).forEach((el) => (votes[el.dataset.cid] = num(el)));
      try {
        await A.api('PUT', '/count/' + id, { votes, invalid: num(inputs[inputs.length - 1]), status, expectedUpdatedAt: s.updatedAt });
        const goNext = form.querySelector('#next').checked && status === 'done';
        A.closeWith(true);
        A.toast(status === 'done' ? `${s.code} 已完成開票` : status === 'pending' ? `${s.code} 已退回未開票` : `${s.code} 已暫存`, 'ok');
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
      }
    }
    function confirmReturn() {
      return Promise.resolve(window.confirm('退回後，這個投開票所的票數不會再列入前台公布的結果。確定要退回？'));
    }
    await closed;
  }

  view.addEventListener('input', (e) => {
    if (e.target.id === 'f-q') { filter.q = e.target.value.trim(); drawRows(data.election.status === 'counting'); }
  });
  view.addEventListener('change', (e) => {
    if (e.target.id === 'f-village') filter.village = e.target.value;
    if (e.target.id === 'f-status') filter.status = e.target.value;
    drawRows(data.election.status === 'counting');
  });
  view.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (b) openEntry(b.dataset.open);
  });

  // 其他人員完成開票時，清單自動更新（輸入視窗開啟中不重畫，避免打斷輸入）
  window.TEC.Live.on('results', A.debounce(() => { if (!A.dialogEl.open) load(); }, 500));
  load();
})();
