(function () {
  'use strict';
  const A = window.A;
  const view = document.getElementById('view');
  let timer = null;

  view.innerHTML = `
    <div class="panel"><div class="panel-h"><h2>匯出報表</h2></div><div class="panel-b">
      <p class="muted" style="margin-bottom:12px">下載的 CSV 已加上 UTF-8 標記，可直接用 Excel 開啟。</p>
      <div class="toolbar" style="margin:0">
        <a class="btn" href="/admin/api/tools/export/results.csv">下載開票結果彙總</a>
        <a class="btn" href="/admin/api/tools/export/stations.csv">下載各投開票所明細</a>
      </div></div></div>

    <div class="panel"><div class="panel-h"><h2>模擬開票</h2></div><div class="panel-b">
      <p class="muted" style="margin-bottom:12px">隨機挑選尚未完成的投開票所，產生擬真的票數並標示為開票完成，前台會即時跳動。用於教育訓練、展示與壓力測試。<b>請勿在正式選舉使用。</b></p>
      <div class="sim-box">
        <div class="field"><label for="steps">每次開出幾所</label><input id="steps" type="number" min="1" max="50" value="1"></div>
        <button class="btn btn-primary" id="step">開出一批</button>
        <div class="field"><label for="every">自動模擬間隔（秒）</label><input id="every" type="number" min="1" max="120" value="4"></div>
        <button class="btn" id="auto">開始自動模擬</button>
        <span class="muted" id="sim-state"></span>
      </div></div></div>

    <div class="panel"><div class="panel-h"><h2>示範與重設</h2></div><div class="panel-b">
      <div class="toolbar" style="margin:0 0 10px">
        <button class="btn" id="seed">建立示範選舉（虛構的青嵐鎮）</button>
        <button class="btn btn-danger" id="reset">清除目前選舉的所有開票資料</button>
      </div>
      <p class="muted" style="font-size:13px">建立示範選舉會新增一個選舉並設為目前選舉，不會刪除其他選舉。清除開票資料會把所有投開票所退回未開票、移除得票與走勢紀錄，選舉狀態回到「準備中」。</p>
    </div></div>`;

  const stepBtn = document.getElementById('step');
  const autoBtn = document.getElementById('auto');
  const state = document.getElementById('sim-state');

  async function step() {
    const r = await A.api('POST', '/tools/simulate', { steps: Number(document.getElementById('steps').value) || 1 });
    state.textContent = `本批開出 ${r.counted} 所，剩餘 ${r.remaining} 所`;
    return r;
  }
  function stopAuto() {
    clearInterval(timer);
    timer = null;
    autoBtn.textContent = '開始自動模擬';
  }

  stepBtn.addEventListener('click', async () => {
    try { await step(); } catch (err) { A.fail(err); }
  });
  autoBtn.addEventListener('click', async () => {
    if (timer) { stopAuto(); return; }
    if (!(await A.confirm('將依設定的間隔持續開出投開票所，直到全部開完。確定開始？', { title: '自動模擬開票', okText: '開始' }))) return;
    autoBtn.textContent = '停止自動模擬';
    const every = Math.max(1, Number(document.getElementById('every').value) || 4) * 1000;
    const run = async () => {
      try {
        const r = await step();
        if (r.remaining <= 0) { stopAuto(); A.toast('所有投開票所已開完', 'ok'); }
      } catch (err) { stopAuto(); A.fail(err); }
    };
    run();
    timer = setInterval(run, every);
  });

  document.getElementById('seed').addEventListener('click', async () => {
    if (!(await A.confirm('要建立一個虛構的示範選舉，並設為目前選舉嗎？', { title: '建立示範選舉', okText: '建立' }))) return;
    try { await A.api('POST', '/tools/seed-demo'); A.toast('已建立示範選舉', 'ok'); } catch (err) { A.fail(err); }
  });
  document.getElementById('reset').addEventListener('click', async () => {
    if (!(await A.confirm('將清除目前選舉的所有開票結果、當選標示與走勢紀錄，且無法復原。確定要重設嗎？', { title: '清除開票資料', okText: '清除', danger: true }))) return;
    stopAuto();
    try { await A.api('POST', '/tools/reset-counting'); A.toast('已清除開票資料', 'ok'); } catch (err) { A.fail(err); }
  });
  window.addEventListener('beforeunload', stopAuto);
})();
