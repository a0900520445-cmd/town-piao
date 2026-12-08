'use strict';
/**
 * 端對端冒煙測試：用記憶體內的 Supabase 替身啟動完整伺服器，
 * 走過「登入 → 建立選舉 → 開票 → 即時推播 → 宣布當選 → 匯出」整個流程。
 * 執行：npm test
 */
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = 'http://fake.local';
process.env.SUPABASE_SERVICE_KEY = 'fake';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'correct-horse-battery';
process.env.POLL_INTERVAL_MS = '3000';

const http = require('http');
const WebSocket = require('ws');
const fake = require('./fake-supabase');

const dbPath = require.resolve('../src/db');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fake };

const app = require('../src/app');
const realtime = require('../src/realtime');
const bootstrap = require('../src/services/bootstrap');
const autocount = require('../src/services/autocount');

let passed = 0;
let failed = 0;
function check(cond, name, extra) {
  if (cond) { passed++; console.log('  ✓', name); } else { failed++; console.log('  ✗', name, extra !== undefined ? '→ ' + JSON.stringify(extra) : ''); }
}
const section = (t) => console.log('\n' + t);

async function main() {
  await bootstrap.run();
  const server = http.createServer(app);
  realtime.attach(server);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;

  let cookie = '';
  async function req(method, path, body, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    const ck = opts.cookie === undefined ? cookie : opts.cookie;
    if (ck) headers.cookie = ck;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  const api = (m, p, b, o) => req(m, '/admin/api' + p, b, o);

  const villageStations = async (name) => (await req('GET', '/api/villages/' + encodeURIComponent(name))).json.stations;
  const everyStation = async () => {
    const vs = (await req('GET', '/api/villages')).json.villages;
    return (await Promise.all(vs.map((v) => villageStations(v.name)))).flat();
  };

  section('基本');
  let r = await req('GET', '/healthz');
  check(r.status === 200 && r.text === 'ok', 'healthz');
  r = await req('GET', '/');
  check(r.status === 503 && r.text.includes('目前沒有進行中的選舉'), '尚無選舉時前台顯示提示頁');
  r = await req('GET', '/api/results');
  check(r.status === 200 && r.json === null, 'API 在沒有選舉時回傳 null');
  r = await req('GET', '/nope');
  check(r.status === 404 && r.text.includes('找不到'), '404 頁面');

  section('登入與權限');
  r = await req('POST', '/admin/login', { username: 'admin', password: 'wrong-password' });
  check(r.status === 401, '密碼錯誤回傳 401');
  r = await req('GET', '/admin/dashboard');
  check(r.status === 302 && r.headers.get('location').startsWith('/admin/login'), '未登入導向登入頁');
  r = await api('GET', '/me');
  check(r.status === 401, '未登入呼叫後台 API 回傳 401');
  r = await req('POST', '/admin/login', { username: 'admin', password: 'correct-horse-battery' });
  check(r.status === 200 && r.json.ok, '登入成功');
  cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  check(cookie.startsWith('tec_session='), '取得登入 Cookie');
  r = await api('POST', '/tools/seed-demo', {}, { headers: { origin: 'http://evil.example' } });
  check(r.status === 403, '跨站來源的寫入請求被擋下');

  section('建立示範選舉');
  r = await api('POST', '/tools/seed-demo', {});
  check(r.status === 200 && r.json.ok, '建立示範選舉');
  r = await req('GET', '/api/results');
  let res = r.json;
  check(res.candidates.length === 4, '4 位候選人', res.candidates.length);
  check(res.progress.total === 27 && res.progress.done === 0, '27 個投開票所，尚未開票', res.progress);
  check(res.election.status === 'preparing' && res.election.isDemo === true, '準備中且標示為示範');
  r = await api('POST', `/candidates/${res.candidates[0].id}/elect`, { elected: true });
  check(r.status === 409 && r.json.error.includes('尚未開始開票'), '尚未開票時不能宣布當選');
  const demoElectors = res.turnout.electors;
  check(demoElectors > 20000, '總選舉人數已加總', demoElectors);

  section('候選人照片（上限 10 MB）');
  const upload = async (mb, type = 'image/jpeg') => {
    const fd = new FormData();
    fd.append('photo', new Blob([Buffer.alloc(mb * 1024 * 1024, 1)], { type }), 'p.jpg');
    const rr = await fetch(`${base}/admin/api/candidates/${res.candidates[0].id}/photo`, { method: 'POST', headers: { cookie }, body: fd });
    return { status: rr.status, json: await rr.json().catch(() => null) };
  };
  let up = await upload(5);
  check(up.status === 200 && up.json.photoUrl.includes('example.test'), '5 MB 照片可以上傳', up);
  up = await upload(9.5);
  check(up.status === 200, '接近 10 MB 的照片可以上傳', up.status);
  up = await upload(11);
  check(up.status === 413 && up.json.error.includes('10 MB'), '超過 10 MB 的照片被拒絕', up);
  up = await upload(1, 'application/pdf');
  check(up.status === 422, '非圖片檔案被拒絕', up.status);

  for (const p of ['/', '/villages', '/news', '/about', '/candidates/' + res.candidates[0].id]) {
    r = await req('GET', p);
    check(r.status === 200 && r.text.includes('115年青嵐鎮鎮長選舉'), `前台頁面 ${p.slice(0, 22)}`, r.status);
  }
  check((await req('GET', '/')).text.includes('非真實選舉結果'), '示範資料提示條');
  check((await req('GET', '/candidates/not-a-uuid')).status === 404, '無效的候選人編號回傳 404');

  section('開票作業');
  r = await api('GET', '/count');
  const stations = r.json.stations;
  check(r.status === 200 && stations.length === 27, '開票作業清單');
  const cands = r.json.candidates;
  const st0 = stations[0];
  const votes = Object.fromEntries(cands.map((c, i) => [c.id, 50 * (i + 1)]));
  r = await api('PUT', '/count/' + st0.id, { votes, invalid: 10, status: 'done' });
  check(r.status === 409 && r.json.error.includes('尚未開始開票'), '尚未開始開票時禁止輸入');

  r = await api('POST', `/elections/${res.election.id}/status`, { status: 'counting' });
  check(r.status === 200 && r.json.status === 'counting', '開始開票');

  // 開啟 WebSocket，之後的變動都應即時收到
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
  const messages = [];
  ws.on('message', (d) => messages.push(JSON.parse(d)));
  await new Promise((ok) => ws.on('open', ok));
  await new Promise((ok) => setTimeout(ok, 150));
  check(messages.length >= 1 && messages[0].type === 'results', 'WebSocket 連線後立即收到目前結果');

  r = await api('PUT', '/count/' + st0.id, { votes, invalid: 10, status: 'counting' });
  check(r.status === 200, '輸入票數（開票中）');
  r = await req('GET', '/api/results');
  check(r.json.progress.done === 0 && r.json.progress.counting === 1 && r.json.turnout.valid === 500, '「輸入票數」的暫計票數即時顯示在前台', r.json.progress);
  check(r.json.turnout.rate === 0, '暫計中的投開票所不計入投票率');
  const vv = (await req('GET', '/api/villages')).json.villages.find((v) => v.name === '中山里');
  const vvSt = await villageStations('中山里');
  check(vv.valid === 500 && vv.doneCount === 0 && vvSt.find((x) => x.status === 'counting').votes !== null, '各里頁面也包含暫計票數');

  r = await api('PUT', '/count/' + st0.id, { votes: Object.fromEntries(cands.map((c) => [c.id, 5000])), invalid: 0, status: 'done' });
  check(r.status === 422 && r.json.error.includes('超過選舉人數'), '投票數超過選舉人數時拒絕');

  const stale = st0.updatedAt;
  r = await api('PUT', '/count/' + st0.id, { votes, invalid: 10, status: 'done', expectedUpdatedAt: stale });
  check(r.status === 409, '樂觀鎖：資料已被更新過時拒絕覆蓋', r.status);

  const detail = (await api('GET', '/count/' + st0.id)).json;
  const before = messages.length;
  r = await api('PUT', '/count/' + st0.id, { votes, invalid: 10, status: 'done', expectedUpdatedAt: detail.station.updatedAt });
  check(r.status === 200 && r.json.station.status === 'done', '完成第一個投開票所');
  await new Promise((ok) => setTimeout(ok, 150));
  const pushed = messages.slice(before).filter((m) => m.type === 'results');
  check(pushed.length >= 1 && pushed[pushed.length - 1].payload.progress.done === 1, 'WebSocket 即時推播最新結果');

  r = await req('GET', '/api/results');
  res = r.json;
  const total = 50 + 100 + 150 + 200;
  check(res.turnout.valid === total && res.turnout.invalid === 10, '有效票與無效票加總正確', res.turnout);
  const byNum = Object.fromEntries(res.candidates.map((c) => [c.number, c]));
  check(byNum[4].votes === 200 && byNum[4].rank === 1 && byNum[1].rank === 4, '名次依得票排序', res.candidates.map((c) => [c.number, c.rank]));
  check(Math.abs(byNum[4].share - 0.4) < 1e-9, '得票率計算正確', byNum[4].share);
  check(res.leader.lead === 50 && res.leader.secured === false, '領先票差與是否確定當選', res.leader);
  check(res.recent.length === 1 && res.recent[0].leaderId === byNum[4].id, '最新開出清單');

  section('模擬開票與彙整');
  r = await api('POST', '/tools/simulate', { steps: 10 });
  check(r.status === 200 && r.json.counted === 10, '模擬開出 10 所', r.json);
  r = await api('POST', '/tools/simulate', { steps: 50 });
  check(r.json.remaining === 0, '模擬開完所有投開票所', r.json);
  res = (await req('GET', '/api/results')).json;
  check(res.progress.done === 27 && res.progress.percent === 1, '全部開票完成', res.progress);
  const sumVotes = res.candidates.reduce((a, c) => a + c.votes, 0);
  check(sumVotes === res.turnout.valid, '各候選人得票加總等於有效票', [sumVotes, res.turnout.valid]);
  check(Math.abs(res.candidates.reduce((a, c) => a + c.share, 0) - 1) < 1e-9, '得票率加總為 100%');
  check(res.turnout.rate > 0.5 && res.turnout.rate < 0.9, '投票率合理', res.turnout.rate);
  check(res.leader.secured === true, '全部開完後可確定當選');

  const vill = (await req('GET', '/api/villages')).json;
  check(vill.villages.length === 6, '6 個里', vill.villages.length);
  const vSum = vill.villages.reduce((a, v) => a + v.valid, 0);
  check(vSum === res.turnout.valid, '各里有效票加總等於全鎮', [vSum, res.turnout.valid]);
  const vDetail = await Promise.all(vill.villages.map(async (v) => (await villageStations(v.name)).length === v.stationCount));
  check(vDetail.every(Boolean), '各里的投開票所明細筆數與彙整一致');
  const trend = (await req('GET', '/api/trend')).json;
  check(trend.length >= 3 && trend[trend.length - 1].done === 27, '走勢快照已記錄', trend.length);
  const t0 = trend[0];
  check(Object.values(t0.votes).reduce((a, b) => a + b, 0) === t0.valid, '快照票數與有效票一致');

  section('當選與結束');
  const winner = [...res.candidates].sort((a, b) => b.votes - a.votes)[0];
  r = await api('POST', `/candidates/${winner.id}/elect`, { elected: true });
  check(r.status === 200 && r.json.isElected, '開票進行中即可自行宣布當選');
  r = await api('POST', `/candidates/${winner.id}/elect`, { elected: false });
  check(r.status === 200 && !r.json.isElected, '撤銷當選');
  r = await api('POST', `/candidates/${res.candidates[0].id}`, {});
  check(r.status === 404, '未定義的路由回傳 404 JSON');
  r = await api('DELETE', `/candidates/${winner.id}`);
  check(r.status === 409 && r.json.error.includes('已有開票資料'), '已有票數的候選人不能刪除');
  r = await api('POST', `/elections/${res.election.id}/status`, { status: 'finished' });
  check(r.status === 200, '結束開票');
  r = await api('PUT', '/count/' + st0.id, { votes, invalid: 10, status: 'done' });
  check(r.status === 409, '結束後鎖定開票結果');
  r = await api('POST', '/stations', { code: '9001', name: 'x', village: 'y', electors: 1 });
  check(r.status === 409, '選舉已結束，不能再新增投開票所', r.status);
  r = await api('POST', `/candidates/${winner.id}/elect`, { elected: true });
  check(r.status === 200 && r.json.isElected, '宣布當選');
  const other = res.candidates.find((c) => c.id !== winner.id);
  r = await api('POST', `/candidates/${other.id}/elect`, { elected: true });
  r = await req('GET', '/api/results');
  check(r.json.candidates.filter((c) => c.isElected).length === 1 && r.json.candidates.find((c) => c.id === other.id).isElected, '同時只會有一位當選人');
  await api('POST', `/candidates/${winner.id}/elect`, { elected: true });

  section('匯出');
  r = await api('GET', '/tools/export/results.csv');
  const raw = new Uint8Array(await (await fetch(base + '/admin/api/tools/export/results.csv', { headers: { cookie } })).arrayBuffer());
  check(r.status === 200 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf && r.text.includes('有效票數'), '彙總 CSV（含 UTF-8 BOM）');
  r = await api('GET', '/tools/export/stations.csv');
  check(r.status === 200 && r.text.split('\r\n').length >= 29, '明細 CSV 列數', r.text.split('\r\n').length);

  section('帳號與角色權限');
  r = await api('POST', '/users', { username: 'op1', displayName: '開票員甲', role: 'operator', password: 'short' });
  check(r.status === 422, '密碼太短被拒絕');
  r = await api('POST', '/users', { username: 'op1', displayName: '開票員甲', role: 'operator', password: 'operator-pass-1' });
  check(r.status === 201, '建立開票人員帳號');
  r = await api('POST', '/users', { username: 'op1', displayName: '重複', role: 'operator', password: 'operator-pass-1' });
  check(r.status === 409, '帳號重複被拒絕');
  const adminCookie = cookie;
  r = await req('POST', '/admin/login', { username: 'op1', password: 'operator-pass-1' }, { cookie: '' });
  const opCookie = (r.headers.get('set-cookie') || '').split(';')[0];
  check(r.status === 200 && opCookie, '開票人員登入');
  cookie = opCookie;
  check((await api('GET', '/users')).status === 403, '開票人員不能管理帳號');
  check((await api('POST', '/tools/reset-counting', {})).status === 403, '開票人員不能重設資料');
  check((await api('POST', '/candidates', { number: 9, name: 'x', party: 'y', partyColor: '#000000' })).status === 403, '開票人員不能新增候選人');
  check((await api('GET', '/count')).status === 200, '開票人員可以進入開票作業');
  r = await req('GET', '/admin/users');
  check(r.status === 302 && r.headers.get('location') === '/admin/dashboard', '開票人員被導回總覽');
  cookie = adminCookie;
  const users = (await api('GET', '/users')).json;
  const me = users.find((u) => u.username === 'admin');
  r = await api('PUT', '/users/' + me.id, { displayName: '系統管理員', role: 'operator', isActive: true, password: '' });
  check(r.status === 409, '不能降低自己的權限');
  const op = users.find((u) => u.username === 'op1');
  r = await api('PUT', '/users/' + op.id, { displayName: '開票員甲', role: 'operator', isActive: false, password: '' });
  check(r.status === 200, '停用帳號');
  r = await req('GET', '/admin/api/me', undefined, { cookie: opCookie });
  check(r.status === 401, '停用後該帳號的登入立即失效');
  r = await req('POST', '/admin/login', { username: 'op1', password: 'operator-pass-1' }, { cookie: '' });
  check(r.status === 401, '停用的帳號無法登入');

  section('公告與重設');
  r = await api('POST', '/announcements', { title: '開票所異動通知', body: '第 9001 所移至活動中心', level: 'important', pinned: true, published: true });
  check(r.status === 201, '新增重要公告');
  res = (await req('GET', '/api/results')).json;
  check(res.announcements[0].title === '開票所異動通知' && res.announcements[0].level === 'important', '公告出現在即時資料（跑馬燈）');
  check((await req('GET', '/news')).text.includes('開票所異動通知'), '公告頁顯示');
  r = await api('POST', '/tools/reset-counting', {});
  check(r.status === 200, '清除開票資料');
  res = (await req('GET', '/api/results')).json;
  check(res.progress.done === 0 && res.turnout.valid === 0 && res.election.status === 'preparing' && !res.candidates.some((c) => c.isElected), '重設後回到準備中', res.progress);
  check((await req('GET', '/api/trend')).json.length === 0, '走勢紀錄已清除');

  section('投開票所管理');
  r = await api('GET', '/stations');
  const baseTotal = r.json.election.totalElectors;
  check(r.json.remaining === 0 && r.json.allocated === baseTotal, '各所合計剛好等於總選舉人數（已滿）', [r.json.allocated, baseTotal]);
  r = await api('POST', '/stations', { code: '8000', name: '超額測試', village: '測試里', electors: 1 });
  check(r.status === 422 && r.json.error.includes('超過總選舉人數') && r.json.error.includes('最多還能設定 0 人'), '已額滿時再新增投開票所會被拒絕並說明剩餘人數', r.json);
  r = await api('PUT', '/stations/total', { totalElectors: 100 });
  check(r.status === 422 && r.json.error.includes('不可小於'), '總選舉人數不可小於已分配人數', r.json);
  r = await api('PUT', '/stations/total', { totalElectors: baseTotal + 1000 });
  check(r.status === 200, '調高總選舉人數');
  r = await api('GET', '/stations');
  check(r.json.remaining === 1000, '剩餘可分配人數', r.json.remaining);
  r = await api('POST', '/stations/import', { text: '9001,測試國小第1投開票所,測試里,500\n9002,測試國小第2投開票所,測試里,abc' });
  check(r.status === 422 && r.json.error.includes('第 2 行'), '匯入時指出錯誤的行號', r.json);
  r = await api('POST', '/stations/import', { text: '代碼,名稱,里別,選舉人數\n9001,測試國小第1投開票所,測試里,500\n9002\t測試國小第2投開票所\t測試里\t450' });
  check(r.status === 200 && r.json.imported === 2, '批次匯入（含標題列與 Tab 分隔）', r.json);
  r = await api('GET', '/stations');
  check(r.json.stations.length === 29 && r.json.remaining === 50, '投開票所已增加，剩餘 50 人', [r.json.stations.length, r.json.remaining]);
  r = await api('POST', '/stations/import', { text: '9003,超量,測試里,51' });
  check(r.status === 422 && r.json.error.includes('超出 1 人'), '匯入超過總人數時說明超出多少人', r.json);
  r = await api('POST', '/stations', { code: '9003', name: '最後一所', village: '測試里', electors: 51 });
  check(r.status === 422 && r.json.error.includes('最多還能設定 50 人'), '新增時提示最多還能設定幾人', r.json);
  r = await api('POST', '/stations', { code: '9003', name: '最後一所', village: '測試里', electors: 50 });
  check(r.status === 201, '剛好填滿總選舉人數');
  r = await api('GET', '/stations');
  check(r.json.remaining === 0, '剩餘 0 人（已滿）', r.json.remaining);

  // 自動分配
  const sumOf = async () => (await api('GET', '/stations')).json;
  r = await api('POST', '/stations/distribute', { total: 30000, mode: 'even', scope: 'all' });
  let sd = await sumOf();
  const el = sd.stations.map((x) => x.electors);
  check(r.status === 200 && sd.allocated === 30000 && sd.election.totalElectors === 30000, '平均分配：各所加總剛好等於總數', [sd.allocated, sd.election.totalElectors]);
  check(Math.max(...el) - Math.min(...el) <= 1, '平均分配：各所最多相差 1 人', [Math.max(...el), Math.min(...el)]);
  r = await api('POST', '/stations/distribute', { total: 31001, mode: 'random', scope: 'all' });
  sd = await sumOf();
  check(r.status === 200 && sd.allocated === 31001 && new Set(sd.stations.map((x) => x.electors)).size > 5, '隨機分配：加總正確且各所不同', sd.allocated);
  r = await api('POST', '/stations/distribute', { total: 40000, mode: 'proportional', scope: 'all' });
  sd = await sumOf();
  check(r.status === 200 && sd.allocated === 40000, '依比例縮放到新的總數', sd.allocated);
  r = await api('POST', '/stations/distribute', { total: 40000, mode: 'even', scope: 'empty' });
  check(r.status === 422, '沒有人數為 0 的投開票所時，「只分配 0 人的」會被拒絕', r.json);
  const one = sd.stations[3];
  await api('PUT', '/stations/' + one.id, { code: one.code, name: one.name, village: one.village, electors: 0 });
  r = await api('POST', '/stations/distribute', { total: 40000, mode: 'even', scope: 'empty' });
  sd = await sumOf();
  check(r.status === 200 && sd.allocated === 40000 && sd.stations[3].electors === one.electors, '只分配給 0 人的投開票所，其餘不變', [sd.allocated, sd.stations[3].electors, one.electors]);
  r = await api('POST', '/stations/distribute', { total: 10, mode: 'even', scope: 'all' });
  check(r.status === 422, '總人數少於投開票所數量時拒絕', r.json);
  await api('POST', '/stations/distribute', { total: 29410, mode: 'even', scope: 'all' });

  // 單一投開票所可以超過 10 萬人
  r = await api('PUT', '/stations/total', { totalElectors: 5_000_000 });
  r = await api('POST', '/stations', { code: '7777', name: '大型投開票所', village: '測試里', electors: 250000 });
  check(r.status === 201 && r.json.electors === 250000, '單一投開票所可超過 10 萬人（25 萬）', r.json);
  const bigId = r.json.id;
  r = await api('POST', '/stations', { code: '7778', name: '超大型', village: '測試里', electors: 100_000_001 });
  check(r.status === 422, '上限為 1 億人，超過仍會擋下', r.status);
  await api('DELETE', '/stations/' + bigId);
  r = await api('PUT', '/stations/total', { totalElectors: 29410 });
  check(r.status === 200, '還原總選舉人數');


  section('自動開票');
  const info = (await api('GET', '/auto')).json;
  const ac = info.candidates;
  const T = { [ac[0].id]: 9000, [ac[1].id]: 7000, [ac[2].id]: 5000, [ac[3].id]: 3000 };
  r = await api('POST', '/auto/start', { targets: T, invalid: 400, minutes: 1, finishAction: 'declare', winnerId: ac[1].id });
  check(r.status === 422 && r.json.error.includes('最高'), '預設當選人不是最高票時拒絕', r.json);
  r = await api('POST', '/auto/start', { targets: Object.fromEntries(ac.map((c) => [c.id, 20000])), invalid: 0, minutes: 1, finishAction: 'none' });
  check(r.status === 422, '最高票平手時拒絕', r.json);
  r = await api('POST', '/auto/start', { targets: { [ac[0].id]: 40000, [ac[1].id]: 30000, [ac[2].id]: 1, [ac[3].id]: 1 }, invalid: 0, minutes: 1, finishAction: 'none' });
  check(r.status === 422 && r.json.error.includes('92%'), '總票數超過選舉人數上限時拒絕', r.json && r.json.error);
  r = await api('POST', '/auto/start', { targets: T, invalid: 400, minutes: 0.1, finishAction: 'none' });
  check(r.status === 422, '開票時間太短時拒絕');

  // 含 15 萬、30 萬人的大型投開票所，最終票數仍要精準分配且不超過各所人數
  const bigSt = [150000, 300000, 80000, 120000].map((e, i) => ({ id: 'big' + i, village: 'V' + (i % 2), electors: e }));
  const bigC = [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }];
  const bigT = { c1: 260000, c2: 190000, c3: 70000 };
  const bigPlan = autocount.buildPlan({ stations: bigSt, candidates: bigC, targets: bigT, invalidTotal: 12000, volatility: 'high', pace: 'bursty', seed: 7 });
  const colSum = (id) => bigPlan.stations.reduce((a, s) => a + s.v[bigPlan.cands.indexOf(id)], 0);
  check(['c1', 'c2', 'c3'].every((id) => colSum(id) === bigT[id]) && bigPlan.stations.reduce((a, s) => a + s.invalid, 0) === 12000, '大型投開票所：各候選人與無效票加總精準', bigPlan.stations.map((s) => s.v));
  check(bigPlan.stations.every((s, i) => s.v.reduce((a, b) => a + b, 0) + s.invalid <= bigSt[i].electors), '大型投開票所：每一所不超過選舉人數');

  const startAuto = async (extra) => {
    const out = await api('POST', '/auto/start', { targets: T, invalid: 400, minutes: 1, finishAction: 'declare', winnerId: ac[0].id, volatility: 'high', pace: 'bursty', ...extra });
    const st = (await api('GET', '/auto')).json;
    return { out, st, t0: Date.parse(st.plan.startedAt) };
  };
  let run = await startAuto();
  check(run.out.status === 200 && run.st.running && run.st.plan.status === 'running', '開始自動開票');
  let cnt = (await api('GET', '/count')).json;
  check(cnt.autoRunning === true, '開票作業頁知道自動開票進行中');
  r = await api('PUT', '/count/' + cnt.stations[0].id, { votes: {}, invalid: 0, status: 'counting' });
  check(r.status === 409 && r.json.error.includes('自動開票進行中'), '自動開票期間鎖定手動輸入');
  r = await api('POST', `/elections/${info.election.id}/status`, { status: 'finished' });
  check(r.status === 409, '自動開票期間不能直接結束選舉');
  r = await api('POST', '/auto/start', { targets: T, invalid: 400, minutes: 1, finishAction: 'none' });
  check(r.status === 409, '不能同時開始兩個自動開票');
  const anySt = (await api('GET', '/stations')).json.stations[0];
  r = await api('PUT', '/stations/' + anySt.id, { code: anySt.code, name: anySt.name, village: anySt.village, electors: anySt.electors });
  check(r.status === 409, '自動開票期間不能調整選舉人數');
  r = await api('POST', '/stations/distribute', { total: 30000, mode: 'even', scope: 'all' });
  check(r.status === 409, '自動開票期間不能重新分配');

  const snapAt = async (frac) => {
    await autocount.tick(run.t0 + frac * 60000);
    return (await req('GET', '/api/results')).json;
  };
  const series = [];
  for (const f of [0.1, 0.25, 0.4, 0.55, 0.7, 0.85]) series.push(await snapAt(f));
  const votesOf = (x, id) => x.candidates.find((c) => c.id === id).votes;
  let mono = true;
  let bound = true;
  let consistent = true;
  for (let i = 0; i < series.length; i++) {
    ac.forEach((c) => {
      if (votesOf(series[i], c.id) > T[c.id]) bound = false;
      if (i && votesOf(series[i], c.id) < votesOf(series[i - 1], c.id)) mono = false;
    });
    if (series[i].candidates.reduce((a, c) => a + c.votes, 0) !== series[i].turnout.valid) consistent = false;
  }
  check(mono, '各候選人票數隨時間只增不減');
  check(bound, '過程中票數不會超過設定的最終票數');
  check(consistent, '每個時間點有效票等於各候選人加總');
  check(series[5].turnout.valid > series[0].turnout.valid && series[0].turnout.valid > 0, '票數隨時間成長', series.map((x) => x.turnout.valid));
  check(series.some((x) => x.progress.counting > 0) && series[5].progress.done > series[0].progress.done, '投開票所陸續進入開票中並完成');
  const steps = series.slice(1).map((x, i) => x.turnout.valid - series[i].turnout.valid);
  check(Math.max(...steps) > Math.min(...steps) * 1.15, '各時段增加的票數不同（忽快忽慢）', steps);

  const fin = await snapAt(1.02);
  check(ac.every((c) => votesOf(fin, c.id) === T[c.id]), '時間到時各候選人剛好達到設定的最終票數', fin.candidates.map((c) => c.votes));
  check(fin.turnout.invalid === 400, '無效票剛好達到設定值', fin.turnout.invalid);
  check(fin.progress.done === fin.progress.total && fin.progress.counting === 0, '全部投開票所完成開票');
  check(fin.election.status === 'finished' && fin.candidates.find((c) => c.id === ac[0].id).isElected, '完成後自動結束開票並宣布預設當選人');
  const finStations = await everyStation();
  const over = finStations.filter((s) => s.valid + s.invalid > s.electors);
  check(over.length === 0, '每個投開票所的投票數都不超過選舉人數');
  const stFin = (await api('GET', '/stations')).json.stations[0];
  const castFin = finStations.find((x) => x.id === stFin.id);
  r = await api('PUT', '/stations/' + stFin.id, { code: stFin.code, name: stFin.name, village: stFin.village, electors: 1 });
  check(r.status === 422 && r.json.error.includes('已開出'), '選舉人數不可低於已開出的票數', [r.status, castFin.valid + castFin.invalid]);
  check((await api('GET', '/auto')).json.plan.status === 'finished' && (await api('GET', '/auto')).json.running === false, '計畫標示為已完成');

  // 重設後：「不自動結束」＋「停止後手動接手」
  await api('POST', '/tools/reset-counting', {});
  run = await startAuto({ finishAction: 'none', winnerId: null, pace: 'late' });
  check(run.out.status === 200, '重新開始自動開票（不自動宣布）');
  const mid = await snapAt(0.5);
  r = await api('POST', '/auto/stop', {});
  check(r.status === 200 && (await api('GET', '/auto')).json.running === false, '停止自動開票');
  const afterStop = (await req('GET', '/api/results')).json;
  check(afterStop.turnout.valid === mid.turnout.valid && afterStop.election.status === 'counting', '停止後票數維持原狀、仍在開票中');
  await autocount.tick(run.t0 + 70000);
  check((await req('GET', '/api/results')).json.turnout.valid === mid.turnout.valid, '停止後時間再推進也不會繼續加票');
  cnt = (await api('GET', '/count')).json;
  const pendingSt = cnt.stations.find((x) => x.status === 'pending');
  r = await api('PUT', '/count/' + pendingSt.id, { votes: { [ac[0].id]: 100 }, invalid: 1, status: 'counting' });
  check(r.status === 200, '停止後可改為手動輸入接手');

  // 立即完成
  await api('POST', '/tools/reset-counting', {});
  run = await startAuto({ finishAction: 'finish', winnerId: null });
  r = await api('POST', '/auto/finish-now', {});
  const nowFin = (await req('GET', '/api/results')).json;
  check(r.status === 200 && ac.every((c) => votesOf(nowFin, c.id) === T[c.id]), '「立即完成」直接跳到最終票數');
  check(nowFin.election.status === 'finished' && !nowFin.candidates.some((c) => c.isElected), '只結束開票、不自動宣布當選');
  r = await api('POST', `/candidates/${ac[0].id}/elect`, { elected: true });
  check(r.status === 200 && r.json.isElected, '結束後可自行手動宣布當選');
  r = await api('POST', '/auto/stop', {});
  check(r.status === 409, '沒有進行中的自動開票時不能停止');
  await api('POST', `/elections/${info.election.id}/status`, { status: 'counting' });
  await api('POST', '/tools/reset-counting', {});

  section('大量投開票所（1980 所；Supabase 單次查詢最多只回傳 1000 筆）');
  const stBefore = (await api('GET', '/stations')).json;
  const baseN = stBefore.stations.length;
  await api('PUT', '/stations/total', { totalElectors: 5_000_000 });
  const lines = Array.from({ length: 1980 }, (_, i) => `B${String(i + 1).padStart(4, '0')},大量測試第${i + 1}所,第${(i % 60) + 1}里,${700 + (i % 7) * 50}`).join('\n');
  r = await api('POST', '/stations/import', { text: lines });
  check(r.status === 200 && r.json.imported === 1980, '匯入 1980 個投開票所', r.json);
  const all = (await api('GET', '/stations')).json;
  check(all.stations.length === baseN + 1980, `後台列表顯示全部 ${baseN + 1980} 所（不是只有 1000 所）`, all.stations.length);
  check(all.allocated === all.stations.reduce((a, x) => a + x.electors, 0) && all.allocated > stBefore.allocated + 1980 * 700, '選舉人數合計包含全部投開票所', all.allocated);
  let bigRes = (await req('GET', '/api/results')).json;
  check(bigRes.progress.total === baseN + 1980, '前台開票進度的總所數正確', bigRes.progress.total);
  const vsum = (await req('GET', '/api/villages')).json.villages;
  check(vsum.reduce((a, v) => a + v.stationCount, 0) === baseN + 1980, '各里彙整包含全部投開票所');
  check(vsum.every((v) => !('stations' in v)), '各里彙整不再附帶所有投開票所明細（避免資料量過大）');
  const vOne = await req('GET', '/api/villages/' + encodeURIComponent('第1里'));
  check(vOne.status === 200 && vOne.json.stations.length >= 33 && vOne.json.stations[0].code, '單一里的投開票所明細另外載入', vOne.json && vOne.json.stations && vOne.json.stations.length);
  const found = (await req('GET', '/api/stations?q=B1980')).json;
  check(found.length === 1 && found[0].code === 'B1980', '可搜尋投開票所代碼', found);

  r = await api('POST', '/stations/distribute', { total: 2_500_000, mode: 'random', scope: 'all' });
  const dist = (await api('GET', '/stations')).json;
  check(r.status === 200 && dist.allocated === 2_500_000 && dist.stations.length === baseN + 1980, '自動分配涵蓋全部投開票所且加總正確', dist.allocated);

  const bigInfo = (await api('GET', '/auto')).json;
  check(bigInfo.stationCount === baseN + 1980 && bigInfo.electors === 2_500_000, '自動開票設定頁的所數與人數正確', [bigInfo.stationCount, bigInfo.electors]);
  const BT = { [ac[0].id]: 900000, [ac[1].id]: 700000, [ac[2].id]: 400000, [ac[3].id]: 200000 };
  r = await api('POST', '/auto/start', { targets: BT, invalid: 30000, minutes: 1, finishAction: 'finish', winnerId: null, volatility: 'high', pace: 'bursty' });
  check(r.status === 200, '大量投開票所也能開始自動開票', r.json);
  const bt0 = Date.parse((await api('GET', '/auto')).json.plan.startedAt);
  let worst = 0;
  const bigSeries = [];
  for (const f of [0.2, 0.5, 0.8]) {
    const t0 = Date.now();
    await autocount.tick(bt0 + f * 60000);
    worst = Math.max(worst, Date.now() - t0);
    bigSeries.push((await req('GET', '/api/results')).json);
  }
  check(worst < 2500, '每次推進票數都在 2.5 秒內完成（不再逐一更新資料庫）', worst + ' ms');
  check(bigSeries[1].progress.done + bigSeries[1].progress.counting > 0 && bigSeries[2].turnout.valid > bigSeries[0].turnout.valid, '前台票數隨時間成長（直接由記憶體計算）', bigSeries.map((x) => x.turnout.valid));
  const live = (await api('GET', '/count')).json;
  check(live.stations.length === baseN + 1980 && live.autoRunning, '自動開票中，開票作業頁也看得到全部投開票所', live.stations.length);
  await autocount.tick(bt0 + 61000);
  bigRes = (await req('GET', '/api/results')).json;
  check(ac.every((c) => votesOf(bigRes, c.id) === BT[c.id]) && bigRes.turnout.invalid === 30000, '1980 所自動開票完成後，各候選人剛好達到最終票數', bigRes.candidates.map((c) => c.votes));
  check(bigRes.progress.done === baseN + 1980 && bigRes.election.status === 'finished', '全部投開票所完成且自動結束開票', bigRes.progress);
  const dbDone = (await api('GET', '/count')).json.stations.filter((x) => x.status === 'done').length;
  check(dbDone === baseN + 1980, '資料庫也已寫入全部投開票所的結果', dbDone);
  await api('POST', `/elections/${info.election.id}/status`, { status: 'counting' });
  await api('POST', '/tools/reset-counting', {});

  section('後台頁面');
  for (const p of ['dashboard', 'count', 'auto', 'candidates', 'stations', 'announcements', 'elections', 'users', 'audit', 'tools', 'account']) {
    r = await req('GET', '/admin/' + p);
    check(r.status === 200 && r.text.includes('開票管理後台'), `/admin/${p}`, r.status);
  }
  r = await api('GET', '/audit?limit=5');
  check(r.status === 200 && r.json.items.length === 5 && r.json.hasMore === true, '操作紀錄分頁', r.json.items && r.json.items.length);
  r = await api('GET', '/audit?action=count');
  check(r.json.items.length > 0 && r.json.items.every((l) => l.action.startsWith('count')), '操作紀錄可依動作篩選');

  section('修改密碼與登出');
  r = await api('POST', '/account/password', { currentPassword: 'nope-nope-nope', newPassword: 'brand-new-pass-9' });
  check(r.status === 422, '目前密碼錯誤時拒絕');
  r = await api('POST', '/account/password', { currentPassword: 'correct-horse-battery', newPassword: 'brand-new-pass-9' });
  check(r.status === 200, '變更密碼');
  cookie = (r.headers.get('set-cookie') || '').split(';')[0] || cookie;
  check((await api('GET', '/me')).status === 200, '變更後目前裝置維持登入');
  check((await req('GET', '/admin/api/me', undefined, { cookie: adminCookie })).status === 401, '變更後舊的登入憑證失效');
  r = await req('POST', '/admin/login', { username: 'admin', password: 'brand-new-pass-9' }, { cookie: '' });
  check(r.status === 200, '使用新密碼登入');

  ws.close();
  realtime.close();
  server.close();
  console.log(`\n${passed} 項通過，${failed} 項失敗`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
