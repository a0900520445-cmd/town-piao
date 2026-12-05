/* 候選人個人頁：得票與各里表現 */
(function () {
  'use strict';
  const { Live, fmtInt, fmtPct, esc, animateNumber } = window.TEC;
  const $ = (id) => document.getElementById(id);
  const id = document.querySelector('[data-candidate]').dataset.candidate;

  function paintTotals(res) {
    const c = res.candidates.find((x) => x.id === id);
    if (!c) return;
    const started = res.election.status !== 'preparing' && res.progress.done > 0;
    if (started) {
      animateNumber($('c-votes'), c.votes);
      animateNumber($('c-share'), c.share, { format: (x) => fmtPct(x), integer: false });
      $('c-rank').textContent = `第 ${c.rank} 名`;
    } else {
      $('c-votes').textContent = $('c-share').textContent = $('c-rank').textContent = '—';
    }
    $('c-stamp').hidden = !c.isElected;
  }

  let villages = [];
  function paintVillages() {
    const res = Live.latest;
    const c = res && res.candidates.find((x) => x.id === id);
    if (!c) return;
    $('c-villages').innerHTML =
      villages
        .map((v) => {
          const started = v.doneCount > 0 && v.valid > 0;
          const n = v.votes[id] || 0;
          const share = started ? n / v.valid : 0;
          return `<div class="vrow${started && v.leaderId === id ? ' win' : ''}" style="--party:${esc(c.partyColor)}">
            <span>${esc(v.name)}</span>
            <span class="vbar"><i style="width:${(share * 100).toFixed(1)}%"></i></span>
            <span>${started ? fmtInt(n) + ' 票' : '尚未開出'}</span>
            <span>${started ? fmtPct(share) : ''}</span></div>`;
        })
        .join('') || '<p class="loading">尚無資料</p>';
  }

  async function load() {
    try {
      const res = await fetch('/api/villages', { cache: 'no-store' });
      villages = (await res.json()).villages;
      paintVillages();
    } catch { /* 下次更新時重試 */ }
  }

  Live.on('results', (res) => { paintTotals(res); load(); });
  paintTotals(Live.latest);
  load();
})();
