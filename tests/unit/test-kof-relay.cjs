'use strict';
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {createRequire} = require('node:module');
const path = require('node:path');
const appRequire = createRequire(path.join(__dirname, '../../apps/arcade-server/package.json'));
const {WebSocket} = appRequire('ws');
const {server, wss, rooms} = require('../../apps/arcade-server/relay.cjs');
const clients = [];
const delay = ms => new Promise(r => setTimeout(r, ms));
async function client(query) {
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/fight-ws?${query}`);
  clients.push(ws);
  ws.messages = [];
  ws.on('message', (data, binary) => ws.messages.push(binary ? data : JSON.parse(data.toString())));
  await once(ws, 'open');
  return ws;
}
async function receive(ws, predicate) {
  for (let i=0;i<100;i++) {
    const index = ws.messages.findIndex(predicate);
    if (index >= 0) return ws.messages.splice(index,1)[0];
    await delay(10);
  }
  throw new Error('message timeout');
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const list = async () => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/rooms`);
    assert.equal(response.headers.get('cache-control'),'no-store');
    return (await response.json()).rooms;
  };
  assert.deepEqual(await list(),[]);
  const roomPass = require('node:crypto').randomBytes(7).toString('hex');
  const host = await client('create=1&pass='+roomPass+'&name='+encodeURIComponent('拳皇测试房'));
  const {code} = await receive(host, m => m.t === 'room');
  assert.match(code, /^[a-z2-9]{6}$/);
  assert.deepEqual((await list()).map(({id,name,players,capacity,locked})=>({id,name,players,capacity,locked})),
    [{id:code,name:'拳皇测试房',players:1,capacity:2,locked:true}]);
  assert.equal('pass' in (await list())[0],false,'列表不得公开密码');
  assert.deepEqual(Object.keys((await list())[0]).sort(),['capacity','createdAt','id','locked','name','players']);
  const bad = await client(`join=${code}&pass=wrong`);
  assert.equal((await receive(bad,m => m.t === 'deny')).reason, 'badpass');
  assert.equal(rooms.size,1, 'denied connection cannot delete another room');
  const guest = await client(`join=${code}&pass=${roomPass}`);
  await receive(guest,m=>m.t==='ready');
  await receive(host,m=>m.t==='ready');
  assert.equal((await list())[0].players,2,'列表实时显示满员状态');
  const third = await client(`join=${code}&pass=${roomPass}`);
  assert.equal((await receive(third,m=>m.t==='deny')).reason,'full');
  const payload = Buffer.from([0,1,127,128,255]);
  host.send(payload);
  assert.deepEqual(await receive(guest,Buffer.isBuffer),payload,'binary input preserves every byte');
  guest.send(payload);
  assert.deepEqual(await receive(host,Buffer.isBuffer),payload,'bidirectional input');
  guest.send('null');
  await delay(30);
  assert.equal(host.messages.filter(Buffer.isBuffer).length,0,'text cannot enter game byte stream');
  host.close();
  await receive(guest,m=>m.t==='bye');
  await delay(30);
  assert.equal(rooms.size,0,'host close frees room and peer');
  assert.deepEqual(await list(),[],'关闭的房间不得留在大厅');
  const missing=await client(`join=${code}`);
  assert.equal((await receive(missing,m=>m.t==='deny')).reason,'badcode');
  const invalid=await client('create=1&name='+encodeURIComponent('a'.repeat(41)));
  assert.equal((await receive(invalid,m=>m.t==='deny')).reason,'badname');
  const control=await client('create=1&name=a%0Ab');
  assert.equal((await receive(control,m=>m.t==='deny')).reason,'badname');
  assert.equal(rooms.size,0);
  const racingHost=await client('create=1');
  const racingRoom=await receive(racingHost,m=>m.t==='room');
  assert.equal(racingRoom.name,'来一局拳皇','兼容旧建房请求');
  const racers=await Promise.all([client('join='+racingRoom.code),client('join='+racingRoom.code)]);
  const outcomes=await Promise.all(racers.map(ws=>receive(ws,m=>m.t==='ready'||m.t==='deny')));
  assert.equal(outcomes.filter(m=>m.t==='ready').length,1,'并发加入只保留一个座位');
  assert.equal(outcomes.filter(m=>m.reason==='full').length,1);
  assert.equal((await list())[0].players,2);
  racingHost.close();
  await delay(40);
  assert.deepEqual(await list(),[]);
  console.log('PASS: KOF public lobby metadata/privacy, join race, room names/password/capacity, bidirectional byte stream and room cleanup');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  for (const ws of clients) ws.terminate();
  wss.close();
  server.close();
});
