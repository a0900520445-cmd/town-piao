(function () {
  'use strict';
  const A = window.A;
  const { esc, fmtInt } = A;
  const view = document.getElementById('view');
  const top = document.getElementById('top-actions');
  let data = null;
  let q = '';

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

  function draw() {
    const locked = data.election.status === 'finished';
    top.innerHTML = locked ? '' : '<button class="btn" id="import">批次匯入</button><button class="btn btn-primary" id="add">新增投開票所</button>';
    const mismatch = data.election.totalElectors !== data.totalFromStations;
    view.innerHTML = `
      ${mismatch && !locked ? `<div class="note">各投開票所選舉人數合計 <b>${fmtInt(data.totalFromStations)}</b>，與選舉設定的總選舉人數 <b>${fmtInt(data.election.totalElectors)}</b> 不同。<button class="btn btn-sm" id="sync" style="margin-left:8px">以合計值更新</button></div>` : ''}
      <div class="toolbar"><input id="q" type="search" placeholder="搜尋代碼、名稱或里別" value="${esc(q)}" autocomplete="off">
        <span class="grow"></span><span class="muted">共 <b class="num">${data.stations.length}</b> 所，選舉人數合計 <b class="num">${fmtInt(data.totalFromStations)}</b></span></div>
      <div class="panel"><div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>代碼</th><th>名稱</th><th>里別</th><th class="r">選舉人數</th><th>狀態</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div></div>`;
    rows();
  }

  function rows() {
    const key = q.toLowerCase();
    const list = data.stations.filter((s) => !key || (s.code + s.name + s.village).toLowerCase().includes(key));
    const locked = data.election.status === 'finished';
    document.getElementById('rows').innerHTML = list.length
      ? list.map((s) => `<tr><td class="num">${esc(s.code)}</td><td>${esc(s.name)}</td><td>${esc(s.village)}</td>
          <td class="r">${fmtInt(s.electors)}</td>
          <td>${A.badge(s.status === 'done' ? 'done' : s.status === 'counting' ? 'counting' : '', A.STATION_STATUS[s.status])}</td>
          <td class="acts"><button class="btn btn-sm" data-edit="${s.id}">編輯</button>
            <button class="btn btn-sm btn-danger" data-del="${s.id}" ${locked || s.status === 'done' ? 'disabled' : ''}>刪除</button></td></tr>`).join('')
      : '<tr><td colspan="6" class="empty">沒有符合的投開票所</td></tr>';
  }
  const find = (id) => data.stations.find((s) => s.id === id);

  async function edit(s) {
    const ok = await A.form({
      title: s ? `編輯投開票所 ${s.code}` : '新增投開票所',
      fields: FIELDS,
      values: s || {},
      onSubmit: (v) => (s ? A.api('PUT', '/stations/' + s.id, v) : A.api('POST', '/stations', v)),
    });
    if (ok) { A.toast('已儲存', 'ok'); load(); }
  }

  async function importDialog() {
    const ok = await A.form({
      title: '批次匯入投開票所',
      wide: true,
      submitText: '匯入',
      note: '每行一個投開票所，欄位依序為「代碼、名稱、里別、選舉人數」，可用逗號或 Tab 分隔，直接從 Excel 複製貼上即可。代碼已存在的會被更新。',
      fields: [{ name: 'text', label: '資料', type: 'textarea', rows: 12, required: true, placeholder: '0001,青嵐國小第1投開票所,中山里,1024\n0002,青嵐國小第2投開票所,中山里,987' }],
      onSubmit: async (v) => {
        const r = await A.api('POST', '/stations/import', { text: v.text });
        A.toast(`已匯入 ${r.imported} 筆`, 'ok');
      },
    });
    if (ok) load();
  }

  view.addEventListener('input', (e) => { if (e.target.id === 'q') { q = e.target.value.trim(); rows(); } });
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'sync') {
      try { const r = await A.api('POST', '/stations/sync-electors'); A.toast(`總選舉人數已更新為 ${fmtInt(r.totalElectors)}`, 'ok'); load(); } catch (err) { A.fail(err); }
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
