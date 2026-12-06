(function () {
  'use strict';
  const A = window.A;
  const view = document.getElementById('view');

  view.innerHTML = `<div class="panel" style="max-width:520px"><div class="panel-h"><h2>帳號資訊</h2></div>
      <dl class="panel-b kv-list">
        <div><dt>登入帳號</dt><dd>${A.esc(A.me.username)}</dd></div>
        <div><dt>顯示名稱</dt><dd>${A.esc(A.me.displayName)}</dd></div>
        <div><dt>角色</dt><dd>${A.esc(A.ROLE[A.me.role])}</dd></div>
      </dl></div>
    <div class="panel" style="max-width:520px"><div class="panel-h"><h2>變更密碼</h2></div>
      <form class="panel-b" id="pw" novalidate>
        <div class="field"><label for="cur">目前密碼</label><input id="cur" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="new">新密碼</label><input id="new" type="password" autocomplete="new-password" required><small>至少 8 個字元。變更後，其他裝置上的登入會被登出。</small></div>
        <div class="field"><label for="again">再輸入一次新密碼</label><input id="again" type="password" autocomplete="new-password" required></div>
        <p class="form-error" id="err" hidden></p>
        <button class="btn btn-primary" type="submit">更新密碼</button>
      </form></div>`;

  document.getElementById('pw').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('err');
    err.hidden = true;
    const cur = document.getElementById('cur').value;
    const next = document.getElementById('new').value;
    if (next !== document.getElementById('again').value) {
      err.textContent = '兩次輸入的新密碼不一致';
      err.hidden = false;
      return;
    }
    try {
      await A.api('POST', '/account/password', { currentPassword: cur, newPassword: next });
      e.target.reset();
      A.toast('密碼已更新', 'ok');
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });
})();
