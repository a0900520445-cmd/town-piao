(function () {
  'use strict';
  const A = window.A;
  const { esc } = A;
  const view = document.getElementById('view');
  const top = document.getElementById('top-actions');
  let items = [];

  const FIELDS = [
    { name: 'title', label: '標題', required: true, maxlength: 100 },
    { name: 'body', label: '內容', type: 'textarea', rows: 5, maxlength: 2000, hint: '會顯示在「最新公告」頁，換行會保留' },
    { name: 'level', label: '重要程度', type: 'select', options: [{ value: 'info', label: '一般' }, { value: 'important', label: '重要（跑馬燈以紅字顯示）' }], default: 'info' },
    { name: 'pinned', label: '置頂', type: 'checkbox' },
    { name: 'published', label: '公開發布（取消勾選則為草稿，前台不顯示）', type: 'checkbox', default: true },
  ];

  async function load() {
    try {
      items = await A.api('GET', '/announcements');
      draw();
    } catch (err) { view.innerHTML = `<div class="panel"><p class="empty">${esc(err.message)}</p></div>`; }
  }

  function draw() {
    top.innerHTML = '<button class="btn btn-primary" id="add">新增公告</button>';
    view.innerHTML = `<div class="panel"><div class="tbl-wrap"><table class="tbl cards">
      <thead><tr><th>標題</th><th>重要程度</th><th>狀態</th><th>建立時間</th><th></th></tr></thead>
      <tbody>${items.length ? items.map((n) => `<tr>
        <td><b>${esc(n.title)}</b>${n.body ? `<span class="sub truncate">${esc(n.body)}</span>` : ''}</td>
        <td>${n.level === 'important' ? A.badge('red', '重要') : A.badge('', '一般')} ${n.pinned ? A.badge('blue', '置頂') : ''}</td>
        <td>${n.published ? A.badge('on', '已發布') : A.badge('', '草稿')}</td>
        <td class="muted">${A.dateTime(n.createdAt)}</td>
        <td class="acts"><button class="btn btn-sm" data-edit="${n.id}">編輯</button><button class="btn btn-sm btn-danger" data-del="${n.id}">刪除</button></td></tr>`).join('') : '<tr><td colspan="5" class="empty">尚未建立公告</td></tr>'}</tbody></table></div></div>`;
  }
  const find = (id) => items.find((n) => n.id === id);

  async function edit(n) {
    const ok = await A.form({
      title: n ? '編輯公告' : '新增公告',
      fields: FIELDS,
      values: n || { published: true },
      wide: true,
      onSubmit: (v) => (n ? A.api('PUT', '/announcements/' + n.id, v) : A.api('POST', '/announcements', v)),
    });
    if (ok) { A.toast('已儲存公告，前台已同步更新', 'ok'); load(); }
  }

  view.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.edit) edit(find(b.dataset.edit));
    if (b.dataset.del && (await A.confirm('確定要刪除這則公告嗎？', { title: '刪除公告', okText: '刪除', danger: true }))) {
      try { await A.api('DELETE', '/announcements/' + b.dataset.del); A.toast('已刪除', 'ok'); load(); } catch (err) { A.fail(err); }
    }
  });
  top.addEventListener('click', (e) => { if (e.target.id === 'add') edit(null); });
  load();
})();
