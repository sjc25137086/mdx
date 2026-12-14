'use strict';
/* 自动化测试：3 人 2 轮完整对局 + 自动投掷 + 掉线兜底验证 */
const WebSocket = require('../../apps/dice-game/node_modules/ws');
const BASE = 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function createRoom(nickname, maxPlayers, totalRounds) {
  const res = await fetch(`${BASE}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, maxPlayers, totalRounds }),
  });
  return res.json();
}

function connect(roomId, nickname) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:3000/ws?roomId=${roomId}&nickname=${encodeURIComponent(nickname)}`);
    const events = [];
    ws.on('open', () => resolve({ ws, events }));
    ws.on('message', (d) => events.push(JSON.parse(d.toString())));
    ws.on('error', reject);
  });
}

function waitFor(events, pred, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const t = setInterval(() => {
      if (events.some(pred)) { clearInterval(t); resolve(true); }
      else if (Date.now() - t0 > timeoutMs) { clearInterval(t); resolve(false); }
    }, 50);
  });
}

let passed = 0;
let failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name}`); }
}

(async () => {
  console.log('== 1. 创建房间（3人/3轮）==');
  const created = await createRoom('房主甲', 3, 3);
  check('创建成功返回 roomId', created.ok && !!created.roomId);
  const roomId = created.roomId;

  console.log('== 2. 三名玩家连接加入 ==');
  const host = await connect(roomId, '房主甲');
  const p1 = await connect(roomId, '玩家一');
  const p2 = await connect(roomId, '玩家二');
  await sleep(400);
  const hostState = host.events.filter((e) => e.type === 'room_state').pop();
  check('房间状态人数=3', hostState && hostState.room.players.length === 3);

  console.log('== 3. 重复昵称拒绝 ==');
  const dup = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:3000/ws?roomId=${roomId}&nickname=玩家一`);
    ws.on('message', (d) => { resolve(JSON.parse(d.toString())); ws.close(); });
    ws.on('error', () => resolve(null));
  });
  check('重复昵称被拒绝', dup && dup.type === 'error');

  console.log('== 4. 全员准备 ==');
  host.ws.send(JSON.stringify({ type: 'ready' }));
  p1.ws.send(JSON.stringify({ type: 'ready' }));
  p2.ws.send(JSON.stringify({ type: 'ready' }));
  await sleep(400);
  const st = host.events.filter((e) => e.type === 'room_state').pop();
  check('全部已准备', st.room.players.every((p) => p.ready));

  console.log('== 5. 非房主开始被拒 ==');
  p1.ws.send(JSON.stringify({ type: 'start' }));
  await sleep(300);
  const err = p1.events.filter((e) => e.type === 'error').pop();
  check('返回 error', err && /房主/.test(err.message));

  console.log('== 6. 房主开始游戏 ==');
  host.ws.send(JSON.stringify({ type: 'start' }));
  await sleep(400);
  const gs = host.events.find((e) => e.type === 'game_start');
  check('收到 game_start 且 round=1', gs && gs.room.round === 1);

  console.log('== 7. 玩家一主动投掷第 1 轮 ==');
  p1.ws.send(JSON.stringify({ type: 'roll' }));
  await sleep(300);
  const rr = p1.events.filter((e) => e.type === 'roll_result' && e.nickname === '玩家一');
  check('收到 roll_result', rr.length === 1 && rr[0].round === 1);

  console.log('== 8. 未投掷者 3s 自动投掷（第 1 轮） ==');
  await waitFor(host.events, (e) => e.type === 'round_start' && e.round === 2);
  const r1 = host.events.filter((e) => e.type === 'roll_result' && e.round === 1);
  check('第 1 轮共 3 条 roll_result', r1.length === 3);

  console.log('== 9. 第 2 轮：玩家一断线，仍应自动投掷 ==');
  p1.ws.close(); // 模拟掉线
  await sleep(400);
  const notifyDisconnect = host.events.filter((e) => e.type === 'notify').pop();
  check('广播掉线通知', notifyDisconnect && /掉线/.test(notifyDisconnect.message));
  await waitFor(host.events, (e) => e.type === 'round_start' && e.round === 3);
  const r2p1 = host.events.filter((e) => e.type === 'roll_result' && e.nickname === '玩家一' && e.round === 2);
  check('断线玩家第 2 轮仍被自动投掷', r2p1.length === 1);

  console.log('== 10. 断线玩家重连（刷新页面场景） ==');
  const p1r = await connect(roomId, '玩家一');
  await sleep(300);
  const stRe = p1r.events.filter((e) => e.type === 'room_state').pop();
  check('重连后人数仍为 3', stRe && stRe.room.players.length === 3);

  console.log('== 11. 第 3 轮自动投掷 → 游戏结束 ==');
  await waitFor(host.events, (e) => e.type === 'game_over', 8000);
  const go = host.events.find((e) => e.type === 'game_over');
  check('收到 game_over', !!go);
  if (go) {
    check('totals 共 3 名玩家', go.totals.length === 3);
    check('每名玩家 3 轮点数', go.totals.every((t) => t.points.length === 3));
    const totalOk = go.totals.every((t) => t.total === t.points.reduce((a, b) => a + b, 0));
    check('总分计算正确', totalOk);
    check('获胜者包含于玩家列表', go.winner.every((w) => go.totals.some((t) => t.nickname === w)));
    console.log('  📊 结果:', go.totals.map((t) => `${t.nickname}:${t.total}`).join(' | '), '冠军:', go.winner.join('、'));
  }

  console.log('== 12. 房间列表状态 ==');
  const rooms = await (await fetch(`${BASE}/api/rooms`)).json();
  const myRoom = rooms.rooms.find((r) => r.id === roomId);
  check('房间状态=finished', myRoom && myRoom.status === 'finished');

  console.log('== 13. 玩家档案统计持久化 ==');
  const win = go ? go.winner[0] : '房主甲';
  const res = await fetch(`${BASE}/api/player`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname: win }),
  });
  const data = await res.json();
  check(`获胜者 ${win} gamesPlayed>=1 且 gamesWon>=1`, data.ok && data.player.gamesPlayed >= 1 && data.player.gamesWon >= 1);

  console.log(`\n===== 结果: ${passed} 通过, ${failed} 失败 =====`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });
