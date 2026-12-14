'use strict';

/**
 * 🎲 掷骰子 - 多人房间制游戏服务器
 * 技术栈：Node.js + ws（WebSocket 实时同步）
 *
 * 玩法：
 *   1. 创建昵称 → 房间列表 → 创建/加入房间
 *   2. 房间可配置玩家人数(2-4)与轮次(1-10)
 *   3. 全员准备后房主开始；每轮每人掷 1 次骰子(1~6 点)
 *   4. 30 秒未投掷自动投掷；所有轮次完成后总分最高者获胜
 *
 * 启动：node server.js  或  npm start
 * 环境变量：PORT（默认3000）、ROLL_TIMEOUT_MS（默认30000，即30秒）
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 3000;
const ROLL_TIMEOUT_MS = parseInt(process.env.ROLL_TIMEOUT_MS || '30000', 10);
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 10;
const MIN_ROUNDS = 1;
const MAX_ROUNDS = 10;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'players.json');

/* ================= 玩家档案持久化（统计场次/胜场） ================= */

function ensureData() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ players: {} }));
  }
}

function loadPlayers() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    const players = {};
    Object.keys(raw.players || {}).forEach((name) => {
      const rec = raw.players[name];
      players[name] = {
        nickname: name,
        createdAt: rec.createdAt || new Date().toISOString(),
        gamesPlayed: rec.gamesPlayed || 0,
        gamesWon: rec.gamesWon || 0,
      };
    });
    return players;
  } catch (err) {
    return {};
  }
}

function savePlayers(players) {
  fs.writeFileSync(DATA_FILE, JSON.stringify({ players }, null, 2), 'utf8');
}

/* ================= 房间管理（内存） ================= */

const rooms = new Map(); // roomId -> room

const ROOM_ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function genRoomId() {
  let id;
  do {
    id = '';
    for (let i = 0; i < 4; i++) {
      id += ROOM_ID_CHARS[Math.floor(Math.random() * ROOM_ID_CHARS.length)];
    }
  } while (rooms.has(id));
  return id;
}

function clamp(v, min, max) {
  v = parseInt(v, 10);
  if (Number.isNaN(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function normalizeName(name) {
  return String(name || '').trim().slice(0, 12);
}

/**
 * 创建房间（房主暂未建立 WS 连接，host 字段先记录昵称）
 */
function createRoom(hostNickname, maxPlayers, mode) {
  const room = {
    id: genRoomId(),
    host: hostNickname,
    maxPlayers: clamp(maxPlayers, MIN_PLAYERS, MAX_PLAYERS),
    totalRounds: 3,    // 固定 3 轮
    mode: mode === 'ghost' ? 'ghost' : 'lucky', // lucky=欧皇杯(大赢) ghost=黑鬼杯(小赢)
    status: 'waiting', // waiting | playing | finished
    createdAt: Date.now(),
    players: [],       // { nickname, ready, ws, rolledThisRound, timer }
    round: 0,          // 当前轮（1 起）
    results: {},       // nickname -> number[]（每轮 1 骰点数 1~6）
    winner: [],        // 获胜者昵称列表（可并列）
    instant: false,    // 结算是否由通杀触发，保留在房间中供重连快照使用
    instantWinner: null,
  };
  rooms.set(room.id, room);
  return room;
}

function roomPublic(room) {
  return {
    id: room.id,
    host: room.host,
    maxPlayers: room.maxPlayers,
    totalRounds: room.totalRounds,
    status: room.status,
    playerCount: room.players.length,
    mode: room.mode,
  };
}

function roomStateFull(room) {
  return {
    id: room.id,
    host: room.host,
    maxPlayers: room.maxPlayers,
    totalRounds: room.totalRounds,
    status: room.status,
    round: room.round,
    winner: room.winner,
    instant: room.instant,
    instantWinner: room.instantWinner,
    mode: room.mode,
    players: room.players.map((p) => ({
      nickname: p.nickname,
      ready: p.ready,
      online: !!p.ws,
    })),
    results: room.results,
  };
}

/* ================= 游戏逻辑 ================= */

function startGame(room) {
  room.status = 'playing';
  room.round = 1;
  room.winner = [];
  // 新对局先清空上一局的结算类型，避免快照沿用旧的通杀标记。
  room.instant = false;
  room.instantWinner = null;
  room.players.forEach((p) => {
    p.rolledThisRound = false;
    p.ready = false;
    room.results[p.nickname] = [];
  });
  broadcastRoom(room, { type: 'game_start', room: roomStateFull(room) });
  broadcastRoom(room, { type: 'notify', message: `🎲 游戏开始！共 ${room.totalRounds} 轮，每轮 30 秒内投掷` });
  broadcastRoundStart(room);
  startTimers(room);
}

function broadcastRoundStart(room) {
  broadcastRoom(room, {
    type: 'round_start',
    round: room.round,
    totalRounds: room.totalRounds,
    rollTimeout: ROLL_TIMEOUT_MS,
  });
}

function startTimers(room) {
  room.players.forEach((p) => {
    clearTimeout(p.timer);
    p.timer = setTimeout(() => rollFor(room, p), ROLL_TIMEOUT_MS);
  });
}

/**
 * 为玩家投掷本轮骰子（幂等：已投过则忽略）
 */
function rollFor(room, player) {
  if (room.status !== 'playing') return;
  if (player.rolledThisRound) return;

  player.rolledThisRound = true;
  clearTimeout(player.timer);

  // 每轮摇 1 个骰子
  const points = 1 + Math.floor(Math.random() * 6);
  room.results[player.nickname][room.round - 1] = points;

  broadcastRoom(room, {
    type: 'roll_result',
    nickname: player.nickname,
    round: room.round,
    points,
  });

  checkRoundComplete(room);
}

function checkRoundComplete(room) {
  if (!room.players.every((p) => p.rolledThisRound)) return;

  if (room.round >= room.totalRounds) {
    finishGame(room);
  } else {
    room.round++;
    room.players.forEach((p) => { p.rolledThisRound = false; });
    broadcastRoom(room, { type: 'notify', message: `第 ${room.round} 轮开始！` });
    broadcastRoundStart(room);
    startTimers(room);
  }
}

function finishGame(room) {
  room.status = 'finished';
  const totals = room.players.map((p) => {
    const points = room.results[p.nickname] || [];
    return {
      nickname: p.nickname,
      total: points.reduce((a, b) => a + b, 0),
      points,
    };
  });

  // 通杀：3 轮全 1（欧皇杯）或全 6（黑鬼杯）
  const target = room.mode === 'ghost' ? 6 : 1;
  const specialWinners = room.players
    .filter((p) => {
      const pts = room.results[p.nickname] || [];
      return pts.length === 3 && pts.every((v) => v === target);
    })
    .map((p) => p.nickname);

  // 事件与完整快照共用房间中的结算结果，重连后仍能还原通杀说明和并列赢家。
  room.instant = specialWinners.length > 0;
  room.instantWinner = specialWinners[0] || null;
  if (specialWinners.length > 0) {
    room.winner = specialWinners;
  } else if (room.mode === 'ghost') {
    const min = Math.min(...totals.map((t) => t.total));
    room.winner = totals.filter((t) => t.total === min).map((t) => t.nickname);
  } else {
    const max = Math.max(...totals.map((t) => t.total));
    room.winner = totals.filter((t) => t.total === max).map((t) => t.nickname);
  }

  // 更新玩家档案统计
  const players = loadPlayers();
  totals.forEach((t) => {
    const rec = players[t.nickname] || {
      nickname: t.nickname,
      createdAt: new Date().toISOString(),
      gamesPlayed: 0,
      gamesWon: 0,
    };
    rec.gamesPlayed += 1;
    if (room.winner.includes(t.nickname)) rec.gamesWon += 1;
    players[t.nickname] = rec;
  });
  savePlayers(players);

  broadcastRoom(room, {
    type: 'game_over',
    totals,
    winner: room.winner,
    mode: room.mode,
    instant: room.instant,
    instantWinner: room.instantWinner,
  });
}

/* ================= WebSocket ================= */

function broadcastRoom(room, msg) {
  const payload = JSON.stringify(msg);
  room.players.forEach((p) => {
    if (p.ws && p.ws.readyState === WebSocket.OPEN) p.ws.send(payload);
  });
}

function sendError(ws, message) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'error', message }));
  }
}

function sendRoomState(room) {
  broadcastRoom(room, { type: 'room_state', room: roomStateFull(room) });
}

const wss = new WebSocketServer({ noServer: true });

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const roomId = url.searchParams.get('roomId');
  const nickname = normalizeName(url.searchParams.get('nickname'));

  // 新连接与重连共用事件绑定；提前注册，避免重连分支 return 后无法接收操作或释放连接。
  ws.on('message', (data) => handleMessage(ws, data));
  ws.on('close', () => handleClose(ws));

  const room = rooms.get(roomId);
  if (!room) {
    sendError(ws, '房间不存在或已解散');
    ws.close();
    return;
  }
  if (!nickname) {
    sendError(ws, '缺少昵称');
    ws.close();
    return;
  }

  // 断线重连：房间内已有同名玩家且其连接为空 → 重新绑定
  const existing = room.players.find((p) => p.nickname === nickname);
  if (existing) {
    // finished 房间可能仍持有已关闭的旧连接，只拒绝仍在线的同名玩家。
    if (existing.ws && existing.ws.readyState === WebSocket.OPEN) {
      sendError(ws, '该昵称已在房间中');
      ws.close();
      return;
    }
    existing.ws = ws;
    ws.roomId = roomId;
    ws.playerRef = existing;
    sendRoomState(room);
    return;
  }

  // 新玩家加入
  if (room.status !== 'waiting') {
    sendError(ws, '游戏已经开始或已结束，无法加入');
    ws.close();
    return;
  }
  if (room.players.length >= room.maxPlayers) {
    sendError(ws, '房间已满');
    ws.close();
    return;
  }

  const player = { nickname, ready: false, ws, rolledThisRound: false, timer: null };
  room.players.push(player);
  ws.roomId = roomId;
  ws.playerRef = player;

  broadcastRoom(room, { type: 'notify', message: `${nickname} 加入了房间` });
  sendRoomState(room);

});

function handleMessage(ws, data) {
  let msg;
  try {
    msg = JSON.parse(data.toString());
  } catch (err) {
    return;
  }
  const room = rooms.get(ws.roomId);
  if (!room) return;
  const player = room.players.find((p) => p.ws === ws);
  if (!player) return;

  switch (msg.type) {
    case 'ready':
      if (room.status !== 'waiting') return;
      player.ready = true;
      sendRoomState(room);
      break;

    case 'unready':
      if (room.status !== 'waiting') return;
      player.ready = false;
      sendRoomState(room);
      break;

    case 'start':
      if (room.status !== 'waiting') return;
      if (room.host !== player.nickname) {
        sendError(ws, '只有房主可以开始游戏');
        return;
      }
      if (room.players.length < MIN_PLAYERS) {
        sendError(ws, `至少需要 ${MIN_PLAYERS} 名玩家`);
        return;
      }
      if (!room.players.every((p) => p.ready)) {
        sendError(ws, '还有玩家未准备');
        return;
      }
      startGame(room);
      break;

    case 'roll':
      rollFor(room, player);
      break;

    default:
      break;
  }
}

function handleClose(ws) {
  const room = rooms.get(ws.roomId);
  if (!room) return;
  const idx = room.players.findIndex((p) => p.ws === ws);
  if (idx === -1) return;

  const player = room.players[idx];

  if (room.status === 'waiting') {
    // 等待中离开 = 退出房间
    clearTimeout(player.timer);
    room.players.splice(idx, 1);
    if (room.players.length === 0) {
      rooms.delete(room.id);
      return;
    }
    if (room.host === player.nickname) {
      room.host = room.players[0].nickname; // 房主转移
      broadcastRoom(room, { type: 'notify', message: `房主已转移给 ${room.host}` });
    }
    broadcastRoom(room, { type: 'notify', message: `${player.nickname} 离开了房间` });
    sendRoomState(room);
  } else if (room.status === 'playing') {
    // 游戏中断线：保留玩家，且保留其自动投掷定时器（后续轮次仍兜底自动投）
    player.ws = null;
    broadcastRoom(room, { type: 'notify', message: `${player.nickname} 掉线了，后续轮次将自动投掷` });
    sendRoomState(room);
  }
  // finished 状态断线：静默，不做处理

  // 兜底：所有人都离开（无活跃 ws）→ 清理房间防泄露
  if (isRoomEmpty(room)) {
    rooms.delete(room.id);
    console.log(`[cleanup] 房间 ${room.id} 人员已全离开，已删除`);
  }
}

/** 房间是否无人（所有玩家都掉线且 finished 时也会被算作空） */
function isRoomEmpty(room) {
  return room.players.every((p) => p.ws === null);
}

/* ================= HTTP ================= */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) req.destroy();
    });
    req.on('end', () => resolve(body));
    req.on('error', () => resolve(''));
  });
}

function serveStatic(req, res, urlPath) {
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  // ---- 注册/获取玩家档案 ----
  if (pathname === '/api/player' && req.method === 'POST') {
    let body = {};
    try {
      body = JSON.parse((await readBody(req)) || '{}');
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: '请求格式错误' });
    }
    const name = normalizeName(body.nickname);
    if (!name) return sendJson(res, 400, { ok: false, error: '昵称不能为空' });

    const players = loadPlayers();
    if (!players[name]) {
      players[name] = {
        nickname: name,
        createdAt: new Date().toISOString(),
        gamesPlayed: 0,
        gamesWon: 0,
      };
      savePlayers(players);
    }
    return sendJson(res, 200, { ok: true, player: players[name] });
  }

  // ---- 房间列表 ----
  if (pathname === '/api/rooms' && req.method === 'GET') {
    const list = Array.from(rooms.values())
      .filter((r) => !(r.players.length > 0 && r.players.every((p) => p.ws === null)))
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(roomPublic);
    return sendJson(res, 200, { ok: true, rooms: list });
  }

  // ---- 创建房间 ----
  if (pathname === '/api/rooms' && req.method === 'POST') {
    let body = {};
    try {
      body = JSON.parse((await readBody(req)) || '{}');
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: '请求格式错误' });
    }
    const nickname = normalizeName(body.nickname);
    if (!nickname) return sendJson(res, 400, { ok: false, error: '昵称不能为空' });

    const room = createRoom(nickname, body.maxPlayers, body.mode);
    return sendJson(res, 200, { ok: true, roomId: room.id, room: roomPublic(room) });
  }

  // ---- 页面 ----
  if (pathname === '/') return serveStatic(req, res, '/index.html');
  if (pathname === '/rooms') return serveStatic(req, res, '/rooms.html');
  if (pathname === '/room') return serveStatic(req, res, '/room.html');

  return serveStatic(req, res, pathname);
});

// 升级 WebSocket 连接
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

// 兜底清理：每分钟删除 ①无任何玩家 ②所有玩家断线 的房间（防泄漏）
setInterval(() => {
  let removed = 0;
  for (const [id, room] of rooms) {
    const empty = room.players.length === 0 || room.players.every((p) => p.ws === null);
    if (empty) {
      rooms.delete(id);
      removed++;
    }
  }
  if (removed > 0) console.log(`[cleanup] 定时清理 ${removed} 个空房间`);
}, 60_000);

ensureData();
server.listen(PORT, () => {
  console.log(`🎲 掷骰子（多人房间版）已启动: http://localhost:${PORT}`);
  console.log(`   ⏱ 自动投掷超时: ${ROLL_TIMEOUT_MS / 1000} 秒`);
});
