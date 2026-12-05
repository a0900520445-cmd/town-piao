/* 得票率走勢圖（純 SVG，不依賴外部套件）
   橫軸：開票進度（已開票所／總數）；縱軸：累計得票率 */
(function () {
  'use strict';
  const { esc, fmtPct, fmtInt } = window.TEC;
  const NS = 'http://www.w3.org/2000/svg';
  const W = 760, H = 300, M = { l: 46, r: 20, t: 14, b: 34 };
  const PW = W - M.l - M.r;
  const PH = H - M.t - M.b;

  function mount(box, legendBox) {
    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;

    function draw(snaps, candidates) {
      const cands = [...candidates].sort((a, b) => a.number - b.number);
      legendBox.innerHTML = cands
        .map((c) => `<span><i style="background:${esc(c.partyColor)}"></i>${c.number} 號 ${esc(c.name)}</span>`)
        .join('');

      const points = snaps.filter((s) => s.valid > 0 && s.total > 0);
      if (points.length < 2) {
        box.innerHTML = '<p class="trend-empty">開票進行中，累積兩筆以上資料後會顯示走勢。</p>';
        return;
      }

      const series = cands.map((c) => ({
        c,
        pts: points.map((s) => ({ x: s.done / s.total, y: (s.votes[c.id] || 0) / s.valid })),
      }));
      const maxY = Math.max(...series.flatMap((s) => s.pts.map((p) => p.y)));
      const step = maxY > 0.5 ? 0.1 : maxY > 0.25 ? 0.05 : 0.025;
      const top = Math.max(step * 2, Math.ceil((maxY * 1.08) / step) * step);
      const X = (x) => M.l + x * PW;
      const Y = (y) => M.t + PH - (y / top) * PH;

      let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="各候選人累計得票率走勢圖">`;
      for (let v = 0; v <= top + 1e-9; v += step) {
        svg += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${Y(v)}" y2="${Y(v)}"/>`;
        svg += `<text x="${M.l - 8}" y="${Y(v) + 4}" text-anchor="end">${Math.round(v * 1000) / 10}%</text>`;
      }
      for (let p = 0; p <= 1.0001; p += 0.25) {
        svg += `<text x="${X(p)}" y="${H - 10}" text-anchor="middle">${Math.round(p * 100)}%</text>`;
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

      const svgEl = box.querySelector('svg');
      const guide = svgEl.querySelector('#guide');
      const hit = svgEl.querySelector('#hit');

      function onMove(ev) {
        const rect = svgEl.getBoundingClientRect();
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

        const rows = cands
          .map((c) => ({ c, v: s.votes[c.id] || 0 }))
          .sort((a, b) => b.v - a.v)
          .map((r) => `<div><span><i style="background:${esc(r.c.partyColor)}"></i>${esc(r.c.name)}</span><span>${fmtPct(r.v / s.valid)}（${fmtInt(r.v)}）</span></div>`)
          .join('');
        tip.innerHTML = `<b>已開 ${s.done}／${s.total} 所</b>${rows}`;
        tip.hidden = false;
        const px = (gx / W) * rect.width;
        const left = px + 14 + tip.offsetWidth > rect.width ? px - tip.offsetWidth - 14 : px + 14;
        tip.style.left = left + 20 + 'px';
        tip.style.top = '24px';
      }
      function onLeave() {
        guide.setAttribute('visibility', 'hidden');
        tip.hidden = true;
      }
      hit.addEventListener('pointermove', onMove);
      hit.addEventListener('pointerleave', onLeave);
    }
    return { draw };
  }

  window.TrendChart = { mount };
})();
