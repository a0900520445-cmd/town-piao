/* 各里開票明細 */
(function () {
  'use strict';
  const { Live, fmtInt, fmtPct, esc } = window.TEC;
  const $ = (id) => document.getElementById(id);

  let villages = [];
  const open = new Set();
  let query = '';

  const STATUS = { pending: '未開票', counting: '開票中', done: '已完成' };

  function head(cands) {
    const cols = cands
      .map((c) => `<th><i style="background:${esc(c.partyColor)}"></i>${c.number} ${esc(c.name)}</th>`)
      .join('');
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

  function villageRow(v, cands) {
    const started = v.doneCount > 0;
    const isOpen = open.has(v.name);
    let html = `<tr class="v${isOpen ? ' open' : ''}" data-v="${esc(v.name)}" tabindex="0" aria-expanded="${isOpen}">
      <td><span class="vname">${esc(v.name)}</span></td>
      <td>${v.doneCount}／${v.stationCount}</td>
      <td>${fmtInt(v.electors)}</td>
      ${voteCells(cands, v.votes, v.valid, v.leaderId, started)}
      <td>${started ? fmtInt(v.valid) : '—'}</td>
      <td>${started ? fmtInt(v.invalid) : '—'}</td>
      <td>${started ? fmtPct(v.turnout) : '—'}</td></tr>`;

    if (isOpen) {
      v.stations.forEach((s) => {
        const done = s.status === 'done';
        let leaderId = null, best = 0;
        if (done) for (const [id, n] of Object.entries(s.votes)) if (n > best) { best = n; leaderId = id; }
        const cast = done ? s.valid + s.invalid : 0;
        html += `<tr class="s"><td>${esc(s.code)} ${esc(s.name)} <span class="st ${s.status}">${STATUS[s.status]}</span></td>
          <td></td><td>${fmtInt(s.electors)}</td>
          ${voteCells(cands, s.votes || {}, s.valid, leaderId, done)}
          <td>${done ? fmtInt(s.valid) : '—'}</td><td>${done ? fmtInt(s.invalid) : '—'}</td>
          <td>${done && s.electors ? fmtPct(cast / s.electors) : '—'}</td></tr>`;
      });
    }
    return html;
  }

  function matches(v) {
    if (!query) return true;
    const q = query.toLowerCase();
    return v.name.toLowerCase().includes(q) || v.stations.some((s) => (s.name + s.code).toLowerCase().includes(q));
  }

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

    const t = res.turnout;
    const started = res.progress.done > 0;
    $('vt-foot').innerHTML = `<tr><td>合計</td><td>${res.progress.done}／${res.progress.total}</td><td>${fmtInt(t.electors)}</td>
      ${cands.map((c) => `<td>${started ? fmtInt(c.votes) : '—'}</td>`).join('')}
      <td>${started ? fmtInt(t.valid) : '—'}</td><td>${started ? fmtInt(t.invalid) : '—'}</td><td>${started ? fmtPct(t.rate) : '—'}</td></tr>`;
  }

  async function load() {
    try {
      const res = await fetch('/api/villages', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      villages = (await res.json()).villages;
      render();
    } catch {
      $('vt-body').innerHTML = '<tr><td class="loading">資料載入失敗，稍後會自動重試</td></tr>';
    }
  }

  const toggle = (name) => {
    open.has(name) ? open.delete(name) : open.add(name);
    render();
  };
  $('vt-body').addEventListener('click', (e) => {
    const tr = e.target.closest('tr.v');
    if (tr) toggle(tr.dataset.v);
  });
  $('vt-body').addEventListener('keydown', (e) => {
    const tr = e.target.closest('tr.v');
    if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(tr.dataset.v); }
  });
  $('q').addEventListener('input', (e) => {
    query = e.target.value.trim();
    if (query) villages.filter(matches).forEach((v) => { if (v.stations.some((s) => (s.name + s.code).toLowerCase().includes(query.toLowerCase()))) open.add(v.name); });
    render();
  });

  let timer = null;
  Live.on('results', () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  load();
})();
