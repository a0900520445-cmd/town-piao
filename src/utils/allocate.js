'use strict';

/** 最大餘數法：把整數 total 依權重分給各項，加總剛好等於 total */
function allocateInt(total, weights) {
  const w = weights.reduce((a, b) => a + b, 0);
  if (total <= 0 || w <= 0) return weights.map(() => 0);
  const raw = weights.map((x) => (total * x) / w);
  const out = raw.map(Math.floor);
  const rest = total - out.reduce((a, b) => a + b, 0);
  raw
    .map((r, i) => [r - Math.floor(r), i])
    .sort((a, b) => b[0] - a[0])
    .slice(0, rest)
    .forEach(([, i]) => out[i]++);
  return out;
}

module.exports = { allocateInt };
