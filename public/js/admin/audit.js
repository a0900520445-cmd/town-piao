(function () {
  'use strict';
  const A = window.A;
  const { esc } = A;
  const view = document.getElementById('view');

  const LABEL = {
    login: '登入', 'login.failed': '登入失敗',
    'election.create': '建立選舉', 'election.update': '修改選舉', 'election.activate': '切換目前選舉', 'election.status': '變更選舉狀態',
    'election.delete': '刪除選舉', 'election.sync_electors': '同步選舉人數',
    'candidate.create': '新增候選人', 'candidate.update': '修改候選人', 'candidate.delete': '刪除候選人', 'candidate.photo': '上傳照片',
    'candidate.elect': '宣布當選', 'candidate.unelect': '撤銷當選',
    'station.create': '新增投開票所', 'station.update': '修改投開票所', 'station.delete': '刪除投開票所', 'station.import': '批次匯入投開票所', 'station.distribute': '自動分配選舉人數', 'election.total_electors': '設定總選舉人數',
    'count.save': '輸入開票結果',
    'announcement.create': '新增公告', 'announcement.update': '修改公告', 'announcement.delete': '刪除公告',
    'user.create': '新增帳號', 'user.update': '修改帳號', 'user.delete': '刪除帳號', 'account.password': '變更密碼',
    'auto.start': '開始自動開票', 'auto.stop': '停止自動開票', 'auto.finish_now': '立即完成自動開票',
    'tools.simulate': '模擬開票', 'tools.reset': '重設開票資料', 'tools.seed_demo': '建立示範選舉',
  };

  let rows = [];
  let hasMore = false;
  let filter = '';

  function detail(d) {
    if (!d) return '';
    return Object.entries(d).map(([k, v]) => `${k}: ${v}`).join('，');
  }

  function draw() {
    view.innerHTML = `<div class="toolbar">
        <select id="f" aria-label="動作類型"><option value="">所有動作</option><option value="login">登入</option><option value="count">開票</option>
          <option value="election">選舉</option><option value="candidate">候選人</option><option value="station">投開票所</option>
          <option value="auto">自動開票</option><option value="announcement">公告</option><option value="user">帳號</option><option value="tools">工具</option></select></div>
      <div class="panel"><div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>時間</th><th>人員</th><th>動作</th><th>對象</th><th>細節</th><th>IP</th></tr></thead>
      <tbody>${rows.length ? rows.map((l) => `<tr><td class="muted num">${A.dateTime(l.createdAt)}</td><td>${esc(l.adminName || '—')}</td>
        <td>${esc(LABEL[l.action] || l.action)}</td><td>${esc(l.target || '')}</td><td class="muted truncate">${esc(detail(l.detail))}</td><td class="muted">${esc(l.ip || '')}</td></tr>`).join('') : '<tr><td colspan="6" class="empty">沒有紀錄</td></tr>'}</tbody></table></div></div>
      ${hasMore ? '<p style="text-align:center"><button class="btn" id="more">載入更多</button></p>' : ''}`;
    view.querySelector('#f').value = filter;
  }

  async function load(more) {
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (filter) params.set('action', filter);
      if (more && rows.length) params.set('before', rows[rows.length - 1].id);
      const r = await A.api('GET', '/audit?' + params);
      rows = more ? rows.concat(r.items) : r.items;
      hasMore = r.hasMore;
      draw();
    } catch (err) { A.fail(err); }
  }

  view.addEventListener('change', (e) => { if (e.target.id === 'f') { filter = e.target.value; load(false); } });
  view.addEventListener('click', (e) => { if (e.target.id === 'more') load(true); });
  load(false);
})();
