'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const {once} = require('node:events');
const R = require('../../apps/games-server/xiangqi-rules');
const wsModule = require('../../apps/games-server/node_modules/ws');
const create = require('../../apps/games-server/xiangqi-server');
const empty = () => Array.from({length: 10}, () => Array(9).fill(''));
const m = (fx, fy, tx, ty) => ({fx, fy, tx, ty});
const b = R.initialBoard();
assert.equal(b.flat().filter(Boolean).length, 32);
assert.equal(R.moves(b, 'red').length, 44);
assert.equal(R.legal(b, 1, 9, 2, 7, 'red'), true);
b[8][1] = 'P'; assert.equal(R.legal(b, 1, 9, 2, 7, 'red'), false);
assert.equal(R.rawMove(b, 2, 9, 4, 7), true); b[8][3] = 'P'; assert.equal(R.rawMove(b, 2, 9, 4, 7), false);
assert.equal(R.rawMove(b, 0, 9, 0, 5), false);
assert.equal(R.rawMove(b, 1, 7, 1, 0), true); assert.equal(R.rawMove(b, 1, 7, 1, 2), false);
let c = empty(); c[9][4] = 'K'; c[0][4] = 'k'; c[5][4] = 'R';
assert.equal(R.checked(c, 'red'), false); assert.equal(R.legal(c, 4, 5, 3, 5, 'red'), false);
assert.equal(R.rawMove(c, 4, 9, 3, 9), true); assert.equal(R.rawMove(c, 4, 9, 4, 6), false);
c[5][2] = 'E'; assert.equal(R.rawMove(c, 2, 5, 4, 3), false);
c[6][0] = 'P'; assert.equal(R.rawMove(c, 0, 6, 1, 6), false); assert.equal(R.rawMove(c, 0, 6, 0, 7), false);
c[4][0] = 'P'; assert.equal(R.rawMove(c, 0, 4, 1, 4), true);
assert.equal(R.legal(c, 9, 0, 4, 4, 'red'), false); assert.equal(R.legal(c, 4, 5, 4, 99, 'red'), false);
let g = R.newGame(); const before = JSON.stringify(g);
assert.equal(R.move(g, m(0, 3, 0, 4), 'black'), false); assert.equal(JSON.stringify(g), before);
for (let i = 0; i < 2; i++) {
  for (const [move, s] of [[m(1,9,2,7),'red'],[m(1,0,2,2),'black'],[m(2,7,1,9),'red'],[m(2,2,1,0),'black']]) assert.equal(R.move(g, move, s), true);
}
assert.equal(g.over, true); assert.equal(g.winner, null); assert.match(g.reason, /三次/);
g = R.newGame(); g.quiet = 119; R.move(g, m(0,6,0,5), 'red'); assert.equal(g.over, true); assert.match(g.reason, /120/);
g = R.newGame(); g.board = empty(); g.board[0][4] = 'k'; g.board[9][4] = 'K';
g.board[2][3] = 'R'; g.board[2][5] = 'R'; g.board[3][4] = 'R'; g.board[2][4] = 'P';
assert.equal(R.move(g, m(4,2,4,1), 'red'), true); assert.equal(g.winner, 'red'); assert.equal(g.reason, '将死');
g = R.newGame(); g.board = empty(); g.board[0][4] = 'k'; g.board[9][4] = 'K';
g.board[1][3] = 'R'; g.board[1][5] = 'R'; g.board[5][4] = 'P'; g.board[3][0] = 'R';
assert.equal(R.move(g, m(0,3,0,4), 'red'), true); assert.equal(g.winner, 'red'); assert.equal(g.reason, '困毙');
console.log('PASS: 象棋七类走法、阻挡、送将/照面、将死、困毙、重复和棋与120步边界');

(async () => {
  const app = create(wsModule), clients = [];
  const server = http.createServer((req,res) => app.handleHttp(req,res));
  server.on('upgrade', (req,socket,head) => app.upgrade(req,socket,head));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const waitFor = (ws, predicate) => new Promise((resolve, reject) => {
    const known = ws.messages.find(predicate); if (known) return resolve(known);
    const timeout = setTimeout(() => { ws.off('data', listener); reject(Error('等待消息超时')); }, 3000);
    function listener(msg) { if (predicate(msg)) { clearTimeout(timeout); ws.off('data', listener); resolve(msg); } }
    ws.on('data', listener);
  });
  async function join(id, name, token = '', watch = false) {
    const ws = new wsModule.WebSocket(`${base.replace('http:', 'ws:')}/xiangqi/ws?${new URLSearchParams({roomId:id,nickname:name,mode:watch?'watch':'play'})}`, token ? ['xiangqi', `seat-${token}`] : ['xiangqi']);
    ws.messages = []; ws.on('message', raw => { const data = JSON.parse(raw); ws.messages.push(data); ws.emit('data', data); }); clients.push(ws);
    await once(ws, 'open'); return ws;
  }
  const send = (ws, data) => ws.send(JSON.stringify(data));
  try {
    for (const invalid of [null, [], 1, {}, {nickname:' '}, {nickname:'A',roomName:{}}]) {
      const res = await fetch(base, {method:'POST',body:JSON.stringify(invalid)}); assert.equal(res.status, 400);
    }
    const res = await fetch(base, {method:'POST',body:JSON.stringify({nickname:'甲',roomName:'<script>棋室</script>'})});
    const {roomId:id} = await res.json();
    const a = await join(id,'甲'), first = await waitFor(a,d=>d.type==='joined');
    assert.equal(first.side,'red'); assert.equal(first.token.length,48);
    send(a,{type:'move',...m(0,6,0,5)}); await waitFor(a,d=>d.type==='error' && /等待/.test(d.message));
    const b = await join(id,'乙'); await waitFor(b,d=>d.type==='joined');
    const watch = await join(id,'观众','',true); await waitFor(watch,d=>d.type==='joined');
    const full = await join(id,'第三人'); await waitFor(full,d=>d.type==='error');
    send(watch,{type:'move',...m(0,6,0,5)});
    send(a,null); await waitFor(a,d=>d.type==='error' && /格式/.test(d.message));
    send(a,{type:'move',...m(0,6,0,5)});
    await waitFor(b,d=>d.type==='state' && d.ply===1); await waitFor(watch,d=>d.type==='state' && d.ply===1);
    const publicData = JSON.stringify(await (await fetch(base)).json()); assert.ok(!publicData.includes(first.token)); assert.ok(!publicData.includes('token'));
    a.close(); await once(a,'close');
    const imposter = await join(id,'甲'); await waitFor(imposter,d=>d.type==='error');
    const restored = await join(id,'改名', first.token); const state = await waitFor(restored,d=>d.type==='joined'); assert.equal(state.ply,1); assert.equal(state.side,'red');
    send(restored,{type:'restart'}); send(b,{type:'move',...m(0,3,0,4)});
    await waitFor(restored,d=>d.type==='state' && d.ply===2);
    send(restored,{type:'resign'}); await waitFor(b,d=>d.type==='state' && d.over && d.winner==='black');
    const late = await join(id,'赛后观众','',true); const end = await waitFor(late,d=>d.type==='joined'); assert.equal(end.over,true);
    send(b,{type:'restart'}); const next = await waitFor(restored,d=>d.type==='state' && d.ply===0 && !d.over); assert.equal(next.board[6][0],'P');
    // 结束房间全员离开后仍按宽限期保留；只测试本地内存，不访问线上。
    const closed = clients.filter(ws=>ws.readyState===1).map(ws=>{ const promise=once(ws,'close');ws.close();return promise; }); await Promise.all(closed);
    // 客户端 close 先于服务端 close 回调完成，等待服务端真正释放连接后再断言。
    const deadline = Date.now() + 2000;
    while (app.rooms.get(id).emptySince === null && Date.now() < deadline) await new Promise(resolve=>setTimeout(resolve,10));
    assert.notEqual(app.rooms.get(id).emptySince,null);
    console.log('PASS: 真实 HTTP/WS 输入校验、双人/观战、座位令牌、断线快照、认输、赛后快照及重开');
  } finally { clients.forEach(ws=>ws.terminate()); app.close(); await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{ console.error(error);process.exitCode=1; });
