'use strict';
/**
 * WebSocket 即時推播
 * 前端連到 /ws，連上後立刻收到目前結果，之後每次資料異動都會收到最新結果。
 */
const { WebSocketServer } = require('ws');
const results = require('./services/results');

let wss = null;
let lastVersion = null;

function send(ws, message) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

function attach(server) {
  wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });

  wss.on('connection', async (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => {});
    try {
      const bundle = await results.getBundle();
      send(ws, { type: 'results', payload: bundle ? bundle.results : null });
    } catch (err) {
      console.error('[ws] 初始資料失敗', err.message);
    }
  });

  // 每 25 秒偵測一次；Render 等代理伺服器會切斷閒置連線，定期 ping 可以維持連線
  const heartbeat = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (!ws.isAlive) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 25000);
  heartbeat.unref();
  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}

function broadcastResults(payload) {
  lastVersion = payload ? payload.version : null;
  if (!wss) return;
  const text = JSON.stringify({ type: 'results', payload });
  wss.clients.forEach((ws) => {
    if (ws.readyState === ws.OPEN) ws.send(text);
  });
}

const clientCount = () => (wss ? [...wss.clients].filter((c) => c.readyState === c.OPEN).length : 0);
const getLastVersion = () => lastVersion;

function close() {
  if (wss) wss.clients.forEach((ws) => ws.close(1001, 'server shutting down'));
  if (wss) wss.close();
}

module.exports = { attach, broadcastResults, clientCount, getLastVersion, close };
