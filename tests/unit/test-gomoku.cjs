'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const root = path.join(__dirname, '../..');
const serverSource = fs.readFileSync(path.join(root, 'apps/games-server/server.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'apps/site/gomoku/index.html'), 'utf8');
const clientSource = html.match(/<script>([\s\S]*?)<\/script>/)[1];

class Client extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.events = []; }
  send(data) { this.events.push(JSON.parse(data)); }
  message(data) { this.emit('message', JSON.stringify(data)); }
  close() { this.readyState = 3; this.emit('close'); }
}
function backend() {
  let handler, cleanup, now = 100000;
  class Clock extends Date { static now() { return now; } }
  const context = {console: {log() {}}, process: {env: {}}, URL, Buffer, Date: Clock,
    setInterval(fn) { cleanup = fn; return {unref() {}}; },
    require(name) {
      if (name === './xiangqi-server') return require(path.join(root, 'apps/games-server/xiangqi-server.js'));
      if (name === 'http') return {createServer(fn) { handler = fn; return {on() {}, listen(p, cb) { cb(); }}; }};
      if (name === 'ws') return {WebSocket: {OPEN: 1}, WebSocketServer: class { constructor() { this.clients = new Set(); } on() {} }};
      throw Error(name);
    },
  };
  // 整个服务运行在隔离 VM，HTTP 与 WS 都是内存事件，不连接线上也不访问数据库。
  vm.runInNewContext(serverSource + '\nglobalThis.api={gomokuCreate,gomokuHandle,gomokuRooms,gomokuPublic};', context);
  return {api: context.api,
    join(room, nickname, mode = 'play') { const client = new Client(); context.api.gomokuHandle(client, new URLSearchParams({roomId: room.id, nickname, mode})); return client; },
    sweep(elapsed) { now += elapsed; cleanup(); },
    async post(body) {
      const req = new EventEmitter(); req.method = 'POST'; req.url = '/api/gomoku/rooms'; req.headers = {host: 'localhost'}; req.destroy = () => {};
      const result = {};
      const promise = handler(req, {writeHead(code) { result.status = code; }, end(data) { result.body = JSON.parse(data); }});
      req.emit('data', typeof body === 'string' ? body : JSON.stringify(body)); req.emit('end'); await promise;
      return result;
    },
  };
}
function page(createRoom) {
  const elements = new Map(), sockets = [], timers = new Map(); let timerId = 0;
  const drawing = new Proxy({}, {get(target, name) { if (name === 'createRadialGradient') return () => ({addColorStop() {}}); return target[name] ?? (() => {}); }});
  class Element {
    constructor() { this.value = ''; this.style = {}; this.textContent = ''; this.listeners = {}; this.classes = new Set(); this.classList = {add: n => this.classes.add(n), remove: n => this.classes.delete(n), toggle: (n, on) => on ? this.classes.add(n) : this.classes.delete(n)}; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    getContext() { return drawing; }
    getBoundingClientRect() { return {left: 0, top: 0, width: 560}; }
  }
  const el = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  class Socket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(data) { assert.equal(this.readyState, Socket.OPEN); this.sent.push(JSON.parse(data)); }
    close() { this.readyState = 3; this.onclose?.(); }
    joined(state = {}) {
      this.readyState = 1;
      this.receive({type: 'joined', color: 1, names: ['A', 'B'], onlineCount: 2,
        board: Array.from({length: 15}, () => Array(15).fill(0)), turn: 1, over: false, winner: null, draw: false, ...state});
    }
    receive(message) { this.onmessage({data: JSON.stringify(message)}); }
  }
  const context = {document: {getElementById: el}, localStorage: {getItem() { return 'A'; }, setItem() {}}, location: {protocol: 'https:', host: 'example.test'}, WebSocket: Socket,
    AbortSignal, fetch: async (url, options) => options?.method === 'POST' ? createRoom(url, options) : {json: async () => ({rooms: []})},
    alert() {}, setInterval() {},
    setTimeout(fn, delay) { const id = ++timerId; timers.set(id, {fn, delay}); return id; }, clearTimeout(id) { timers.delete(id); },
  };
  vm.runInNewContext(clientSource.replace(/\}\)\(\);\s*$/, 'globalThis.api={connect,renderRooms};})();'), context);
  return {api: context.api, el, sockets, timers,
    run(delay) { const timer = [...timers].find(([, value]) => value.delay === delay); assert.ok(timer, 'missing timer: ' + delay); timers.delete(timer[0]); timer[1].fn(); },
    clickBoard() { el('board').listeners.click({clientX: 28, clientY: 28}); },
  };
}
(async () => {
  const b = backend();
  const invalidBodies = ['null', '[]', '1', 'true', '"name"', '{', '{}', '{"nickname":null}', '{"nickname":[]}', '{"nickname":{"toString":null}}', '{"nickname":"   "}', '{"nickname":"A","roomName":{}}'];
  for (const body of invalidBodies) assert.equal((await b.post(body)).status, 400);
  assert.equal(b.api.gomokuRooms.size, 0);
  const valid = await b.post({nickname: 'A', roomName: '测试'});
  assert.equal(valid.status, 200);
  const room = b.api.gomokuRooms.get(valid.body.roomId);
  const a = b.join(room, 'A'), white = b.join(room, 'B');
  for (const value of [null, [], 1, true, 'move', {}, {type: null}, {type: []}]) {
    a.message(value); assert.equal(a.events.at(-1).type, 'error'); assert.equal(room.history.length, 0);
  }
  a.emit('message', '{');
  a.message({type: 'move', x: 7, y: 7}); assert.equal(room.history.length, 1);
  white.close();
  const publicRoom = JSON.parse(JSON.stringify(b.api.gomokuPublic(room)));
  assert.equal(publicRoom.playerCount, 2); assert.equal(publicRoom.onlineCount, 1);
  assert.deepEqual(publicRoom.onlinePlayerNames, ['A']);
  const newcomer = b.join(room, 'C');
  assert.match(newcomer.events[0].message, /房间已满/);
  const lobby = page(); lobby.api.renderRooms([publicRoom]);
  assert.doesNotMatch(lobby.el('roomlist').innerHTML, /data-act="join"/);
  // 原玩家的座位保留，新人只有观战入口；同一列表在原玩家本人看来显示重连。
  a.close(); const rejoinLobby = page(); rejoinLobby.api.renderRooms([JSON.parse(JSON.stringify(b.api.gomokuPublic(room)))]);
  assert.match(rejoinLobby.el('roomlist').innerHTML, />重连<\/button>/);
  const rejoined = b.join(room, 'A'); assert.equal(rejoined.events[0].type, 'joined');
  const duplicate = b.join(room, 'A'); assert.equal(duplicate.events[0].type, 'error');
  rejoined.readyState = 3;
  const replacement = b.join(room, 'A'); assert.equal(replacement.events[0].type, 'joined');
  rejoined.emit('close'); assert.equal(room.players[0].ws, replacement);
  const fresh = page(); fresh.api.renderRooms([{...publicRoom, playerCount: 1, playerNames: ['B'], onlinePlayerNames: ['B']}]);
  assert.match(fresh.el('roomlist').innerHTML, />加入<\/button>/);

  const p = page(); p.api.connect('ROOM', 'play'); const first = p.sockets[0]; first.joined(); p.clickBoard(); assert.equal(first.sent.length, 1);
  first.receive({type: 'error', message: '消息格式错误'});
  assert.equal(p.el('game').classes.has('show'), true);
  assert.equal(p.el('connectionStatus').textContent, '消息格式错误');
  p.clickBoard(); assert.equal(first.sent.length, 2, '局内协议错误不会中断当前连接');
  first.close(); assert.match(p.el('connectionStatus').textContent, /正在重连/);
  p.clickBoard(); p.el('againBtn').onclick(); assert.equal(first.sent.length, 2);
  p.run(2000); const second = p.sockets[1]; assert.match(second.url, /roomId=ROOM/); assert.match(second.url, /mode=play/);
  second.joined(); assert.equal(p.el('connectionStatus').style.display, 'none');
  p.clickBoard(); assert.equal(second.sent.length, 1);
  first.onclose(); first.receive({type: 'error', message: '房间不存在'}); assert.equal(p.el('game').classes.has('show'), true);
  second.close(); p.el('backBtn').onclick(); assert.equal(p.timers.size, 0); assert.equal(p.el('lobby').style.display, 'flex');
  p.api.connect('ROOM', 'watch'); p.sockets.at(-1).close(); p.run(2000); assert.match(p.sockets.at(-1).url, /mode=watch/);
  p.sockets.at(-1).receive({type: 'error', message: '房间不存在或已解散'}); assert.equal(p.timers.size, 0); assert.equal(p.el('lobby').style.display, 'flex');
  const expired = page(); expired.api.connect('ROOM', 'play'); expired.run(5000); assert.match(expired.el('connectionStatus').textContent, /正在重连/);
  const exhausted = page(); exhausted.api.connect('ROOM', 'play'); exhausted.sockets[0].close();
  for (let i = 0; i < 30; i++) { exhausted.run(2000); exhausted.sockets.at(-1).close(); }
  assert.equal(exhausted.timers.size, 0); assert.equal(exhausted.el('lobby').style.display, 'flex'); assert.match(exhausted.el('connectionStatus').textContent, /无法恢复/);
  const waitingOld = page(); waitingOld.api.connect('ROOM', 'play'); waitingOld.sockets[0].close(); waitingOld.run(2000);
  waitingOld.sockets.at(-1).receive({type: 'error', message: '该昵称已在房间中'}); assert.match(waitingOld.el('connectionStatus').textContent, /正在重连/);
  waitingOld.run(2000); waitingOld.sockets.at(-1).joined(); assert.equal(waitingOld.el('connectionStatus').style.display, 'none');

  const game = b.api.gomokuCreate('black', '规则验证');
  const black = b.join(game, 'black');
  black.message({type: 'move', x: 0, y: 0});
  assert.equal(game.history.length, 0);
  let opponent = b.join(game, 'white');
  opponent.close();
  black.message({type: 'move', x: 0, y: 0});
  assert.equal(game.history.length, 0);
  opponent = b.join(game, 'white');
  for (let x = 0; x < 5; x++) {
    black.message({type: 'move', x, y: 0});
    if (x === 0) {
      opponent.message({type: 'restart'});
      assert.equal(game.board[0][0], 1, '对局中重开不能清盘');
    }
    if (x < 4) opponent.message({type: 'move', x, y: 2});
  }
  assert.equal(game.over, true);
  const spectator = b.join(game, 'viewer', 'watch');
  const finished = spectator.events.find(event => event.type === 'joined');
  assert.equal(finished.winner, 1);
  assert.equal(finished.over, true);
  opponent.close();
  black.message({type: 'restart'});
  assert.equal(game.over, true, '对手离线时保留原结果');
  opponent = b.join(game, 'white');
  assert.equal(opponent.events[0].winner, 1, '重连返回已结束的结果');
  black.message({type: 'restart'});
  assert.equal(game.over, false);
  assert.equal(game.history.length, 0);
  black.message({type: 'move', x: 0, y: 0});
  opponent.message({type: 'restart'});
  assert.equal(game.history.length, 1, '延迟的重开请求不能清理新棋局');

  const neverJoined = b.api.gomokuCreate('host', '未加入');
  const watchOnly = b.api.gomokuCreate('host', '仅观战');
  const watcher = b.join(watchOnly, 'watch only', 'watch');
  b.sweep(120000);
  assert.equal(b.api.gomokuRooms.has(neverJoined.id), false);
  assert.equal(b.api.gomokuRooms.has(watchOnly.id), true);
  black.close(); opponent.close();
  b.sweep(120000);
  assert.equal(b.api.gomokuRooms.has(game.id), true);
  spectator.close();
  watcher.close();
  b.sweep(29999);
  assert.equal(b.api.gomokuRooms.has(game.id), true);
  const returned = b.join(game, 'viewer', 'watch');
  b.sweep(1);
  assert.equal(b.api.gomokuRooms.has(game.id), true, '重连观战取消旧空房计时');
  assert.equal(b.api.gomokuRooms.has(watchOnly.id), false);
  returned.close();
  b.sweep(30000);
  assert.equal(b.api.gomokuRooms.has(game.id), false);

  const boardPage = page();
  boardPage.api.connect('BOARD', 'play');
  const boardSocket = boardPage.sockets[0];
  boardSocket.joined({names: ['A'], onlineCount: 1});
  assert.match(boardPage.el('turnText').textContent, /等待对手加入/);
  boardPage.clickBoard();
  assert.equal(boardSocket.sent.length, 0);
  boardSocket.receive({...finished, type: 'start', turn: 1, onlineCount: 2,
    board: Array.from({length: 15}, () => Array(15).fill(0))});
  boardPage.clickBoard();
  assert.equal(boardSocket.sent.length, 1);
  boardSocket.receive({type: 'opponent_left', onlineCount: 1});
  assert.match(boardPage.el('turnText').textContent, /等待对手重连/);
  boardPage.clickBoard();
  assert.equal(boardSocket.sent.length, 1);
  boardSocket.joined({...finished, color: 0});
  assert.match(boardPage.el('winMsg').textContent, /black 获胜/);
  assert.equal(boardPage.el('overlay').classes.has('show'), true);
  assert.equal(boardPage.el('againBtn').style.display, 'none');
  boardSocket.joined({over: true, winner: null, draw: true, onlineCount: 1});
  assert.equal(boardPage.el('winMsg').textContent, '平局');
  assert.equal(boardPage.el('againBtn').disabled, true);
  boardSocket.receive({type: 'player_back', onlineCount: 2});
  boardPage.el('againBtn').onclick();
  assert.equal(boardSocket.sent.at(-1).type, 'restart');
  boardSocket.receive({type: 'restart', turn: 1});
  assert.equal(boardPage.el('overlay').classes.has('show'), false);
  boardPage.api.renderRooms([{...publicRoom, status: 'finished', onlinePlayerNames: ['B']}]);
  assert.match(boardPage.el('roomlist').innerHTML, />重连<\/button>/);

  let rejectCreate, attempts = 0;
  const createPage = page(() => {
    attempts++;
    if (attempts === 1) return new Promise((_, reject) => { rejectCreate = reject; });
    if (attempts === 2) return {ok: false, json: async () => ({ok: false, error: '房间创建被拒绝'})};
    return {ok: true, json: async () => ({ok: true, roomId: 'CREATED'})};
  });
  const createButton = createPage.el('createBtn');
  const pending = createButton.onclick();
  await createButton.onclick();
  assert.equal(attempts, 1, '同一次提交不能重复创建');
  assert.equal(createButton.disabled, true);
  rejectCreate(new Error('offline'));
  await pending;
  assert.equal(createButton.disabled, false);
  assert.match(createPage.el('connectionStatus').textContent, /检查网络/);
  await createButton.onclick();
  assert.match(createPage.el('connectionStatus').textContent, /创建被拒绝/);
  await createButton.onclick();
  assert.match(createPage.sockets[0].url, /roomId=CREATED/);
  console.log('PASS: gomoku input validation, seats, reconnect, play/rematch guards, finished snapshot, spectator cleanup and room creation feedback.');
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
