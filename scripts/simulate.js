'use strict';
/**
 * 命令列模擬開票：npm run simulate -- --interval 5 --batch 1
 *   --interval  每隔幾秒開出一批（預設 5）
 *   --batch     每批開幾個投開票所（預設 1）
 * 此程式與網站是不同的行程，網站會在下一次定時比對（POLL_INTERVAL_MS）時把變化推播出去。
 * 想要立即推播，請改用後台「匯出與工具」裡的模擬功能。
 */
const simulate = require('../src/services/simulate');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) || fallback : fallback;
};
const interval = arg('interval', 5);
const batch = arg('batch', 1);

(async function loop() {
  try {
    const out = await simulate.step(batch, 'cli-simulator');
    console.log(`[${new Date().toLocaleTimeString()}] 開出 ${out.counted} 所，剩餘 ${out.remaining} 所`);
    if (out.remaining <= 0) {
      console.log('所有投開票所皆已開完。');
      process.exit(0);
    }
  } catch (err) {
    console.error('模擬失敗：', err.message);
    process.exit(1);
  }
  setTimeout(loop, interval * 1000);
})();
