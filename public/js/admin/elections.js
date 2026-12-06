(function () {
  'use strict';
  const A = window.A;
  const { esc, fmtInt } = A;
  const view = document.getElementById('view');
  const top = document.getElementById('top-actions');
  let items = [];

  const FIELDS = [
    { name: 'name', label: '選舉名稱', required: true, maxlength: 80, placeholder: '例：115年青嵐鎮鎮長選舉' },
    { name: 'area', label: '選舉區', required: true, maxlength: 40, placeholder: '例：青嵐鎮' },
    { name: 'commissionName', label: '主辦單位（顯示於前台頁首）', required: true, maxlength: 60, default: '選舉委員會', placeholder: '例：青嵐鎮選舉委員會' },
    { name: 'electionDate', label: '投票日期', type: 'date' },
    { name: 'totalElectors', label: '總選舉人數', type: 'number', min: 0, default: 0, hint: '可到「投開票所」頁用各所合計值自動更新' },
    { name: 'isDemo', label: '這是示範資料（前台會顯示「非真實選舉結果」的提示）', type: 'checkbox' },
  ];

  async function load() {
    try { items = await A.api('GET', '/elections'); draw(); } catch (err) { A.fail(err); }
  }

  function draw() {
    top.innerHTML = '<button class="btn btn-primary" id="add">建立選舉</button>';
    view.innerHTML = `<div class="note info">前台一次只會顯示「目前選舉」。建立新的選舉後，按「設為目前選舉」即可切換；切換不會影響其他選舉已有的資料。</div>
      <div class="panel"><div class="tbl-wrap"><table class="tbl cards">
      <thead><tr><th>選舉</th><th>投票日期</th><th class="r">選舉人數</th><th>狀態</th><th></th></tr></thead>
      <tbody>${items.length ? items.map((e) => `<tr>
        <td><b>${esc(e.name)}</b><span class="sub">${esc(e.area)}</span></td>
        <td>${esc(e.electionDate || '—')}</td><td class="r">${fmtInt(e.totalElectors)}</td>
        <td>${e.isCurrent ? A.badge('blue', '目前選舉') : ''} ${A.badge(e.status === 'counting' ? 'counting' : e.status === 'finished' ? 'finished' : '', A.ELECTION_STATUS[e.status])} ${e.isDemo ? A.badge('', '示範') : ''}</td>
        <td class="acts">${e.isCurrent ? '' : `<button class="btn btn-sm" data-act="${e.id}">設為目前選舉</button>`}
          <button class="btn btn-sm" data-edit="${e.id}">編輯</button>
          <button class="btn btn-sm btn-danger" data-del="${e.id}" ${e.isCurrent ? 'disabled' : ''}>刪除</button></td></tr>`).join('') : '<tr><td colspan="5" class="empty">尚未建立任何選舉</td></tr>'}</tbody></table></div></div>`;
  }
  const find = (id) => items.find((e) => e.id === id);

  async function edit(e) {
    const ok = await A.form({
      title: e ? '編輯選舉' : '建立選舉',
      fields: FIELDS,
      values: e || {},
      wide: true,
      onSubmit: (v) => (e ? A.api('PUT', '/elections/' + e.id, v) : A.api('POST', '/elections', v)),
    });
    if (ok) { A.toast('已儲存選舉設定', 'ok'); load(); }
  }

  view.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.edit) edit(find(b.dataset.edit));
      if (b.dataset.act) {
        const e = find(b.dataset.act);
        if (await A.confirm(`前台將改為顯示「${e.name}」，確定要切換嗎？`, { title: '切換目前選舉', okText: '切換' })) {
          await A.api('POST', `/elections/${e.id}/activate`);
          A.toast('已切換目前選舉', 'ok');
          load();
        }
      }
      if (b.dataset.del) {
        const e = find(b.dataset.del);
        if (await A.confirm(`刪除「${e.name}」會連同候選人、投開票所與所有開票資料一併刪除，且無法復原。確定要刪除嗎？`, { title: '刪除選舉', okText: '永久刪除', danger: true })) {
          await A.api('DELETE', '/elections/' + e.id);
          A.toast('已刪除選舉', 'ok');
          load();
        }
      }
    } catch (err) { A.fail(err); }
  });
  top.addEventListener('click', (e) => { if (e.target.id === 'add') edit(null); });
  load();
})();
