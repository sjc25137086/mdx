/*
 * 魔道轩小屋 - 联机游戏服务器
 * 五子棋（房间列表 + 观战）
 * HTTP：/healthz, /api/gomoku/rooms (GET/POST)
 * WebSocket：/gomoku/ws（五子棋，play/watch 两种模式）
 */
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const xiangqi = require('./xiangqi-server')({WebSocketServer, WebSocket});

const PORT = process.env.PORT || 8081;

/* ================= 通用工具 ================= */
const CODES = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function genId(len = 4) {
  let s = '';
  for (let i = 0; i < len; i++) s += CODES[Math.floor(Math.random() * CODES.length)];
  return s;
}
function normalizeName(name) {
  return String(name || '').trim().slice(0, 12) || '玩家';
}
// JSON 解析成功仍可能得到 null、数组或基本类型，必须先检查形状再访问业务字段。
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function send(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}
function sendError(ws, message) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'error', message }));
}

/* ================= 五子棋 ================= */
const gomokuRooms = new Map(); // id -> room
const G_N = 15;

function newGomokuRoom(host, name) {
  return {
    id: null,
    name: normalizeName(name) || `${host}的房间`,
    host,
    createdAt: Date.now(),
    emptySince: null,   // 无人在线时刻（用于宽限期清理）
    players: [],      // [{nickname, ws, color}]
    spectators: new Set(),
    board: Array.from({ length: G_N }, () => new Array(G_N).fill(0)),
    turn: 1,          // 1 黑先 2 白
    history: [],
    over: false,
    winner: null,     // 1 | 2 | null(平局用 draw 标记)
    draw: false,
  };
}

function gomokuCreate(host, name) {
  const room = newGomokuRoom(host, name);
  let id;
  do { id = genId(4); } while (gomokuRooms.has(id));
  room.id = id;
  gomokuRooms.set(id, room);
  return room;
}

function gomokuStatus(room) {
  if (room.over) return 'finished';
  if (room.players.length >= 2) return 'playing';
  return 'waiting';
}

function gomokuOnlinePlayers(room) {
  return room.players.filter(p => p.ws?.readyState === WebSocket.OPEN);
}

function recordGomokuEmptyRoom(room) {
  // 最后离开的人可能是玩家或观战者，两条路径都从真正无人时开始计时。
  if (room.players.every(p => !p.ws) && room.spectators.size === 0) {
    room.emptySince ??= Date.now();
  }
}

function gomokuPublic(room) {
  const onlinePlayerNames = gomokuOnlinePlayers(room).map(p => p.nickname);
  return {
    id: room.id,
    name: room.name,
    host: room.host,
    playerCount: room.players.length,
    onlineCount: onlinePlayerNames.length,
    playerNames: room.players.map(p => p.nickname),
    // 在线状态与保留座位分别下发，大厅不能把断线玩家的座位当作新人的空位。
    onlinePlayerNames,
    status: gomokuStatus(room),
    spectatorCount: room.spectators.size,
    spectatorNames: Array.from(room.spectators).map(ws => ws.gomokuNickname).filter(Boolean),
  };
}

function gomokuCheckWin(board, x, y, color) {
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (const [dx, dy] of dirs) {
    let cnt = 1;
    for (let s = 1; s < 5; s++) { const nx = x + dx * s, ny = y + dy * s; if (nx < 0 || ny < 0 || nx >= G_N || ny >= G_N || board[ny][nx] !== color) break; cnt++; }
    for (let s = 1; s < 5; s++) { const nx = x - dx * s, ny = y - dy * s; if (nx < 0 || ny < 0 || nx >= G_N || ny >= G_N || board[ny][nx] !== color) break; cnt++; }
    if (cnt >= 5) return true;
  }
  return false;
}

function gomokuBroadcast(room, obj) {
  const payload = JSON.stringify(obj);
  room.players.forEach(p => p.ws && p.ws.readyState === WebSocket.OPEN && p.ws.send(payload));
  room.spectators.forEach(ws => ws.readyState === WebSocket.OPEN && ws.send(payload));
}

function gomokuFullState(room) {
  return {
    board: room.board,
    turn: room.turn,
    names: room.players.map(p => p.nickname),
    onlineCount: gomokuOnlinePlayers(room).length,
    over: room.over,
    winner: room.winner,
    draw: room.draw,
  };
}

function gomokuHandle(ws, query) {
  const roomId = String(query.get('roomId') || '').toUpperCase().trim();
  const nickname = normalizeName(query.get('nickname'));
  const mode = query.get('mode') === 'watch' ? 'watch' : 'play';

  const room = gomokuRooms.get(roomId);
  if (!room) { sendError(ws, '房间不存在或已解散'); ws.close(); return; }

  // ---- 观战 ----
  if (mode === 'watch') {
    room.spectators.add(ws);
    room.emptySince = null;
    ws.gomokuRoom = roomId; ws.gomokuMode = 'watch';
    ws.gomokuNickname = nickname;
    send(ws, { type: 'joined', mode: 'watch', roomId, name: room.name, color: 0, ...gomokuFullState(room), spectatorCount: room.spectators.size });
    gomokuBroadcast(room, { type: 'spectator_count', count: room.spectators.size });
    ws.on('close', () => {
      room.spectators.delete(ws);
      recordGomokuEmptyRoom(room);
      gomokuBroadcast(room, { type: 'spectator_count', count: room.spectators.size });
    });
    return;
  }

  // ---- 玩家 ----
  // 断线重连：旧连接为空或已关闭时重绑，仍在线的同名连接继续拒绝。
  const existing = room.players.find(p => p.nickname === nickname);
  if (existing) {
    if (existing.ws && existing.ws.readyState === WebSocket.OPEN) { sendError(ws, '该昵称已在房间中'); ws.close(); return; }
    existing.ws = ws;
    ws.gomokuRoom = roomId; ws.gomokuMode = 'play'; ws.gomokuColor = existing.color;
    room.emptySince = null;
    send(ws, { type: 'joined', mode: 'play', roomId, name: room.name, color: existing.color, ...gomokuFullState(room), spectatorCount: room.spectators.size });
    gomokuBroadcast(room, { type: 'player_back', nickname, onlineCount: gomokuOnlinePlayers(room).length });
  } else {
    if (room.players.length >= 2) { sendError(ws, '房间已满，请选择观战'); ws.close(); return; }
    const color = room.players.length === 0 ? 1 : 2;
    const player = { nickname, ws, color };
    room.players.push(player);
    room.emptySince = null;
    ws.gomokuRoom = roomId; ws.gomokuMode = 'play'; ws.gomokuColor = color;
    send(ws, { type: 'joined', mode: 'play', roomId, name: room.name, color, ...gomokuFullState(room), spectatorCount: room.spectators.size });
    // 第二人占座时同步棋盘和在线人数，首位玩家掉线时由客户端继续显示等待。
    if (room.players.length === 2) {
      const state = gomokuFullState(room);
      room.players.forEach(p => send(p.ws, { type: 'start', ...state, yourColor: p.color }));
      room.spectators.forEach(spectator => send(spectator, { type: 'start', ...state }));
    }
  }

  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    // 无效输入只返回协议错误，不允许异常越过 WebSocket 事件回调使整个服务退出。
    if (!isObject(msg) || typeof msg.type !== 'string') {
      sendError(ws, '消息格式错误');
      return;
    }
    const r = gomokuRooms.get(ws.gomokuRoom);
    if (!r) return;
    const player = r.players.find(p => p.ws === ws);
    if (!player) return; // 观战者不能操作

    // 保留掉线座位，但两个玩家都在线时才能落子或开启下一局。
    if (gomokuOnlinePlayers(r).length !== 2) return;
    if (msg.type === 'move') {
      if (r.over) return;
      if (r.turn !== player.color) return;
      const { x, y } = msg;
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= G_N || y < 0 || y >= G_N) return;
      if (r.board[y][x] !== 0) return;
      r.board[y][x] = player.color;
      r.history.push({ x, y });
      const win = gomokuCheckWin(r.board, x, y, player.color);
      const draw = !win && r.history.length === G_N * G_N;
      if (win) { r.over = true; r.winner = player.color; }
      else if (draw) { r.over = true; r.draw = true; }
      r.turn = player.color === 1 ? 2 : 1;
      gomokuBroadcast(r, { type: 'move', x, y, color: player.color, turn: r.turn, over: r.over, winner: r.winner, draw: r.draw });
      return;
    }

    if (msg.type === 'restart') {
      // 对局未结算时忽略重开。复局后重复到达的请求同样不能清盘。
      if (!r.over) return;
      r.board = Array.from({ length: G_N }, () => new Array(G_N).fill(0));
      r.turn = 1; r.history = []; r.over = false; r.winner = null; r.draw = false;
      gomokuBroadcast(r, { type: 'restart', turn: 1, board: r.board });
      return;
    }
  });

  ws.on('close', () => {
    const r = gomokuRooms.get(ws.gomokuRoom);
    if (!r) return;
    const player = r.players.find(p => p.ws === ws);
    if (!player) return;
    player.ws = null;
    gomokuBroadcast(r, { type: 'opponent_left', nickname, onlineCount: gomokuOnlinePlayers(r).length });
    recordGomokuEmptyRoom(r);
  });
}

/* ================= HTTP ================= */
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => resolve(body));
    req.on('error', () => resolve(''));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/healthz') return sendJson(res, 200, { ok: true });
  if (pathname === '/api/xiangqi/rules.js' && req.method === 'GET') {
    res.writeHead(200, {'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache'});
    return res.end(require('node:fs').readFileSync(require('node:path').join(__dirname, 'xiangqi-rules.js')));
  }
  if (pathname === '/api/xiangqi/rooms') return xiangqi.handleHttp(req, res);

  // ---- 五子棋房间列表 ----
  if (pathname === '/api/gomoku/rooms' && req.method === 'GET') {
    const list = Array.from(gomokuRooms.values())
      .filter(r => r.players.length > 0 || r.spectators.size > 0)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(gomokuPublic);
    return sendJson(res, 200, { ok: true, rooms: list });
  }

  // ---- 创建五子棋房间 ----
  if (pathname === '/api/gomoku/rooms' && req.method === 'POST') {
    let body = {};
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return sendJson(res, 400, { ok: false, error: '请求格式错误' }); }
    // 同时验证对象与字段类型，避免 null 解引用及对象转字符串时的异常。
    if (!isObject(body) || typeof body.nickname !== 'string' ||
        (body.roomName != null && typeof body.roomName !== 'string')) {
      return sendJson(res, 400, { ok: false, error: '请求格式错误' });
    }
    if (!body.nickname.trim()) return sendJson(res, 400, { ok: false, error: '昵称不能为空' });
    const nickname = normalizeName(body.nickname);
    if (!nickname) return sendJson(res, 400, { ok: false, error: '昵称不能为空' });
    const roomName = body.roomName ? normalizeName(body.roomName) : `${nickname}的房间`;
    const room = gomokuCreate(nickname, roomName);
    return sendJson(res, 200, { ok: true, roomId: room.id, room: gomokuPublic(room) });
  }

  res.writeHead(404); res.end('not found');
});

/* ================= WS 路由 ================= */
const wssGomoku = new WebSocketServer({ noServer: true });

wssGomoku.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const url = new URL(req.url, 'http://localhost');
  gomokuHandle(ws, url.searchParams);
});

// 心跳：每 30 秒 ping 一次，保活 + 别除死连接
setInterval(() => {
  wssGomoku.clients.forEach(ws => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000).unref();

server.on('upgrade', (req, socket, head) => {
  const path = req.url.split('?')[0];
  if (path === '/gomoku/ws') wssGomoku.handleUpgrade(req, socket, head, ws => wssGomoku.emit('connection', ws, req));
  else if (path === '/xiangqi/ws') xiangqi.upgrade(req, socket, head);
  else socket.destroy();
});

setInterval(() => {
  const now = Date.now();
  for (const [id, r] of gomokuRooms) {
    if (r.spectators.size || r.players.some(p => p.ws)) continue;
    // 从未加入的空房保留 10 秒；玩家或观战者离开后的空房保留 30 秒，供重连。
    const timeout = r.emptySince === null ? 10000 : 30000;
    if (now - (r.emptySince ?? r.createdAt) >= timeout) gomokuRooms.delete(id);
  }
}, 30_000).unref();

server.listen(PORT, () => {
  console.log(`[games-server] 联机游戏服务器已启动，端口 ${PORT}`);
  console.log(`  五子棋 WS: /gomoku/ws   房间列表: /api/gomoku/rooms`);
});
