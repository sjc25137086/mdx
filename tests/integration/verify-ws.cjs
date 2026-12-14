"use strict";
const assert = require('node:assert/strict');
const WebSocket = require('node:module').createRequire(require('node:path').resolve(__dirname, '../../apps/games-server/package.json'))('ws');
const base = new URL(process.env.TEST_ORIGIN || 'http://127.0.0.1:8080').origin;
const clients = [];
const checks = [];
const deadline = setTimeout(() => { console.error('verification timeout'); process.exit(1); }, 20000);
function connect(path) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + path);
    const events = [];
    const subscribers = new Set();
    const client = {ws, events, wait(predicate) {
      const existing = events.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => { subscribers.delete(listener); rej(new Error('event timeout')); }, 6000);
        const listener = event => {
          if (predicate(event)) { clearTimeout(timer); subscribers.delete(listener); res(event); }
        };
        subscribers.add(listener);
      });
    }};
    // 先监听再等待握手完成，避免初始房间快照在调用方订阅前到达而丢失。
    ws.on('message', data => {
      const event = JSON.parse(data.toString());
      events.push(event);
      for (const listener of [...subscribers]) listener(event);
    });
    ws.on('error', reject);
    ws.on('open', () => resolve(client));
    clients.push(client);
  });
}
async function create(path, payload) {
  const result = await fetch(base + path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.ok, true);
  assert.ok(body.roomId);
  return body.roomId;
}
(async () => {
  try {
    // 只使用内存房间验证加入与准备，不注册玩家、不完成骰子对局，避免写入测试战绩。
    const diceId = await create('/dice/api/rooms', {nickname:'rvhost', maxPlayers:2, mode:'lucky'});
    const diceHost = await connect('/dice/ws?roomId=' + diceId + '&nickname=rvhost');
    const diceGuest = await connect('/dice/ws?roomId=' + diceId + '&nickname=rvguest');
    await diceHost.wait(e => e.type === 'room_state' && e.room.players.length === 2);
    await diceGuest.wait(e => e.type === 'room_state' && e.room.players.length === 2);
    diceHost.ws.send(JSON.stringify({type:'ready'}));
    diceGuest.ws.send(JSON.stringify({type:'ready'}));
    for (const client of [diceHost, diceGuest]) {
      await client.wait(e => e.type === 'room_state' && e.room.players.length === 2 && e.room.players.every(p => p.ready));
    }
    checks.push({name:'dice_https_create_wss_join_and_two_player_ready_sync', ok:true});
    diceHost.ws.close(); diceGuest.ws.close();
    const gomokuId = await create('/api/gomoku/rooms', {nickname:'rvblack', roomName:'restore-check'});
    const black = await connect('/gomoku/ws?roomId=' + gomokuId + '&nickname=rvblack');
    const white = await connect('/gomoku/ws?roomId=' + gomokuId + '&nickname=rvwhite');
    assert.equal((await black.wait(e => e.type === 'joined')).color, 1);
    assert.equal((await white.wait(e => e.type === 'joined')).color, 2);
    await black.wait(e => e.type === 'start');
    await white.wait(e => e.type === 'start');
    black.ws.send(JSON.stringify({type:'move', x:7, y:7}));
    for (const client of [black, white]) {
      const move = await client.wait(e => e.type === 'move' && e.x === 7 && e.y === 7);
      assert.equal(move.color, 1); assert.equal(move.turn, 2);
    }
    checks.push({name:'gomoku_https_create_wss_start_and_move_sync', ok:true});
    console.log(JSON.stringify({verified_at:new Date().toISOString(), checks}));
  } finally {
    // 无论断言是否通过都关闭测试连接，交由原服务按既有宽限期清理内存房间。
    for (const client of clients) client.ws.close();
    clearTimeout(deadline);
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
