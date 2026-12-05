'use strict';
/** 建立虛構的示範選舉：npm run seed:demo */
const demo = require('../src/services/demo');

demo
  .seed()
  .then((e) => {
    console.log(`已建立示範選舉「${e.name}」（${e.id}），並設為目前選舉。`);
    console.log('接著到後台「總覽」按下「開始開票」，再使用「匯出與工具」模擬開票即可。');
    process.exit(0);
  })
  .catch((err) => {
    console.error('建立失敗：', err.message);
    process.exit(1);
  });
