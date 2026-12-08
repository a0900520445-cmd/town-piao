/* 各里開票明細
   各里彙整一次載入（資料量小）；點開某個里時，才另外載入那個里的投開票所明細，
   所以即使有上千個投開票所，頁面也不會變慢。 */
(function () {
  'use strict';
  const { Live, fmtInt, fmtPct, esc } = window.TEC;
  const $ = (id) => document.getElementById(id);
  const STATUS = { pending: '未開票', counting: '開票中', done: '已完成' };

  let villages = [];
  const open = new Set(); // 已展開的里（桌機表格與手機卡片共用）
  const details = new Map(); // 里名 -> 投開票所明細
  const loading = new Set();
  let query = '';
  let hits = new Set(); // 搜尋投開票所代碼或名稱時，符合的里

  async function loadDetail(name, quiet) {
    if (loading.has(name)) return;
    loading.add(name);
    try {
      const res = await fetch('/api/villages/' + encodeURIComponent(name), { cache: 'no-store' });
      if (res.ok) details.set(name, (await res.json()).stations);
    } catch { /* 下次更新時重試 */ }
    loading.delete(name);
    if (!quiet) render();
  }

  function toggle(name) {
    if (open.has(name)) open.delete(name);
    else { open.add(name); if (!details.has(name)) loadDetail(name); }
    render();
  }

  /* ── 桌機：表格 ──────────────────────────── */
  function head(cands) {
    const cols = cands.map((c) => `<th><i style="background:${esc(c.partyColor)}"></i>${c.number} ${esc(c.name)}</th>`).join('');
    $('vt-head').innerHTML = `<tr><th>里別</th><th>開票所<small>已開／總數</small></th><th>選舉人數</th>${cols}<th>有效票</th><th>無效票</th><th>投票率</th></tr>`;
  }

  function voteCells(cands, votes, valid, leaderId, started) {
    return cands
      .map((c) => {
        if (!started) return '<td>—</td>';
        const lead = leaderId === c.id && valid > 0;
        return `<td${lead ? ` class="lead" style="--party:${esc(c.partyColor)}"` : ''}>${fmtInt(votes[c.id] || 0)}</td>`;
      })
      .join('');
  }

  function stationRows(v, cands) {
    const list = details.get(v.name);
    if (!list) return `<tr class="s"><td colspan="${cands.length + 6}" class="loading">載入投開票所明細中…</td></tr>`;
    return list
      .map((s) => {
        const counted = s.votes !== null; // 已完成或開票中（暫計）都顯示票數
        let leaderId = null, best = 0;
        if (counted) for (const [id, n] of Object.entries(s.votes)) if (n > best) { best = n; leaderId = id; }
        const cast = counted ? s.valid + s.invalid : 0;
        const final = s.status === 'done';
        return `<tr class="s"><td>${esc(s.code)} ${esc(s.name)} <span class="st ${s.status}">${STATUS[s.status]}</span></td>
          <td></td><td>${fmtInt(s.electors)}</td>
          ${voteCells(cands, s.votes || {}, s.valid, leaderId, counted)}
          <td>${counted ? fmtInt(s.valid) : '—'}</td><td>${counted ? fmtInt(s.invalid) : '—'}</td>
          <td>${final && s.electors ? fmtPct(cast / s.electors) : '—'}</td></tr>`;
      })
      .join('');
  }

  function villageRow(v, cands) {
    const started = v.doneCount > 0 || v.valid > 0;
    const isOpen = open.has(v.name);
    return `<tr class="v${isOpen ? ' open' : ''}" data-v="${esc(v.name)}" tabindex="0" aria-expanded="${isOpen}">
      <td><span class="vname">${esc(v.name)}</span></td>
      <td>${v.doneCount}／${v.stationCount}</td>
      <td>${fmtInt(v.electors)}</td>
      ${voteCells(cands, v.votes, v.valid, v.leaderId, started)}
      <td>${started ? fmtInt(v.valid) : '—'}</td>
      <td>${started ? fmtInt(v.invalid) : '—'}</td>
      <td>${started && v.doneCount ? fmtPct(v.turnout) : '—'}</td></tr>${isOpen ? stationRows(v, cands) : ''}`;
  }

  /* ── 手機：每個里一張卡片 ────────────────── */
  function vcard(v, cands) {
    const started = v.doneCount > 0 || v.valid > 0;
    const sorted = [...cands].sort((a, b) => (v.votes[b.id] || 0) - (v.votes[a.id] || 0) || a.number - b.number);
    const rows = sorted
      .map((c) => {
        const n = v.votes[c.id] || 0;
        const share = v.valid ? n / v.valid : 0;
        return `<li style="--party:${esc(c.partyColor)}" class="${started && v.leaderId === c.id ? 'lead' : ''}"><span class="nm"><i></i>${esc(c.name)}</span>
          <span class="b"><i style="width:${(share * 100).toFixed(1)}%"></i></span><b>${started ? fmtInt(n) : '—'}</b></li>`;
      })
      .join('');
    const isOpen = open.has(v.name);
    const names = new Map(cands.map((c) => [c.id, c.name]));
    let stations = '';
    if (isOpen) {
      const list = details.get(v.name);
      stations = !list
        ? '<div class="vc-st"><p class="loading">載入投開票所明細中…</p></div>'
        : `<div class="vc-st">${list
            .map((s) => {
              const counted = s.votes !== null;
              let leader = null, best = 0;
              if (counted) for (const [id, n] of Object.entries(s.votes)) if (n > best) { best = n; leader = id; }
              return `<div class="vcs"><div class="t"><span><b>${esc(s.code)}</b> ${esc(s.name)}</span><span class="st ${s.status}">${STATUS[s.status]}</span></div>
                <div class="v">${counted ? `最高票 <b>${esc(names.get(leader) || '—')}</b> ${fmtInt(best)} 票　有效 ${fmtInt(s.valid)}　無效 ${fmtInt(s.invalid)}` : `選舉人 ${fmtInt(s.electors)}，尚未開票`}</div></div>`;
            })
            .join('')}</div>`;
    }
    return `<article class="vcard"><div class="vcard-h" role="heading" aria-level="3"><div><h3>${esc(v.name)}</h3><small>開票所 ${v.doneCount}／${v.stationCount}　選舉人 ${fmtInt(v.electors)}${started && v.doneCount ? `　投票率 ${fmtPct(v.turnout)}` : ''}</small></div></div>
      <ul class="vc-rows">${rows}</ul>
      <button class="vc-more" data-vc="${esc(v.name)}" aria-expanded="${isOpen}">${isOpen ? '收起各投開票所' : `展開 ${v.stationCount} 個投開票所`}</button>${stations}</article>`;
  }

  const matches = (v) => !query || v.name.toLowerCase().includes(query.toLowerCase()) || hits.has(v.name);

  function render() {
    const res = Live.latest;
    if (!res) return;
    const cands = [...res.candidates].sort((a, b) => a.number - b.number);
    head(cands);

    const shown = villages.filter(matches);
    $('v-count').textContent = `共 ${villages.length} 個里，顯示 ${shown.length} 個`;
    $('vt-body').innerHTML = shown.length
      ? shown.map((v) => villageRow(v, cands)).join('')
      : `<tr><td class="loading" colspan="${cands.length + 6}">找不到符合的里別或投開票所</td></tr>`;
    $('vcards').innerHTML = shown.length ? shown.map((v) => vcard(v, cands)).join('') : '<p class="loading">找不到符合的里別或投開票所</p>';

    const t = res.turnout;
    const started = res.turnout.valid > 0;
    $('vt-foot').innerHTML = `<tr><td>合計</td><td>${res.progress.done}／${res.progress.total}</td><td>${fmtInt(t.electors)}</td>
      ${cands.map((c) => `<td>${started ? fmtInt(c.votes) : '—'}</td>`).join('')}
      <td>${started ? fmtInt(t.valid) : '—'}</td><td>${started ? fmtInt(t.invalid) : '—'}</td><td>${res.progress.done ? fmtPct(t.rate) : '—'}</td></tr>`;
  }

  async function load() {
    try {
      const res = await fetch('/api/villages', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      villages = (await res.json()).villages;
      render();
      // 已展開的里，明細一起更新（只更新展開的，不會一次抓全部）
      await Promise.all([...open].map((name) => loadDetail(name, true)));
      render();
    } catch {
      $('vt-body').innerHTML = '<tr><td class="loading">資料載入失敗，稍後會自動重試</td></tr>';
    }
  }

  /* ── 事件 ────────────────────────────────── */
  $('vt-body').addEventListener('click', (e) => {
    const tr = e.target.closest('tr.v');
    if (tr) toggle(tr.dataset.v);
  });
  $('vt-body').addEventListener('keydown', (e) => {
    const tr = e.target.closest('tr.v');
    if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(tr.dataset.v); }
  });
  $('vcards').addEventListener('click', (e) => {
    const b = e.target.closest('[data-vc]');
    if (b) toggle(b.dataset.vc);
  });

  // 搜尋：里別直接比對；投開票所代碼或名稱交給伺服器搜尋，符合的里會自動展開
  let searchTimer = null;
  $('q').addEventListener('input', (e) => {
    query = e.target.value.trim();
    render();
    clearTimeout(searchTimer);
    if (!query) { hits = new Set(); return render(); }
    searchTimer = setTimeout(async () => {
      try {
        const list = await (await fetch('/api/stations?q=' + encodeURIComponent(query), { cache: 'no-store' })).json();
        hits = new Set(list.map((s) => s.village));
        [...hits].slice(0, 5).forEach((name) => { open.add(name); if (!details.has(name)) loadDetail(name, true); });
        render();
      } catch { /* 略過 */ }
    }, 250);
  });

  let timer = null;
  Live.on('results', () => { clearTimeout(timer); timer = setTimeout(load, 1200); });
  load();
})();
