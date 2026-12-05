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
  const demoElectors = res.turnout.electors;
  check(demoElectors > 20000, '總選舉人數已加總', demoElectors);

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
  const votes = Object.fromEntries(cands.map((c, i) => [c.id, 100 * (i + 1)]));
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
  check(r.status === 200, '暫存開票結果');
  r = await req('GET', '/api/results');
  check(r.json.progress.done === 0 && r.json.turnout.valid === 0, '暫存的票數不會公布');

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
  const total = 100 + 200 + 300 + 400;
  check(res.turnout.valid === total && res.turnout.invalid === 10, '有效票與無效票加總正確', res.turnout);
  const byNum = Object.fromEntries(res.candidates.map((c) => [c.number, c]));
  check(byNum[4].votes === 400 && byNum[4].rank === 1 && byNum[1].rank === 4, '名次依得票排序', res.candidates.map((c) => [c.number, c.rank]));
  check(Math.abs(byNum[4].share - 0.4) < 1e-9, '得票率計算正確', byNum[4].share);
  check(res.leader.lead === 100 && res.leader.secured === false, '領先票差與是否確定當選', res.leader);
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
  check(vill.villages.every((v) => v.stations.length === v.stationCount), '各里附帶投開票所明細');
  const trend = (await req('GET', '/api/trend')).json;
  check(trend.length >= 3 && trend[trend.length - 1].done === 27, '走勢快照已記錄', trend.length);
  const t0 = trend[0];
  check(Object.values(t0.votes).reduce((a, b) => a + b, 0) === t0.valid, '快照票數與有效票一致');

  section('當選與結束');
  const winner = [...res.candidates].sort((a, b) => b.votes - a.votes)[0];
  r = await api('POST', `/candidates/${winner.id}/elect`, { elected: true });
  check(r.status === 409, '選舉未結束前不能宣布當選');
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
  r = await api('POST', '/stations/import', { text: '9001,測試國小第1投開票所,測試里,500\n9002,測試國小第2投開票所,測試里,abc' });
  check(r.status === 422 && r.json.error.includes('第 2 行'), '匯入時指出錯誤的行號', r.json);
  r = await api('POST', '/stations/import', { text: '代碼,名稱,里別,選舉人數\n9001,測試國小第1投開票所,測試里,500\n9002\t測試國小第2投開票所\t測試里\t450' });
  check(r.status === 200 && r.json.imported === 2, '批次匯入（含標題列與 Tab 分隔）', r.json);
  r = await api('GET', '/stations');
  check(r.json.stations.length === 29, '投開票所已增加', r.json.stations.length);

  section('後台頁面');
  for (const p of ['dashboard', 'count', 'candidates', 'stations', 'announcements', 'elections', 'users', 'audit', 'tools', 'account']) {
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
