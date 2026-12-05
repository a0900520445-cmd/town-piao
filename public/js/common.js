/* 前台共用：格式化、即時連線（WebSocket）、頁首狀態、跑馬燈、數字滾動動畫 */
(function () {
  'use strict';

  const pad = (n) => String(n).padStart(2, '0');
  const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');
  const fmtPct = (r, d = 2) => ((r || 0) * 100).toFixed(d) + '%';
  const toDate = (v) => (v instanceof Date ? v : new Date(v));
  const fmtTime = (v) => {
    const d = toDate(v);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };
  const fmtClock = (d) => `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${fmtTime(d)}`;
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── 數字滾動 ─────────────────────────────── */
  function animateNumber(el, to, opts) {
    const o = Object.assign({ format: fmtInt, duration: 900, integer: true }, opts);
    const from = typeof el._cur === 'number' ? el._cur : 0;
    cancelAnimationFrame(el._raf);
    if (reduceMotion || from === to) {
      el._cur = to;
      el.textContent = o.format(to);
      return;
    }
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / o.duration);
      const eased = 1 - Math.pow(1 - t, 3);
      let cur = from + (to - from) * eased;
      if (o.integer) cur = Math.round(cur);
      if (t >= 1) cur = to;
      el._cur = cur;
      el.textContent = o.format(cur);
      if (t < 1) el._raf = requestAnimationFrame(tick);
    };
    el._raf = requestAnimationFrame(tick);
  }

  /* ── 列表重新排序動畫（FLIP）──────────────── */
  function flip(container, ordered, duration) {
    const first = new Map(ordered.map((el) => [el, el.getBoundingClientRect().top]));
    ordered.forEach((el) => container.appendChild(el));
    if (reduceMotion) return;
    ordered.forEach((el) => {
      const dy = first.get(el) - el.getBoundingClientRect().top;
      if (!dy) return;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], {
        duration: duration || 650,
        easing: 'cubic-bezier(.22,.8,.3,1)',
      });
    });
  }

  /* ── 即時資料（WebSocket，斷線時改用輪詢）──── */
  const handlers = {};
  function readInitial() {
    const el = document.getElementById('initial-data');
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch { return null; }
  }
  const Live = {
    latest: readInitial(),
    state: 'connecting',
    on(evt, fn) { (handlers[evt] = handlers[evt] || []).push(fn); },
    emit(evt, data) { (handlers[evt] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } }); },
  };

  const STATE_TEXT = { open: '即時連線', connecting: '連線中', closed: '連線中斷，重新連線中' };
  function setState(state) {
    Live.state = state;
    const el = document.getElementById('conn');
    if (el) {
      el.dataset.state = state;
      el.lastElementChild.textContent = STATE_TEXT[state];
    }
    Live.emit('state', state);
  }

  const STATUS_TEXT = { preparing: '尚未開票', counting: '開票中', finished: '開票結束' };
  function paintHeader(p) {
    if (!p) return;
    const box = document.getElementById('m-status');
    if (box) box.dataset.status = p.election.status;
    const chip = document.getElementById('m-chip');
    if (chip) chip.textContent = STATUS_TEXT[p.election.status] || '';
    const up = document.getElementById('updated');
    if (up) up.textContent = fmtTime(p.serverTime);
    paintTicker(p);
  }

  /* ── 跑馬燈：公告 ＋ 最新開出的投開票所 ───── */
  let tickerSig = '';
  function paintTicker(p) {
    const track = document.getElementById('ticker-track');
    if (!track) return;
    const items = [];
    p.announcements.forEach((a) => items.push({ text: (a.level === 'important' ? '【重要】' : '') + a.title, imp: a.level === 'important' }));
    p.recent.slice(0, 3).forEach((r) => items.push({ text: `第 ${r.code} 投開票所（${r.village}）已完成開票`, imp: false }));
    if (!items.length) items.push({ text: '目前沒有最新消息', imp: false });

    const sig = JSON.stringify(items);
    if (sig === tickerSig) return;
    tickerSig = sig;
    const once = items.map((i) => `<span class="ticker-item${i.imp ? ' imp' : ''}">${esc(i.text)}</span>`).join('');
    track.innerHTML = once + once; // 內容重複一次，才能無縫循環
    const chars = items.reduce((n, i) => n + i.text.length, 0);
    track.style.setProperty('--dur', Math.max(24, Math.round(chars * 0.55 + items.length * 6)) + 's');
  }

  function receive(p) {
    if (!p) return;
    const changed = !Live.latest || Live.latest.version !== p.version;
    Live.latest = p;
    paintHeader(p);
    if (changed) Live.emit('results', p);
  }

  let ws = null;
  let retry = 0;
  let pollTimer = null;

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      try {
        const res = await fetch('/api/results', { cache: 'no-store' });
        if (res.ok) receive(await res.json());
      } catch { /* 網路不通時下次再試 */ }
    }, 10000);
  }
  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      retry = 0;
      setState('open');
      stopPolling();
    };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === 'results') receive(msg.payload);
      } catch { /* 忽略格式錯誤的訊息 */ }
    };
    ws.onclose = () => {
      setState('closed');
      startPolling();
      setTimeout(connect, Math.min(15000, 1000 * Math.pow(2, retry++)));
    };
    ws.onerror = () => ws.close();
  }

  // 手機切回分頁時，若連線已斷就立刻重連
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (!ws || ws.readyState > 1)) connect();
  });

  /* ── 啟動 ─────────────────────────────────── */
  const clock = document.getElementById('clock');
  if (clock) {
    const tick = () => { clock.textContent = fmtClock(new Date()); };
    tick();
    setInterval(tick, 1000);
  }
  paintHeader(Live.latest);
  if ('WebSocket' in window) connect();
  else { setState('closed'); startPolling(); }

  window.TEC = { fmtInt, fmtPct, fmtTime, fmtClock, esc, animateNumber, flip, Live, reduceMotion };
})();
