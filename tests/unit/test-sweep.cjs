'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = path.join(__dirname, '../../apps/dice-game');
const source = fs.readFileSync(path.join(app, 'server.js'), 'utf8');

class Client {
  constructor() { this.readyState = 1; this.events = []; this.handlers = {}; }
  on(name, callback) { this.handlers[name] = callback; }
  send(data) { this.events.push(JSON.parse(data)); }
  close() { this.readyState = 3; this.handlers.close?.(); }
  message(data) { this.handlers.message(JSON.stringify(data)); }
}

function server() {
  let saved = {players: {}};
  const math = Object.create(Math);
  math.random = () => 0.5;
  const context = {
    console: {log() {}}, process: {env: {}}, __dirname: app, URL, Buffer, Math: math,
    setTimeout() { return 1; }, clearTimeout() {}, setInterval() { return 1; },
    require(name) {
      if (name === 'path') return path;
      if (name === 'http') return {createServer() { return {on() {}, listen(p, fn) { fn(); }}; }};
      // 完整结算与胜场检查只使用内存替身，禁止测试读写真实玩家档案。
      if (name === 'fs') return {existsSync() { return true; }, readFileSync() { return JSON.stringify(saved); }, writeFileSync(p, data) { saved = JSON.parse(data); }};
      if (name === 'ws') return {WebSocket: {OPEN: 1}, WebSocketServer: class { constructor() { this.handlers = {}; } on(name, fn) { this.handlers[name] = fn; } }};
      throw Error(name);
    },
  };
  vm.runInNewContext(source + '\nglobalThis.api={createRoom,startGame,rollFor,roomStateFull,wss};', context);
  return {api: context.api, math, stats: () => saved.players};
}

function page() {
  let connection;
  const die = {dataset: {}};
  class Element {
    constructor() { this.dataset = {}; this.children = []; this.listeners = {}; this.classes = new Set(); this.classList = {add: name => this.classes.add(name)}; }
    appendChild(child) { this.children.push(child); }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    querySelector() { return die; }
    set innerHTML(value) { this.children = []; this.html = value; }
    get innerHTML() { return this.html; }
  }
  const elements = new Map();
  const el = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  class Socket { static OPEN = 1; constructor() { this.readyState = 1; connection = this; } send() {} close() {} }
  vm.runInNewContext(fs.readFileSync(path.join(app, 'public/room.js'), 'utf8'), {
    location: {pathname: '/dice/room.html', search: '?roomId=TEST', protocol: 'https:', host: 'example.test'}, URLSearchParams,
    localStorage: {getItem() { return JSON.stringify({nickname: 'A'}); }}, document: {getElementById: el, createElement() { return new Element(); }},
    WebSocket: Socket, alert(message) { throw Error(message); }, setTimeout() { return 1; }, clearTimeout() {}, setInterval() { return 1; }, clearInterval() {},
  });
  return {emit(event) { connection.onmessage({data: JSON.stringify(event)}); }, banner() { return el('winner-text').textContent; },
    highlighted(players) { const row = el('table-body').children.at(-1); return players.filter((p, i) => row.children[i + 1].classes.has('winner-cell')).map(p => p.nickname); }};
}

const cases = [
  ['lucky', {A: [1,1,1], B: [6,6,6]}, ['A'], true],
  ['ghost', {A: [6,6,6], B: [1,1,1]}, ['A'], true],
  ['lucky', {A: [1,1,1], B: [1,1,1], C: [6,6,6]}, ['A','B'], true],
  ['ghost', {A: [6,6,6], B: [6,6,6], C: [1,1,1]}, ['A','B'], true],
  ['lucky', {A: [6,6,6], B: [5,5,5]}, ['A'], false],
  ['ghost', {A: [1,1,1], B: [2,2,2]}, ['A'], false],
  ['lucky', {A: [1,1,2], B: [2,2,2]}, ['B'], false],
  ['ghost', {A: [6,6,5], B: [2,2,2]}, ['B'], false],
  ['lucky', {A: [1,3,6], B: [2,4,4], C: [1,2,3]}, ['A','B'], false],
  ['ghost', {A: [1,3,6], B: [2,4,4], C: [6,6,5]}, ['A','B'], false],
];
for (const [mode, scores, expected, special] of cases) {
  const {api, math, stats} = server();
  const room = api.createRoom('A', Object.keys(scores).length, mode);
  const clients = Object.keys(scores).map(nickname => {
    const client = new Client();
    api.wss.handlers.connection(client, {url: '/ws?roomId=' + room.id + '&nickname=' + nickname});
    return client;
  });
  api.startGame(room);
  for (let round = 0; round < 3; round++) {
    room.players.forEach(player => { math.random = () => (scores[player.nickname][round] - 0.5) / 6; api.rollFor(room, player); });
    if (round < 2) assert.equal(clients[0].events.some(e => e.type === 'game_over'), false);
  }
  const result = clients[0].events.find(e => e.type === 'game_over');
  const snapshot = JSON.parse(JSON.stringify(api.roomStateFull(room)));
  assert.deepEqual(result.winner, expected);
  assert.equal(result.instant, special);
  assert.equal(snapshot.instant, special);
  assert.equal(snapshot.instantWinner, special ? expected[0] : null);
  assert.deepEqual(snapshot.winner, expected);
  for (const name of Object.keys(scores)) {
    assert.equal(stats()[name].gamesPlayed, 1);
    assert.equal(stats()[name].gamesWon, expected.includes(name) ? 1 : 0);
  }
  const live = page();
  live.emit({type: 'room_state', room: {...snapshot, status: 'playing'}});
  live.emit(result);
  assert.deepEqual(live.highlighted(snapshot.players), expected);
  const reloaded = page();
  reloaded.emit({type: 'room_state', room: snapshot});
  assert.deepEqual(reloaded.highlighted(snapshot.players), expected);
  assert.equal(reloaded.banner(), live.banner());
  assert.equal(reloaded.banner().includes('通杀'), special);
  // 真实重连分支也须允许替换已关闭的旧连接，并下发与实时结算一致的快照。
  clients[0].close();
  const reconnect = new Client();
  api.wss.handlers.connection(reconnect, {url: '/ws?roomId=' + room.id + '&nickname=A'});
  assert.equal(reconnect.events.some(e => e.type === 'error'), false);
  assert.equal(reconnect.events.find(e => e.type === 'room_state').room.instant, special);
  assert.equal(typeof reconnect.handlers.message, 'function');
  assert.equal(typeof reconnect.handlers.close, 'function');
  api.startGame(room);
  const reset = api.roomStateFull(room);
  assert.equal(reset.instant, false);
  assert.equal(reset.instantWinner, null);
  assert.equal(reset.winner.length, 0);
}
// 游戏中重连后继续操作，且旧连接的迟到 close 不能清除新连接；仍在线同名连接继续拒绝。
{
  const {api, math} = server();
  const room = api.createRoom('A', 2, 'lucky');
  const a = new Client(), b = new Client();
  api.wss.handlers.connection(a, {url: '/ws?roomId=' + room.id + '&nickname=A'});
  api.wss.handlers.connection(b, {url: '/ws?roomId=' + room.id + '&nickname=B'});
  const duplicate = new Client();
  api.wss.handlers.connection(duplicate, {url: '/ws?roomId=' + room.id + '&nickname=A'});
  assert.equal(duplicate.events[0].type, 'error');
  api.startGame(room); a.close();
  const rejoined = new Client();
  api.wss.handlers.connection(rejoined, {url: '/ws?roomId=' + room.id + '&nickname=A'});
  a.handlers.close();
  assert.equal(room.players[0].ws, rejoined);
  math.random = () => 0.5;
  rejoined.message({type: 'roll'});
  assert.equal(room.results.A[0], 4);
  rejoined.close();
  assert.equal(room.players[0].ws, null);
}
console.log('PASS: 10 settlement cases, winner highlights, live/reconnect banners, special reset, statistics and actual reconnect handlers.');
