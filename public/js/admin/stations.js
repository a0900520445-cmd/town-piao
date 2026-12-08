(function () {
  'use strict';
  const A = window.A;
  const { esc, fmtInt, fmtPct } = A;
  const view = document.getElementById('view');
  const top = document.getElementById('top-actions');
  let data = null;
  let q = '';
  const PAGE = 100; // 一次畫 100 所，1980 所也不會卡
  let limit = PAGE;

  const total = () => data.election.totalElectors;
  const allocated = () => data.allocated;
  const locked = () => data.election.status === 'finished';

  const FIELDS = [
    { name: 'code', label: '代碼', required: true, maxlength: 12, hint: '同一個選舉內不可重複，例如 0001' },
    { name: 'name', label: '投開票所名稱', required: true, maxlength: 60, placeholder: '例：青嵐國小第1投開票所' },
    { name: 'village', label: '里別', required: true, maxlength: 30, placeholder: '例：中山里' },
    { name: 'electors', label: '選舉人數', type: 'number', required: true, min: 0, default: 0 },
  ];

  async function load() {
    try {
      data = await A.api('GET', '/stations');
      draw();
    } catch (err) {
      view.innerHTML = `<div class="panel"><p class="empty">${esc(err.message)}</p></div>`;
    }
  }

  /* ── 選舉人數分配概況 ─────────────────────── */
  function allocHtml() {
    const t = total();
    const a = allocated();
    const btns = locked() ? '' : `<button class="btn" id="set-total">設定總人數</button><button class="btn btn-primary" id="distribute">自動分配</button>`;
    if (t <= 0) {
      return `<div class="note">尚未設定總選舉人數，目前各投開票所合計 <b>${fmtInt(a)}</b> 人，輸入時不設上限。
        ${locked() ? '' : `<span class="inline-btns"><button class="btn btn-sm" id="set-total">設定總選舉人數</button><button class="btn btn-sm" id="sync">以合計 ${fmtInt(a)} 人設為總人數</button></span>`}</div>`;
    }
    const rem = t - a;
    const state = rem === 0 ? A.badge('done', '已滿') : rem > 0 ? A.badge('counting', `尚餘 ${fmtInt(rem)} 人`) : A.badge('red', `超出 ${fmtInt(-rem)} 人`);
    return `<div class="panel alloc"><div class="alloc-in">
      <div class="alloc-stats">
        <div><span>總選舉人數</span><b>${fmtInt(t)}</b></div>
        <div><span>已分配到各投開票所</span><b>${fmtInt(a)}</b></div>
        <div><span>剩餘可分配</span><b class="${rem === 0 ? 'ok' : rem < 0 ? 'bad' : ''}">${fmtInt(Math.max(0, rem))}</b></div>
        <div class="st">${state}</div>
      </div>
      <div class="alloc-bar"><div class="bar lg"><i class="${rem < 0 ? 'bad' : rem === 0 ? 'ok' : ''}" style="width:${Math.min(100, (a / t) * 100).toFixed(1)}%"></i></div><small>已分配 ${fmtPct(a / t, 1)}</small></div>
      <div class="alloc-btns">${btns}</div></div></div>`;
  }

  function draw() {
    top.innerHTML = locked() ? '' : '<button class="btn" id="import">批次匯入</button><button class="btn btn-primary" id="add">新增投開票所</button>';
    view.innerHTML = `${allocHtml()}
      <div class="toolbar"><input id="q" type="search" placeholder="搜尋代碼、名稱或里別" value="${esc(q)}" autocomplete="off">
        <span class="grow"></span><span class="muted">共 <b class="num">${fmtInt(data.stations.length)}</b> 所</span></div>
      <div class="panel"><div class="tbl-wrap"><table class="tbl cards">
        <thead><tr><th>代碼</th><th>名稱</th><th>里別</th><th class="r">選舉人數</th><th class="r">占總人數</th><th>狀態</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div></div>`;
    rows();
  }

  function rows() {
    const key = q.toLowerCase();
    const matched = data.stations.filter((s) => !key || (s.code + s.name + s.village).toLowerCase().includes(key));
    const list = matched.slice(0, limit);
    const base = total() > 0 ? total() : allocated();
    document.getElementById('rows').innerHTML = list.length
      ? list.map((s) => `<tr><td class="num">${esc(s.code)}</td><td>${esc(s.name)}</td><td>${esc(s.village)}</td>
          <td class="r">${fmtInt(s.electors)}</td><td class="r">${base ? fmtPct(s.electors / base, 1) : '—'}</td>
          <td>${A.badge(s.status === 'done' ? 'done' : s.status === 'counting' ? 'counting' : '', A.STATION_STATUS[s.status])}</td>
          <td class="acts"><button class="btn btn-sm" data-edit="${s.id}">編輯</button>
            <button class="btn btn-sm btn-danger" data-del="${s.id}" ${locked() || s.status === 'done' ? 'disabled' : ''}>刪除</button></td></tr>`).join('')
      : '<tr><td colspan="7" class="empty">沒有符合的投開票所</td></tr>';
    if (matched.length > list.length) {
      document.getElementById('rows').insertAdjacentHTML('beforeend', `<tr><td colspan="7" class="more-row"><button class="btn btn-block" data-more>顯示更多（還有 ${matched.length - list.length} 所）</button></td></tr>`);
    }
  }
  const find = (id) => data.stations.find((s) => s.id === id);

  /* ── 新增／編輯：輸入選舉人數時即時顯示分配狀況 ── */
  async function edit(s) {
    const ok = await A.form({
      title: s ? `編輯投開票所 ${s.code}` : '新增投開票所',
      fields: FIELDS,
      values: s || {},
      onSubmit: (v) => (s ? A.api('PUT', '/stations/' + s.id, v) : A.api('POST', '/stations', v)),
      onReady(form) {
        const input = form.elements.electors;
        const others = allocated() - (s ? s.electors : 0);
        const t = total();
        const box = document.createElement('div');
        box.className = 'alloc-hint';
        input.closest('.field').appendChild(box);
        const paint = () => {
          const v = Number(input.value) || 0;
          if (t <= 0) {
            box.className = 'alloc-hint';
            box.innerHTML = `其他投開票所已分配 <b>${fmtInt(others)}</b> 人。尚未設定總選舉人數，輸入不設上限。`;
            return;
          }
          const maxHere = Math.max(0, t - others);
          const rem = t - (others + v);
          box.className = 'alloc-hint ' + (rem < 0 ? 'bad' : rem === 0 ? 'full' : '');
          box.innerHTML = `總選舉人數 <b>${fmtInt(t)}</b>，其他投開票所已分配 <b>${fmtInt(others)}</b> 人，這一所最多可設定 <b>${fmtInt(maxHere)}</b> 人。<br>` +
            (rem < 0 ? `<strong>目前輸入超出 ${fmtInt(-rem)} 人，無法儲存</strong>` : rem === 0 ? '<strong>剛好填滿，沒有剩餘人數</strong>' : `輸入後合計 ${fmtInt(others + v)} 人，還剩 <b>${fmtInt(rem)}</b> 人可分配`);
          if (maxHere > 0) box.innerHTML += ` <button type="button" class="link-btn" data-fill="${maxHere}">填入最多（${fmtInt(maxHere)}）</button>`;
        };
        input.addEventListener('input', paint);
        box.addEventListener('click', (e) => {
          const b = e.target.closest('[data-fill]');
          if (b) { input.value = b.dataset.fill; paint(); input.focus(); }
        });
        paint();
      },
    });
    if (ok) { A.toast('已儲存', 'ok'); load(); }
  }

  async function importDialog() {
    const ok = await A.form({
      title: '批次匯入投開票所',
      wide: true,
      submitText: '匯入',
      note: '每行一個投開票所，欄位依序為「代碼、名稱、里別、選舉人數」，可用逗號或 Tab 分隔，直接從 Excel 複製貼上即可。代碼已存在的會被更新。匯入後各所人數合計不可超過總選舉人數。',
      fields: [{ name: 'text', label: '資料', type: 'textarea', rows: 12, required: true, placeholder: '0001,青嵐國小第1投開票所,中山里,1024\n0002,青嵐國小第2投開票所,中山里,987' }],
      onSubmit: async (v) => {
        const r = await A.api('POST', '/stations/import', { text: v.text });
        A.toast(`已匯入 ${r.imported} 筆`, 'ok');
      },
    });
    if (ok) load();
  }

  async function totalDialog() {
    const ok = await A.form({
      title: '設定總選舉人數',
      note: `各投開票所目前已分配 ${fmtInt(allocated())} 人，總選舉人數不可小於這個數字。設為 0 代表不限制。`,
      fields: [{ name: 'totalElectors', label: '總選舉人數', type: 'number', min: 0, required: true, default: total() || allocated() }],
      onSubmit: (v) => A.api('PUT', '/stations/total', { totalElectors: v.totalElectors }),
    });
    if (ok) { A.toast('已更新總選舉人數', 'ok'); load(); }
  }

  /* ── 自動分配 ─────────────────────────────── */
  async function distributeDialog() {
    const empties = data.stations.filter((s) => s.electors === 0).length;
    const ok = await A.form({
      title: '自動分配選舉人數',
      wide: true,
      submitText: '開始分配',
      note: '把總選舉人數分配到各投開票所，分配後各所加總剛好等於總數（額滿）。已開出的票數不會被影響，但分配到的人數不可少於已開出的票數。',
      fields: [
        { name: 'total', label: '總選舉人數', type: 'number', required: true, min: 1, default: total() || allocated() || 30000 },
        { name: 'mode', label: '分配方式', type: 'select', default: 'random', options: [
          { value: 'even', label: '平均分配（各所人數相同，最多差 1 人）' },
          { value: 'random', label: '隨機分配（接近平均，各所略有不同，較像真的）' },
          { value: 'proportional', label: '依目前各所人數的比例縮放到新的總數' },
        ] },
        { name: 'scope', label: '分配範圍', type: 'select', default: empties && empties < data.stations.length ? 'empty' : 'all', options: [
          { value: 'all', label: `全部 ${data.stations.length} 個投開票所重新分配` },
          { value: 'empty', label: `只分配給目前人數為 0 的投開票所（${empties} 所），其餘維持不變` },
        ] },
      ],
      onSubmit: async (v) => {
        const r = await A.api('POST', '/stations/distribute', v);
        A.toast(`已分配 ${fmtInt(r.total)} 人到 ${r.stations} 個投開票所，平均每所約 ${fmtInt(r.perStation)} 人`, 'ok');
      },
      onReady(form) {
        const note = document.createElement('div');
        note.className = 'alloc-hint';
        form.querySelector('.dlg-body').insertBefore(note, form.querySelector('.form-error'));
        const paint = () => {
          const t = Number(form.elements.total.value) || 0;
          const all = form.elements.scope.value === 'all';
          const targets = all ? data.stations.length : empties;
          const fixed = all ? 0 : data.stations.filter((s) => s.electors > 0).reduce((a, s) => a + s.electors, 0);
          const pool = t - fixed;
          note.className = 'alloc-hint' + (pool < targets || !targets ? ' bad' : '');
          note.innerHTML = !targets ? '沒有人數為 0 的投開票所，請改選「全部重新分配」'
            : pool < targets ? `可分配的人數只有 ${fmtInt(Math.max(0, pool))} 人，少於 ${targets} 個投開票所`
            : `將把 <b>${fmtInt(pool)}</b> 人分配到 <b>${targets}</b> 個投開票所，平均每所約 <b>${fmtInt(Math.round(pool / targets))}</b> 人${fixed ? `（其餘 ${fmtInt(fixed)} 人維持不變）` : ''}`;
        };
        form.addEventListener('input', paint);
        form.addEventListener('change', paint);
        paint();
      },
    });
    if (ok) load();
  }

  view.addEventListener('input', (e) => { if (e.target.id === 'q') { q = e.target.value.trim(); limit = PAGE; rows(); } });
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.more !== undefined) { limit += PAGE; return rows(); }
    if (b.id === 'set-total') totalDialog();
    if (b.id === 'distribute') distributeDialog();
    if (b.id === 'sync') {
      try { const r = await A.api('POST', '/stations/sync-electors'); A.toast(`總選舉人數已設為 ${fmtInt(r.totalElectors)}`, 'ok'); load(); } catch (err) { A.fail(err); }
    }
    if (b.dataset.edit) edit(find(b.dataset.edit));
    if (b.dataset.del) {
      const s = find(b.dataset.del);
      if (await A.confirm(`確定要刪除投開票所「${s.code} ${s.name}」嗎？`, { title: '刪除投開票所', okText: '刪除', danger: true })) {
        try { await A.api('DELETE', '/stations/' + s.id); A.toast('已刪除', 'ok'); load(); } catch (err) { A.fail(err); }
      }
    }
  });
  top.addEventListener('click', (e) => {
    if (e.target.id === 'add') edit(null);
    if (e.target.id === 'import') importDialog();
  });
  load();
})();
