'use strict';
const crypto = require('node:crypto');
const Rules = require('./xiangqi-rules.js');

module.exports = function createXiangqi({WebSocketServer, WebSocket}) {
  const rooms = new Map();
  const wss = new WebSocketServer({noServer: true, maxPayload: 4096});
  const send = (ws, data) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); };
  const online = r => r.players.filter(p => p.ws?.readyState === WebSocket.OPEN).length;
  const publicRoom = r => ({id: r.id, name: r.name, players: r.players.map(p => p.name), online: online(r), spectators: r.watchers.size, over: r.game.over});
  const snapshot = r => {
    const {positions, ...game} = r.game;
    return {...game, roomId: r.id, name: r.name, players: r.players.map(p => p.name), online: online(r), spectators: r.watchers.size};
  };
  function broadcast(r) {
    const data = {type: 'state', ...snapshot(r)};
    r.players.forEach(p => send(p.ws, data)); r.watchers.forEach(ws => send(ws, data));
  }
  function empty(r) {
    if (online(r) === 0 && r.watchers.size === 0) r.emptySince ??= Date.now();
  }
  function join(ws, query) {
    const r = rooms.get((query.get('roomId') || '').toUpperCase());
    const name = (query.get('nickname') || '').trim().slice(0, 12);
    const token = query.get('token') || '';
    const fail = message => { send(ws, {type: 'error', message}); ws.close(); };
    if (!r || !name) return fail('房间不存在或昵称为空');
    ws.alive = true; ws.on('pong', () => { ws.alive = true; });
    let player;
    if (query.get('mode') === 'watch') {
      if (r.watchers.size >= 50) return fail('观战人数已满');
      r.watchers.add(ws);
    } else {
      // 座位凭随机令牌恢复，昵称不能作为身份凭据；旧连接迟到关闭也不能释放新连接。
      player = r.players.find(p => p.token === token);
      if (!player) {
        if (r.players.length >= 2) return fail('房间已满，可返回大厅观战');
        if (r.players.some(p => p.name === name)) return fail('昵称已被使用，请更换昵称');
        player = {name, token: crypto.randomBytes(24).toString('hex'), side: r.players.length ? 'black' : 'red', ws: null};
        r.players.push(player);
      }
      if (player.ws?.readyState === WebSocket.OPEN) return fail('该座位已在线，请关闭原页面后重试');
      player.ws = ws;
    }
    r.emptySince = null;
    send(ws, {type: 'joined', side: player?.side || null, token: player?.token, ...snapshot(r)}); broadcast(r);
    ws.on('message', raw => {
      let msg; try { msg = JSON.parse(raw); } catch { return send(ws, {type: 'error', message: '消息格式错误'}); }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') return send(ws, {type: 'error', message: '消息格式错误'});
      if (!player || player.ws !== ws) return;
      if (online(r) !== 2) return send(ws, {type: 'error', message: '等待双方在线后继续'});
      if (msg.type === 'move') {
        if (!Rules.move(r.game, msg, player.side)) return send(ws, {type: 'error', message: '当前不能这样走棋'});
      } else if (msg.type === 'resign') {
        if (r.game.over) return;
        r.game.over = true; r.game.winner = Rules.other(player.side); r.game.reason = '认输';
      } else if (msg.type === 'restart') {
        // 只允许结束后开启下一局，重复请求不会清空正在进行的新局。
        if (!r.game.over) return;
        r.game = Rules.newGame();
      } else return;
      broadcast(r);
    });
    ws.on('close', () => {
      r.watchers.delete(ws);
      if (player?.ws === ws) player.ws = null;
      empty(r); broadcast(r);
    });
  }
  wss.on('connection', (ws, req) => {
    ws.on('error', () => ws.terminate());
    const query = new URL(req.url, 'http://localhost').searchParams;
    // 凭据放入握手协议头，不放进 URL，避免被反向代理的默认访问日志记录。
    const credential = (req.headers['sec-websocket-protocol'] || '').split(',').map(s => s.trim()).find(s => s.startsWith('seat-'));
    query.set('token', credential?.slice(5) || '');
    join(ws, query);
  });
  const timer = setInterval(() => {
    wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); });
    const now = Date.now();
    for (const [id, r] of rooms) {
      empty(r);
      if (r.emptySince !== null && now - r.emptySince >= (r.players.length || r.watchers.size ? 120000 : 30000)) rooms.delete(id);
    }
  }, 30000); timer.unref();
  function json(res, status, body) {
    res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(body));
  }
  async function handleHttp(req, res) {
    if (req.method === 'GET') return json(res, 200, {rooms: [...rooms.values()].map(publicRoom)});
    if (req.method !== 'POST') return json(res, 405, {error: '不支持的请求'});
    if (rooms.size >= 200) return json(res, 429, {error: '房间较多，请稍后再试'});
    try {
      let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 4096) return json(res, 413, {error: '请求过大'}); }
      const data = JSON.parse(body);
      if (!data || Array.isArray(data) || typeof data.nickname !== 'string' || !data.nickname.trim() || (data.roomName != null && typeof data.roomName !== 'string')) return json(res, 400, {error: '请填写昵称和正确的房间名称'});
      let id; do { id = crypto.randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(id));
      const name = data.nickname.trim().slice(0, 12);
      const r = {id, name: data.roomName?.trim().slice(0, 24) || `${name}的棋局`, players: [], watchers: new Set(), game: Rules.newGame(), emptySince: Date.now()};
      rooms.set(id, r); json(res, 200, {roomId: id});
    } catch { json(res, 400, {error: '请求格式错误'}); }
  }
  return {handleHttp, upgrade(req, socket, head) { wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req)); }, rooms, join,
    close() { clearInterval(timer); wss.clients.forEach(ws => ws.terminate()); wss.close(); }};
};
