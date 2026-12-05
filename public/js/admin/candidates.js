(function () {
  'use strict';
  const A = window.A;
  const { esc, fmtInt } = A;
  const view = document.getElementById('view');
  const top = document.getElementById('top-actions');
  let data = null;

  const FIELDS = [
    { name: 'number', label: '號次', type: 'number', required: true, min: 1, max: 99 },
    { name: 'name', label: '姓名', required: true, maxlength: 30 },
    { name: 'party', label: '推薦政黨', required: true, maxlength: 30, default: '無黨籍', hint: '無政黨推薦請填「無黨籍」' },
    { name: 'partyColor', label: '代表色', type: 'color', default: '#1b5fa7', hint: '用於前台的長條圖、走勢圖與政黨標示' },
    { name: 'slogan', label: '政見標語', maxlength: 80 },
    { name: 'bio', label: '簡介', type: 'textarea', maxlength: 2000, rows: 4 },
    { name: 'photoUrl', label: '照片網址（選填）', placeholder: 'https://…', hint: '也可以在下方直接上傳照片' },
    { name: 'photo', label: '上傳照片', type: 'file', accept: 'image/jpeg,image/png,image/webp', hint: '支援 JPG、PNG、WebP，2 MB 以內，建議直式 3:4' },
  ];

  async function load() {
    try {
      data = await A.api('GET', '/candidates');
      draw();
    } catch (err) {
      view.innerHTML = `<div class="panel"><p class="empty">${esc(err.message)}</p></div>`;
    }
  }

  function draw() {
    const st = data.election.status;
    top.innerHTML = st !== 'finished' ? '<button class="btn btn-primary" id="add">新增候選人</button>' : '';
    const hint =
      st === 'finished'
        ? '<div class="note info">選舉已結束。請確認開票結果無誤後，在下方對得票最高者按「宣布當選」，前台會立即顯示當選章。</div>'
        : st === 'counting'
          ? '<div class="note">開票進行中：已有得票的候選人不可刪除或更改號次，以免影響已公布的結果。</div>'
          : '';
    view.innerHTML = `${hint}<div class="panel"><div class="tbl-wrap"><table class="tbl">
      <thead><tr><th></th><th>號次</th><th>姓名</th><th>推薦政黨</th><th>政見標語</th><th>狀態</th><th></th></tr></thead>
      <tbody>${data.candidates.length ? data.candidates.map(row).join('') : '<tr><td colspan="7" class="empty">尚未新增候選人</td></tr>'}</tbody></table></div></div>`;
  }

  function row(c) {
    const elect = st() === 'finished'
      ? (c.isElected
        ? `<button class="btn btn-sm btn-danger" data-unelect="${c.id}">撤銷當選</button>`
        : `<button class="btn btn-sm btn-primary" data-elect="${c.id}">宣布當選</button>`)
      : '';
    return `<tr>
      <td><img class="thumb" src="${esc(c.photoUrl || '/img/silhouette.svg')}" alt="" style="background:${esc(c.partyColor)}"></td>
      <td class="num"><b>${c.number}</b></td><td><b>${esc(c.name)}</b></td>
      <td><i class="dot" style="background:${esc(c.partyColor)}"></i>${esc(c.party)}</td>
      <td class="truncate">${esc(c.slogan || '—')}</td>
      <td>${c.isElected ? A.badge('red', '當選') : ''}</td>
      <td class="acts">${elect}
        <button class="btn btn-sm" data-edit="${c.id}">編輯</button>
        <button class="btn btn-sm btn-danger" data-del="${c.id}">刪除</button></td></tr>`;
  }
  const st = () => data.election.status;
  const find = (id) => data.candidates.find((c) => c.id === id);

  async function edit(c) {
    const ok = await A.form({
      title: c ? `編輯候選人：${c.name}` : '新增候選人',
      fields: FIELDS,
      values: c || { number: Math.max(0, ...data.candidates.map((x) => x.number)) + 1 },
      wide: true,
      onSubmit: async (v) => {
        const { photo, ...body } = v;
        const saved = c ? await A.api('PUT', '/candidates/' + c.id, body) : await A.api('POST', '/candidates', body);
        if (photo) {
          const fd = new FormData();
          fd.append('photo', photo);
          await A.api('POST', `/candidates/${saved.id}/photo`, fd);
        }
      },
    });
    if (ok) { A.toast('已儲存候選人資料', 'ok'); load(); }
  }

  async function act(fn, okMsg) {
    try { await fn(); A.toast(okMsg, 'ok'); load(); } catch (err) { A.fail(err); }
  }

  view.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.edit) edit(find(b.dataset.edit));
    if (b.dataset.del) {
      const c = find(b.dataset.del);
      if (await A.confirm(`確定要刪除候選人「${c.name}」嗎？`, { title: '刪除候選人', okText: '刪除', danger: true })) act(() => A.api('DELETE', '/candidates/' + c.id), '已刪除');
    }
    if (b.dataset.elect) {
      const c = find(b.dataset.elect);
      if (await A.confirm(`確定宣布「${c.name}」當選？前台會立即顯示當選標示。`, { title: '宣布當選', okText: '宣布當選' })) act(() => A.api('POST', `/candidates/${c.id}/elect`, { elected: true }), `已宣布 ${c.name} 當選`);
    }
    if (b.dataset.unelect) {
      const c = find(b.dataset.unelect);
      if (await A.confirm(`確定撤銷「${c.name}」的當選標示？`, { title: '撤銷當選', okText: '撤銷', danger: true })) act(() => A.api('POST', `/candidates/${c.id}/elect`, { elected: false }), '已撤銷當選');
    }
  });
  top.addEventListener('click', (e) => { if (e.target.id === 'add') edit(null); });

  load();
})();
