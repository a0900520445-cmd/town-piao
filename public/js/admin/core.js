/* 後台共用：API 呼叫、對話框、表單、通知、常用標籤 */
(function () {
  'use strict';
  const { esc, fmtInt, fmtPct, fmtTime } = window.TEC;
  const boot = JSON.parse(document.getElementById('boot').textContent);

  const A = { me: boot.admin, esc, fmtInt, fmtPct, fmtTime };

  A.ROLE = { super: '超級管理員', manager: '資料管理員', operator: '開票人員' };
  A.ELECTION_STATUS = { preparing: '準備中', counting: '開票中', finished: '已結束' };
  A.STATION_STATUS = { pending: '未開票', counting: '開票中', done: '已完成' };
  A.dateTime = (v) => (v ? new Date(v).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' }) : '—');
  A.badge = (cls, text) => `<span class="badge ${cls}">${esc(text)}</span>`;
  A.debounce = (fn, ms) => {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  };
  A.can = (...roles) => roles.includes(A.me.role);
  /** 節流：連續觸發時最多每 ms 毫秒執行一次，最後一次一定會執行（自動開票每秒都會有更新，頁面不必每秒重畫） */
  A.throttle = (fn, ms) => {
    let last = 0;
    let timer = null;
    return (...args) => {
      const wait = last + ms - Date.now();
      clearTimeout(timer);
      if (wait <= 0) { last = Date.now(); fn(...args); }
      else timer = setTimeout(() => { last = Date.now(); fn(...args); }, wait);
    };
  };

  /* ── API ──────────────────────────────────── */
  A.api = async function (method, url, body) {
    const opt = { method, headers: {}, credentials: 'same-origin' };
    if (body instanceof FormData) opt.body = body;
    else if (body !== undefined) {
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(body);
    }
    const res = await fetch('/admin/api' + url, opt);
    if (res.status === 401) {
      location.href = '/admin/login?next=' + encodeURIComponent(location.pathname);
      throw new Error('登入已逾時，請重新登入');
    }
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
    if (!res.ok) {
      const err = new Error((data && data.error) || '操作失敗，請稍後再試');
      err.status = res.status;
      err.field = data && data.field;
      throw err;
    }
    return data;
  };

  /* ── 通知 ─────────────────────────────────── */
  A.toast = function (message, type) {
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = message;
    document.getElementById('toasts').appendChild(el);
    setTimeout(() => el.remove(), type === 'error' ? 6000 : 3200);
  };
  A.fail = (err) => A.toast(err.message || '操作失敗', 'error');

  /* ── 對話框 ───────────────────────────────── */
  const dlg = document.getElementById('dlg');
  let resolver = null;

  A.show = function (html, cls) {
    return new Promise((resolve) => {
      if (resolver) resolver(null);
      resolver = resolve;
      dlg.className = cls || '';
      dlg.innerHTML = html;
      if (!dlg.open) dlg.showModal();
    });
  };
  A.closeWith = function (value) {
    const r = resolver;
    resolver = null;
    if (dlg.open) dlg.close();
    if (r) r(value);
  };
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); A.closeWith(null); });
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) A.closeWith(null); });
  A.dialogEl = dlg;

  A.confirm = function (message, opts) {
    const o = Object.assign({ title: '請確認', okText: '確定', danger: false }, opts);
    const p = A.show(`<form class="dlg-form" method="dialog">
      <header><h2>${esc(o.title)}</h2><button type="button" class="x" data-close aria-label="關閉">×</button></header>
      <div class="dlg-body"><p class="dlg-msg">${esc(message)}</p></div>
      <footer><button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn ${o.danger ? 'btn-danger solid' : 'btn-primary'}" id="ok">${esc(o.okText)}</button></footer></form>`);
    dlg.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); A.closeWith(true); });
    dlg.querySelector('#ok').focus();
    return p.then((v) => v === true);
  };

  function fieldHtml(f, v) {
    const id = 'f_' + f.name;
    const val = v === undefined || v === null ? (f.default === undefined ? '' : f.default) : v;
    const attrs = `${f.required ? ' required' : ''}${f.maxlength ? ` maxlength="${f.maxlength}"` : ''}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}${f.autocomplete ? ` autocomplete="${f.autocomplete}"` : ''}`;
    const hint = f.hint ? `<small>${esc(f.hint)}</small>` : '';
    const label = `<label for="${id}">${esc(f.label)}${f.required ? ' <em class="req">*</em>' : ''}</label>`;
    let input;
    switch (f.type) {
      case 'checkbox':
        return `<div class="field"><label class="check"><input type="checkbox" id="${id}" name="${f.name}"${val ? ' checked' : ''}> ${esc(f.label)}</label>${hint}</div>`;
      case 'textarea':
        input = `<textarea id="${id}" name="${f.name}" rows="${f.rows || 4}"${attrs}>${esc(val)}</textarea>`;
        break;
      case 'select':
        input = `<select id="${id}" name="${f.name}">${f.options.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(val) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
        break;
      case 'file':
        input = `<input type="file" id="${id}" name="${f.name}" accept="${f.accept || ''}">`;
        break;
      default:
        input = `<input type="${f.type || 'text'}" id="${id}" name="${f.name}" value="${esc(val)}"${f.min !== undefined ? ` min="${f.min}"` : ''}${f.max !== undefined ? ` max="${f.max}"` : ''}${attrs}>`;
    }
    return `<div class="field">${label}${input}${hint}</div>`;
  }

  function collect(form, fields) {
    const out = {};
    fields.forEach((f) => {
      const el = form.elements[f.name];
      if (!el) return;
      if (f.type === 'checkbox') out[f.name] = el.checked;
      else if (f.type === 'file') out[f.name] = el.files[0] || null;
      else if (f.type === 'number') out[f.name] = el.value === '' ? '' : Number(el.value);
      else out[f.name] = el.value;
    });
    return out;
  }

  /**
   * 表單對話框。onSubmit 丟出錯誤時會顯示在表單內並保持開啟；
   * 儲存成功後回傳 true，取消回傳 false。
   */
  A.form = async function (opts) {
    const o = Object.assign({ submitText: '儲存', values: {}, fields: [], wide: false }, opts);
    const p = A.show(`<form class="dlg-form" novalidate>
      <header><h2>${esc(o.title)}</h2><button type="button" class="x" data-close aria-label="關閉">×</button></header>
      <div class="dlg-body">${o.note ? `<div class="note info">${esc(o.note)}</div>` : ''}
        ${o.fields.map((f) => fieldHtml(f, o.values[f.name])).join('')}
        <p class="form-error" role="alert" hidden></p></div>
      <footer><button type="button" class="btn" data-close>取消</button>
      <button type="submit" class="btn btn-primary">${esc(o.submitText)}</button></footer></form>`, o.wide ? 'wide' : '');

    const form = dlg.querySelector('form');
    const errBox = form.querySelector('.form-error');
    const submit = form.querySelector('[type="submit"]');
    const first = form.querySelector('input:not([type="hidden"]), select, textarea');
    if (first) first.focus();
    if (o.onReady) o.onReady(form);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.hidden = true;
      submit.disabled = true;
      try {
        await o.onSubmit(collect(form, o.fields));
        A.closeWith(true);
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
        const bad = err.field && form.elements[err.field];
        if (bad) bad.focus();
        submit.disabled = false;
      }
    });
    return (await p) === true;
  };

  A.seal = '<span class="seal"><img src="/img/elected.svg" alt="">當選</span>';

  /* ── 行動版側邊選單 ─────────────────────────── */
  const menuBtn = document.getElementById('menu');
  const setNav = (open) => {
    document.body.classList.toggle('nav-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  };
  menuBtn.addEventListener('click', () => setNav(!document.body.classList.contains('nav-open')));
  document.getElementById('scrim').addEventListener('click', () => setNav(false));
  document.querySelector('.side nav').addEventListener('click', (e) => { if (e.target.closest('a')) setNav(false); });

  /* ── 手機上表格轉卡片：依表頭自動補上欄位標籤 ── */
  function labelCards() {
    document.querySelectorAll('table.cards').forEach((table) => {
      if (!table.tHead || !table.tHead.rows[0]) return;
      const heads = [...table.tHead.rows[0].cells].map((th) => th.textContent.trim());
      table.tBodies[0] && [...table.tBodies[0].rows].forEach((tr) => {
        [...tr.cells].forEach((td, i) => {
          if (td.colSpan > 1) return;
          if (td.dataset.label !== (heads[i] || '')) td.dataset.label = heads[i] || '';
        });
      });
    });
  }
  let labelQueued = false;
  new MutationObserver(() => {
    if (labelQueued) return;
    labelQueued = true;
    requestAnimationFrame(() => { labelQueued = false; labelCards(); });
  }).observe(document.getElementById('view'), { childList: true, subtree: true });

  /* ── 登出 ─────────────────────────────────── */
  document.getElementById('logout').addEventListener('click', async () => {
    try { await fetch('/admin/logout', { method: 'POST', credentials: 'same-origin' }); } catch { /* 略過 */ }
    location.href = '/admin/login';
  });

  window.A = A;
})();
