(function () {
  'use strict';
  const { esc, fmtInt, fmtPct, ELECTION_STATUS } = window.A;
  const view = document.getElementById('view');
  const A = window.A;
  const canManage = A.can('super', 'manager');
  let res = null;
  let viewers = 0;

  function controls(e) {
    if (!canManage) return '';
    if (e.status === 'preparing') return '<button class="btn btn-primary" data-act="start">開始開票</button>';
    if (e.status === 'counting') return '<button class="btn btn-danger" data-act="finish">結束開票</button>';
    return A.can('super') ? '<button class="btn" data-act="reopen">重新開啟開票</button>' : '';
  }

  function draw() {
    if (!res) {
      view.innerHTML = '<div class="panel"><p class="empty">尚未設定目前選舉。' + (A.can('super') ? '請到「選舉設定」建立選舉，或到「匯出與工具」建立示範選舉。' : '請聯絡超級管理員。') + '</p></div>';
      return;
    }
    const e = res.election;
    const p = res.progress;
    const t = res.turnout;
    const sorted = [...res.candidates].sort((a, b) => a.rank - b.rank || a.number - b.number);
    const secured = res.leader && res.leader.secured && !res.candidates.some((c) => c.isElected);

    view.innerHTML = `
      <p class="muted" style="margin-bottom:14px">${esc(e.name)}${e.isDemo ? '（示範資料）' : ''}</p>
      <div class="kpis">
        <div class="kpi"><span>選舉狀態</span>${A.badge(e.status === 'counting' ? 'counting' : e.status === 'finished' ? 'finished' : '', ELECTION_STATUS[e.status])}</div>
        <div class="kpi"><span>開票進度</span><b>${p.done} / ${p.total}</b><small>${fmtPct(p.percent)}，開票中 ${p.counting} 所</small></div>
        <div class="kpi"><span>投票率（已開票所）</span><b>${p.done ? fmtPct(t.rate) : '—'}</b><small>投票數 ${fmtInt(t.cast)}</small></div>
        <div class="kpi"><span>目前線上觀看人數</span><b>${fmtInt(viewers)}</b><small>每 10 秒更新</small></div>
      </div>

      <div class="toolbar">
        ${controls(e)}
        <a class="btn" href="/admin/count">前往開票作業</a>
        <a class="btn" href="/" target="_blank" rel="noopener">檢視前台</a>
      </div>

      ${secured ? `<div class="note info">第一名領先 ${fmtInt(res.leader.lead)} 票，已超過所有未開票所的選舉人數總和，領先者已不可能被追過。${e.status === 'finished' ? '請到「候選人」頁宣布當選。' : '待開票結束後即可宣布當選。'}</div>` : ''}

      <div class="panel">
        <div class="panel-h"><h2>目前得票</h2></div>
        <div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>名次</th><th>號次</th><th>候選人</th><th>推薦政黨</th><th class="r">得票數</th><th class="r">得票率</th><th style="width:22%">占比</th><th>當選</th></tr></thead>
          <tbody>${sorted.map((c) => `<tr>
            <td class="num">${p.done ? c.rank : '—'}</td><td class="num">${c.number}</td><td><b>${esc(c.name)}</b></td>
            <td><i class="dot" style="background:${esc(c.partyColor)}"></i>${esc(c.party)}</td>
            <td class="r big">${fmtInt(c.votes)}</td><td class="r">${fmtPct(c.share)}</td>
            <td><div class="bar"><i style="width:${(c.share * 100).toFixed(1)}%;background:${esc(c.partyColor)}"></i></div></td>
            <td>${c.isElected ? A.badge('red', '當選') : ''}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>
      <p class="muted" style="font-size:13px">只有狀態為「已完成」的投開票所會列入前台公布的數字；本頁與前台使用同一份資料。</p>`;
  }

  async function load() {
    try {
      const o = await A.api('GET', '/overview');
      res = o.results;
      viewers = o.viewers;
      draw();
    } catch (err) { A.fail(err); }
  }

  async function setStatus(status, message, opts) {
    if (!(await A.confirm(message, opts))) return;
    try {
      await A.api('POST', `/elections/${res.election.id}/status`, { status });
      A.toast('已更新選舉狀態', 'ok');
      load();
    } catch (err) { A.fail(err); }
  }

  view.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (!act || !res) return;
    const left = res.progress.total - res.progress.done;
    if (act.dataset.act === 'start') setStatus('counting', '確定開始開票？開始後即可在「開票作業」輸入各投開票所結果。', { title: '開始開票', okText: '開始開票' });
    if (act.dataset.act === 'finish') {
      setStatus('finished', left > 0 ? `仍有 ${left} 個投開票所尚未完成開票，確定要結束開票嗎？結束後將無法再修改開票結果。` : '所有投開票所皆已完成。確定結束開票？結束後將無法再修改開票結果。', { title: '結束開票', okText: '結束開票', danger: true });
    }
    if (act.dataset.act === 'reopen') setStatus('counting', '重新開啟後，已宣布的當選標示會被清除，需重新宣布。確定要重新開啟？', { title: '重新開啟開票', okText: '重新開啟', danger: true });
  });

  window.TEC.Live.on('results', load);
  setInterval(load, 10000);
  load();
})();
