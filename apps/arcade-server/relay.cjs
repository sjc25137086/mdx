'use strict';

// 魔道轩自建的可靠字节流中继：只保留内存房间，兼容 IKEMEN 网站控制帧和游戏输入帧。
const http = require('node:http');
const crypto = require('node:crypto');
const {WebSocketServer, WebSocket} = require('ws');
const rooms = new Map();
const origins = new Set((process.env.RELAY_ORIGINS || 'http://127.0.0.1:8083,http://localhost:8083')
  .split(',').map(value => value.trim()).filter(Boolean));
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/health') res.end(JSON.stringify({ok:true, rooms:rooms.size}));
  else if (req.url === '/rooms' && req.method === 'GET') {
    // 大厅仅公开展示信息，密码和连接对象始终留在服务端；列表不延长空房存活时间。
    const list = [...rooms].filter(([,room]) => room.host.readyState === WebSocket.OPEN)
      .map(([id,room]) => ({id, name:room.name, players:room.guest ? 2 : 1,
        capacity:2, locked:Boolean(room.pass), createdAt:room.createdAt}))
      .sort((a,b) => a.players - b.players || b.createdAt - a.createdAt);
    res.end(JSON.stringify({rooms:list}));
  }
  else { res.writeHead(404); res.end('{}'); }
});
const wss = new WebSocketServer({noServer:true, maxPayload:256 * 1024});
function send(ws, data, binary = false) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  // 慢速或失联客端不允许无限积压帧；断开后由统一 close 路径通知对手并释放房间。
  if (ws.bufferedAmount > 2 * 1024 * 1024) { ws.terminate(); return; }
  ws.send(binary ? data : JSON.stringify(data), {binary});
}
function removeRoom(code) {
  const room = rooms.get(code);
  if (!room) return;
  rooms.delete(code);
  for (const ws of [room.host, room.guest]) {
    if (!ws) continue;
    send(ws, {t:'bye'});
    ws.close(1000, 'room ended');
  }
}
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://localhost').pathname !== '/fight-ws' ||
      (req.headers.origin && !origins.has(req.headers.origin)) || wss.clients.size >= 300) {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return;
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const pass = url.searchParams.get('pass') || '';
  const join = (url.searchParams.get('join') || '').toLowerCase();
  const name = (url.searchParams.get('name') || '').trim();
  const deny = reason => { send(ws, {t:'deny', reason}); ws.close(1008, reason); };
  ws.on('error', () => {});
  ws.on('close', () => removeRoom(ws.roomCode));
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  if (pass.length > 80) { deny('badpass'); return; }
  if (name.length > 40 || /[\x00-\x1f\x7f]/.test(name)) { deny('badname'); return; }
  if (url.searchParams.get('create') === '1') {
    if (rooms.size >= 100) { deny('busy'); return; }
    let code;
    do { code = crypto.randomBytes(4).toString('hex').slice(0,6).replace(/0/g,'g').replace(/1/g,'h'); } while (rooms.has(code));
    const now = Date.now();
    const roomName = name || '来一局拳皇';
    rooms.set(code, {host:ws, guest:null, pass, name:roomName, createdAt:now, lastActivity:now});
    ws.roomCode = code;
    send(ws, {t:'room', code, name:roomName});
  } else {
    const room = rooms.get(join);
    if (!room) { deny('badcode'); return; }
    if (room.pass !== pass) { deny('badpass'); return; }
    if (room.guest) { deny('full'); return; }
    room.guest = ws;
    room.lastActivity = Date.now();
    ws.roomCode = join;
    send(ws, {t:'joined', code:join, name:room.name});
    // ready 总是先于该连接的二进制包入队，双方可安全安装数据通道后再处理首帧握手。
    send(ws, {t:'ready'});
    send(room.host, {t:'ready'});
  }
  ws.on('message', (data, binary) => {
    const room = rooms.get(ws.roomCode);
    if (!room || !binary) return;
    room.lastActivity = Date.now();
    send(room.host === ws ? room.guest : room.host, data, true);
  });
});
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
  // 正常对战有持续帧流，只清理长期没有消息的房间，避免固定局长中断对战。
  for (const [code, room] of rooms) if (Date.now() - room.lastActivity > 30 * 60 * 1000) removeRoom(code);
}, 30000);
heartbeat.unref();
if (require.main === module) server.listen(Number(process.env.PORT || 8082), '127.0.0.1', () => console.log('KOF relay ready'));
module.exports = {server, wss, rooms};
