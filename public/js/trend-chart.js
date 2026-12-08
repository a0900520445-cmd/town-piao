/* 得票率走勢圖（純 SVG，不依賴外部套件）
   橫軸：開票進度（已開票所／總數）；縱軸：累計得票率
   - 寬度跟著容器走（手機上文字也維持清楚的大小），轉向或縮放時自動重畫
   - 觸控：按住或左右滑動可查看各時間點，不會觸發文字選取或長按選單，上下滑動仍可捲動頁面 */
(function () {
  'use strict';
  const { esc, fmtPct, fmtInt } = window.TEC;
  const NS = 'http://www.w3.org/2000/svg';

  function mount(box, legendBox) {
    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;
    let snaps = null;
    let candidates = null;
    let hideTimer = null;

    // 長按不要跳出選取或選單
    ['contextmenu', 'selectstart', 'dragstart'].forEach((t) => box.addEventListener(t, (e) => e.preventDefault()));

    function layout() {
      const w = Math.max(280, Math.round(box.clientWidth - 40));
      const narrow = w < 520;
      return { W: w, H: narrow ? 250 : 300, M: narrow ? { l: 42, r: 12, t: 12, b: 30 } : { l: 48, r: 20, t: 14, b: 34 } };
    }

    function draw(data, cands) {
      if (data) snaps = data;
      if (cands) candidates = cands;
      if (!snaps || !candidates) return;

      const list = [...candidates].sort((a, b) => a.number - b.number);
      legendBox.innerHTML = list.map((c) => `<span><i style="background:${esc(c.partyColor)}"></i>${c.number} 號 ${esc(c.name)}</span>`).join('');

      const points = snaps.filter((s) => s.valid > 0 && s.total > 0);
      if (points.length < 2) {
        box.innerHTML = '<p class="trend-empty">開票進行中，累積兩筆以上資料後會顯示走勢。</p>';
        return;
      }

      const { W, H, M } = layout();
      const PW = W - M.l - M.r;
      const PH = H - M.t - M.b;
      const series = list.map((c) => ({ c, pts: points.map((s) => ({ x: s.done / s.total, y: (s.votes[c.id] || 0) / s.valid })) }));
      const maxY = Math.max(...series.flatMap((s) => s.pts.map((p) => p.y)));
      const step = maxY > 0.5 ? 0.1 : maxY > 0.25 ? 0.05 : 0.025;
      const top = Math.max(step * 2, Math.ceil((maxY * 1.08) / step) * step);
      const X = (x) => M.l + x * PW;
      const Y = (y) => M.t + PH - (y / top) * PH;

      let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="各候選人累計得票率走勢圖">`;
      for (let v = 0; v <= top + 1e-9; v += step) {
        svg += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${Y(v)}" y2="${Y(v)}"/>`;
        svg += `<text x="${M.l - 6}" y="${Y(v) + 4}" text-anchor="end">${Math.round(v * 1000) / 10}%</text>`;
      }
      for (let p = 0; p <= 1.0001; p += 0.25) {
        svg += `<text x="${X(p)}" y="${H - 8}" text-anchor="${p === 0 ? 'start' : p >= 1 ? 'end' : 'middle'}">${Math.round(p * 100)}%</text>`;
      }
      svg += `<line class="axis" x1="${M.l}" x2="${W - M.r}" y1="${M.t + PH}" y2="${M.t + PH}"/>`;
      series.forEach((s) => {
        const d = s.pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`).join(' ');
        svg += `<path class="line" d="${d}" stroke="${esc(s.c.partyColor)}"/>`;
        const last = s.pts[s.pts.length - 1];
        svg += `<circle cx="${X(last.x)}" cy="${Y(last.y)}" r="4" fill="${esc(s.c.partyColor)}" stroke="#fff" stroke-width="1.5"/>`;
      });
      svg += `<line class="guide" id="guide" x1="0" x2="0" y1="${M.t}" y2="${M.t + PH}" visibility="hidden"/>`;
      svg += `<rect id="hit" x="${M.l}" y="${M.t}" width="${PW}" height="${PH}" fill="transparent"/></svg>`;

      box.innerHTML = svg;
      box.appendChild(tip);
      tip.hidden = true;

      const svgEl = box.querySelector('svg');
      const guide = svgEl.querySelector('#guide');
      const hit = svgEl.querySelector('#hit');

      function show(ev) {
        clearTimeout(hideTimer);
        const rect = svgEl.getBoundingClientRect();
        const boxRect = box.getBoundingClientRect();
        const sx = ((ev.clientX - rect.left) / rect.width) * W;
        const target = (sx - M.l) / PW;
        let best = 0;
        points.forEach((s, i) => {
          if (Math.abs(s.done / s.total - target) < Math.abs(points[best].done / points[best].total - target)) best = i;
        });
        const s = points[best];
        const gx = X(s.done / s.total);
        guide.setAttribute('x1', gx);
        guide.setAttribute('x2', gx);
        guide.setAttribute('visibility', 'visible');

        const rows = list
          .map((c) => ({ c, v: s.votes[c.id] || 0 }))
          .sort((a, b) => b.v - a.v)
          .map((r) => `<div><span><i style="background:${esc(r.c.partyColor)}"></i>${esc(r.c.name)}</span><span>${fmtPct(r.v / s.valid)}（${fmtInt(r.v)}）</span></div>`)
          .join('');
        tip.innerHTML = `<b>已開 ${s.done}／${s.total} 所</b>${rows}`;
        tip.hidden = false;
        const px = rect.left - boxRect.left + (gx / W) * rect.width;
        const w = tip.offsetWidth;
        let left = px + 14;
        if (left + w > boxRect.width - 4) left = px - w - 14;
        tip.style.left = Math.max(4, left) + 'px';
        tip.style.top = '8px';
      }
      function hide() {
        guide.setAttribute('visibility', 'hidden');
        tip.hidden = true;
      }

      hit.addEventListener('pointerdown', show);
      hit.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' || ev.buttons || ev.pointerType === 'touch') show(ev); });
      hit.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') hide(); });
      // 手指離開後，讓資料再停留一下才收起來
      const later = () => { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 2200); };
      hit.addEventListener('pointerup', (ev) => { if (ev.pointerType !== 'mouse') later(); });
      hit.addEventListener('pointercancel', later);
    }

    // 容器寬度改變（轉向、視窗縮放）時重畫
    let resizeTimer = null;
    let lastW = 0;
    const redraw = () => {
      const w = box.clientWidth;
      if (Math.abs(w - lastW) < 2) return;
      lastW = w;
      draw();
    };
    if ('ResizeObserver' in window) new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(redraw, 120); }).observe(box);
    else window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(redraw, 120); });

    return { draw };
  }

  window.TrendChart = { mount };
})();
