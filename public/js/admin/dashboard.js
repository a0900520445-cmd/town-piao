(function () {
  'use strict';
  const A = window.A;
  const { esc, fmtInt, fmtPct } = A;
  const view = document.getElementById('view');
  const canManage = A.can('super', 'manager');
  let res = null;
  let viewers = 0;
  let auto = null; // { running, plan, serverNow }
  let offset = 0;

  const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const EDIT = icon('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>');
  const ZAP = icon('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>');

  function controls(e) {
    if (!canManage) return '';
    if (e.status === 'preparing') return '<button class="btn btn-primary" data-act="start">開始開票</button>';
    if (e.status === 'counting') return '<button class="btn btn-danger" data-act="finish">結束開票</button>';
    return A.can('super') ? '<button class="btn" data-act="reopen">重新開啟開票</button>' : '';
  }

  const autoLeft = () => {
    if (!auto || !auto.running || !auto.plan) return '';
    const s = Math.max(0, Math.ceil((Date.parse(auto.plan.endsAt) - (Date.now() + offset)) / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };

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
    const running = auto && auto.running;
    const canElect = canManage && e.status !== 'preparing';

    view.innerHTML = `
      <p class="muted" style="margin-bottom:14px">${esc(e.name)}${e.isDemo ? '（示範資料）' : ''}</p>
      <div class="kpis">
        <div class="kpi"><span>選舉狀態</span>${A.badge(e.status === 'counting' ? 'counting' : e.status === 'finished' ? 'finished' : '', A.ELECTION_STATUS[e.status])}</div>
        <div class="kpi"><span>開票進度</span><b>${p.done} / ${p.total}</b><small>${fmtPct(p.percent)}，開票中 ${p.counting} 所</small></div>
        <div class="kpi"><span>投票率（已完成的投開票所）</span><b>${p.done ? fmtPct(t.rate) : '—'}</b><small>已開 ${fmtInt(t.cast)} 票，剩 ${fmtInt(Math.max(0, t.electors - t.cast))} 人</small></div>
        <div class="kpi"><span>目前線上觀看人數</span><b>${fmtInt(viewers)}</b><small>每 10 秒更新</small></div>
      </div>

      <div class="modes">
        <a class="mode" href="/admin/count"><span class="ic">${EDIT}</span><div><b>手動開票</b><span>逐所輸入票數。按「輸入票數」立即顯示在前台，按「儲存票數」完成該所</span></div></a>
        ${canManage ? `<a class="mode auto${running ? ' on' : ''}" href="/admin/auto"><span class="ic">${ZAP}</span><div><b>自動開票${running ? '（進行中）' : ''}</b><span>${running ? `剩餘時間 <b id="autoLeft" style="display:inline;color:var(--red)">${autoLeft()}</b>，點此查看或停止` : '設定最終票數與時間，系統自動、忽快忽慢地加票'}</span></div></a>` : ''}
      </div>

      <div class="toolbar">
        ${controls(e)}
        <a class="btn" href="/" target="_blank" rel="noopener">檢視前台</a>
      </div>

      ${secured ? `<div class="note info">第一名領先 ${fmtInt(res.leader.lead)} 票，已超過所有尚可能增加的票數，領先者已不可能被追過。${canManage ? '可以在下方自行宣布當選。' : ''}</div>` : ''}

      <div class="panel">
        <div class="panel-h"><h2>目前得票</h2>${p.counting ? '<span class="badge counting">含開票中的暫計票數</span>' : ''}</div>
        <div class="tbl-wrap"><table class="tbl cards">
          <thead><tr><th>名次</th><th>號次</th><th>候選人</th><th>推薦政黨</th><th class="r">得票數</th><th class="r">得票率</th><th style="width:20%">占比</th><th>當選</th>${canElect ? '<th></th>' : ''}</tr></thead>
          <tbody>${sorted.map((c) => `<tr>
            <td class="num">${t.valid ? c.rank : '—'}</td><td class="num">${c.number}</td><td><b>${esc(c.name)}</b></td>
            <td><i class="dot" style="background:${esc(c.partyColor)}"></i>${esc(c.party)}</td>
            <td class="r big">${fmtInt(c.votes)}</td><td class="r">${fmtPct(c.share)}</td>
            <td><div class="bar"><i style="width:${(c.share * 100).toFixed(1)}%;background:${esc(c.partyColor)}"></i></div></td>
            <td>${c.isElected ? A.seal : ''}</td>
            ${canElect ? `<td class="acts">${c.isElected ? `<button class="btn btn-sm btn-danger" data-unelect="${c.id}">撤銷當選</button>` : `<button class="btn btn-sm btn-primary" data-elect="${c.id}">宣布當選</button>`}</td>` : ''}</tr>`).join('')}</tbody>
        </table></div>
      </div>
      <p class="muted" style="font-size:13px">「輸入票數」的暫計票數與「已完成」的票數都會顯示在前台；本頁與前台使用同一份資料。</p>`;
  }

  async function load() {
    try {
      const o = await A.api('GET', '/overview');
      res = o.results;
      viewers = o.viewers;
      if (canManage) {
        try {
          auto = await A.api('GET', '/auto');
          offset = Date.parse(auto.serverNow) - Date.now();
        } catch { auto = null; }
      }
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

  async function elect(id, on) {
    const c = res.candidates.find((x) => x.id === id);
    const top = [...res.candidates].sort((a, b) => b.votes - a.votes)[0];
    let msg = on ? `確定宣布「${c.name}」當選？前台會立即蓋上圈選章「卜」。` : `確定撤銷「${c.name}」的當選標示？`;
    if (on && top && top.id !== id) msg += `\n\n注意：目前得票最高的是「${top.name}」，不是「${c.name}」。`;
    if (on && res.election.status === 'counting') msg += '\n\n開票尚未結束，仍可隨時撤銷。';
    if (!(await A.confirm(msg, { title: on ? '宣布當選' : '撤銷當選', okText: on ? '宣布當選' : '撤銷', danger: !on }))) return;
    try {
      await A.api('POST', `/candidates/${id}/elect`, { elected: on });
      A.toast(on ? `已宣布 ${c.name} 當選` : '已撤銷當選', 'ok');
      load();
    } catch (err) { A.fail(err); }
  }

  view.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !res) return;
    if (b.dataset.elect) return elect(b.dataset.elect, true);
    if (b.dataset.unelect) return elect(b.dataset.unelect, false);
    const left = res.progress.total - res.progress.done;
    if (b.dataset.act === 'start') setStatus('counting', '確定開始開票？開始後即可在「開票作業」輸入各投開票所結果。', { title: '開始開票', okText: '開始開票' });
    if (b.dataset.act === 'finish') {
      setStatus('finished', left > 0 ? `仍有 ${left} 個投開票所尚未完成開票，確定要結束開票嗎？結束後將無法再修改開票結果。` : '所有投開票所皆已完成。確定結束開票？結束後將無法再修改開票結果。', { title: '結束開票', okText: '結束開票', danger: true });
    }
    if (b.dataset.act === 'reopen') setStatus('counting', '重新開啟後，已宣布的當選標示會被清除，需重新宣布。確定要重新開啟？', { title: '重新開啟開票', okText: '重新開啟', danger: true });
  });

  window.TEC.Live.on('results', A.throttle(load, 3000));
  setInterval(load, 10000);
  setInterval(() => { const el = document.getElementById('autoLeft'); if (el) el.textContent = autoLeft(); }, 1000);
  load();
})();
