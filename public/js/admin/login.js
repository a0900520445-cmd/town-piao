(function () {
  'use strict';
  const form = document.getElementById('login-form');
  const err = document.getElementById('err');
  const btn = document.getElementById('go');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    btn.disabled = true;
    btn.textContent = '登入中…';
    try {
      const next = new URLSearchParams(location.search).get('next');
      const res = await fetch('/admin/login' + (next ? '?next=' + encodeURIComponent(next) : ''), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: form.username.value.trim(), password: form.password.value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '登入失敗，請稍後再試');
      location.href = data.next || '/admin/dashboard';
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      form.password.value = '';
      form.password.focus();
      btn.disabled = false;
      btn.textContent = '登入';
    }
  });
})();
