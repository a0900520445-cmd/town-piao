(function () {
  'use strict';
  const A = window.A;
  const { esc } = A;
  const view = document.getElementById('view');
  const top = document.getElementById('top-actions');
  let items = [];

  const ROLE_OPTS = [
    { value: 'operator', label: '開票人員（只能輸入開票結果）' },
    { value: 'manager', label: '資料管理員（管理候選人、投開票所、公告，可開始與結束開票）' },
    { value: 'super', label: '超級管理員（全部權限）' },
  ];

  async function load() {
    try { items = await A.api('GET', '/users'); draw(); } catch (err) { A.fail(err); }
  }

  function draw() {
    top.innerHTML = '<button class="btn btn-primary" id="add">新增帳號</button>';
    view.innerHTML = `<div class="panel"><div class="tbl-wrap"><table class="tbl cards">
      <thead><tr><th>帳號</th><th>顯示名稱</th><th>角色</th><th>狀態</th><th>最後登入</th><th></th></tr></thead>
      <tbody>${items.map((u) => `<tr><td class="num"><b>${esc(u.username)}</b></td><td>${esc(u.displayName)}</td>
        <td>${esc(A.ROLE[u.role])}</td><td>${u.isActive ? A.badge('on', '啟用') : A.badge('red', '已停用')}</td>
        <td class="muted">${A.dateTime(u.lastLoginAt)}</td>
        <td class="acts"><button class="btn btn-sm" data-edit="${u.id}">編輯</button>
        <button class="btn btn-sm btn-danger" data-del="${u.id}" ${u.id === A.me.id ? 'disabled' : ''}>刪除</button></td></tr>`).join('')}</tbody></table></div></div>
      <div class="note info">帳號停用、變更角色或重設密碼後，該帳號目前已登入的裝置會立即登出。</div>`;
  }
  const find = (id) => items.find((u) => u.id === id);

  async function edit(u) {
    const fields = [
      ...(u ? [] : [{ name: 'username', label: '登入帳號', required: true, maxlength: 30, autocomplete: 'off', hint: '3–30 字，英數字、底線、點或連字號' }]),
      { name: 'displayName', label: '顯示名稱', required: true, maxlength: 30 },
      { name: 'role', label: '角色', type: 'select', options: ROLE_OPTS, default: 'operator' },
      ...(u ? [{ name: 'isActive', label: '帳號啟用中', type: 'checkbox' }] : []),
      { name: 'password', label: u ? '重設密碼（不改請留空）' : '密碼', type: 'password', required: !u, autocomplete: 'new-password', hint: '至少 8 個字元' },
    ];
    const ok = await A.form({
      title: u ? `編輯帳號：${u.username}` : '新增帳號',
      fields,
      values: u || { isActive: true },
      onSubmit: (v) => (u ? A.api('PUT', '/users/' + u.id, v) : A.api('POST', '/users', v)),
    });
    if (ok) { A.toast('已儲存帳號', 'ok'); load(); }
  }

  view.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.edit) edit(find(b.dataset.edit));
    if (b.dataset.del) {
      const u = find(b.dataset.del);
      if (await A.confirm(`確定要刪除帳號「${u.username}」嗎？`, { title: '刪除帳號', okText: '刪除', danger: true })) {
        try { await A.api('DELETE', '/users/' + u.id); A.toast('已刪除', 'ok'); load(); } catch (err) { A.fail(err); }
      }
    }
  });
  top.addEventListener('click', (e) => { if (e.target.id === 'add') edit(null); });
  load();
})();
