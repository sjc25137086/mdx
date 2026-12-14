"use strict";
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const app=path.join(__dirname,'../../apps/dice-game');
const serverSource=fs.readFileSync(path.join(app,'server.js'),'utf8');
let savedPlayers={players:{}};
const timers=new Map(); let timerId=0;
const clock={setTimeout(fn){const id=++timerId;timers.set(id,fn);return id;},clearTimeout(id){timers.delete(id);},setInterval(){return 1;},clearInterval(){}};
const math=Object.create(Math);
const context={console:{log(){}},process:{env:{}},__dirname:app,URL,Buffer,Math:math,...clock,
require(name){
  if(name==='http')return{createServer(){return{on(){},listen(port,cb){cb();}};}};
  if(name==='path')return path;
  // 玩家文件使用内存替身，完整结算测试不接触本机或线上数据。
  if(name==='fs')return{existsSync(){return true;},readFileSync(){return JSON.stringify(savedPlayers);},writeFileSync(p,data){savedPlayers=JSON.parse(data);}};
  if(name==='ws')return{WebSocket:{OPEN:1},WebSocketServer:class{on(){}}};
  throw Error(name);
}};
vm.runInNewContext(serverSource+'\nglobalThis.api={createRoom,startGame,rollFor};',context);
for(const mode of ['lucky','ghost']){
 const room=context.api.createRoom('A',2,mode);const events=[];
 room.players=['A','B'].map(nickname=>({nickname,ready:true,ws:{readyState:1,send(data){events.push(JSON.parse(data));}}}));
 context.api.startGame(room);
 for(let round=1;round<=3;round++){
  let calls=0;math.random=()=>{calls++;return 0.5;};
  const before=events.filter(e=>e.type==='roll_result').length;
  context.api.rollFor(room,room.players[0]);context.api.rollFor(room,room.players[0]);
  assert.equal(calls,1);assert.equal(room.results.A[round-1],4);
  assert.equal(events.filter(e=>e.type==='roll_result').length-before,2);
  const event=events.filter(e=>e.type==='roll_result').at(-1);
  assert.equal(event.points,4);assert.equal(event.round,round);assert.equal('dice'in event,false);
  // 未投掷玩家走与服务端超时回调相同的路径，验证自动投掷仍只生成一个点数。
  const auto=timers.get(room.players[1].timer);assert.ok(auto);auto();
  assert.equal(calls,2);assert.equal(room.results.B[round-1],4);
 }
 assert.equal(room.status,'finished');assert.equal(room.results.A.length,3);
 const end=events.find(e=>e.type==='game_over');assert.equal(end.totals[0].total,12);
}
class Element{
 constructor(){this.dataset={};this.children=[];this.hidden=false;this.listeners={};this.classList={add(){}};this.value='';}
 appendChild(child){this.children.push(child);}addEventListener(type,fn){this.listeners[type]=fn;}
 set innerHTML(value){this.html=value;this.children=[];}get innerHTML(){return this.html;}
 querySelector(){return die;}
}
const elements=new Map();const element=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
const die=new Element();let connection;const intervals=new Map();let intervalId=0;
class Socket{static OPEN=1;constructor(){this.readyState=1;connection=this;}send(){}close(){}}
vm.runInNewContext(fs.readFileSync(path.join(app,'public/room.js'),'utf8'),{
 location:{pathname:'/dice/room.html',search:'?roomId=TEST',protocol:'https:',host:'example.test'},URLSearchParams,
 localStorage:{getItem(){return JSON.stringify({nickname:'A'});}},document:{getElementById:element,createElement(){return new Element();}},
 WebSocket:Socket,alert(text){throw Error(text);},setTimeout(){return 1;},clearTimeout(){},
 setInterval(fn,ms){const id=++intervalId;intervals.set(id,{fn,ms});return id;},clearInterval(id){intervals.delete(id);}
});
const emit=event=>connection.onmessage({data:JSON.stringify(event)});
const room={id:'TEST',host:'A',maxPlayers:2,totalRounds:3,mode:'lucky',status:'playing',round:1,players:[{nickname:'A'},{nickname:'B'}],results:{A:[],B:[]}};
emit({type:'room_state',room});
element('roll-btn').listeners.click();
assert.ok([...intervals.values()].some(v=>v.ms===80));
emit({type:'roll_result',nickname:'B',round:1,points:3});
assert.equal(element('roll-btn').disabled,true);
// 真实协议只有 points：这条消息原本会因 msg.dice 缺失而抛错，动画因此无法停止。
emit({type:'roll_result',nickname:'A',round:1,points:5});
assert.equal(die.dataset.face,5);assert.equal(element('my-sum').textContent,'本轮 5 点');
assert.equal(element('roll-btn').textContent,'✅ 已投掷');
assert.equal([...intervals.values()].filter(v=>v.ms===80).length,0);
emit({type:'round_start',round:2,totalRounds:3,rollTimeout:30000});
assert.equal(element('my-sum').hidden,true);assert.equal(element('roll-btn').disabled,false);
emit({type:'roll_result',nickname:'A',round:2,points:2});assert.equal(die.dataset.face,2);
emit({type:'room_state',room:{...room,round:2,results:{A:[5,6],B:[3]}}});assert.equal(die.dataset.face,6);
emit({type:'game_over',winner:['A'],instant:false,totals:[{nickname:'A',points:[5,6,2]},{nickname:'B',points:[3,2,1]}]});
assert.equal(element('roll-panel').hidden,true);
const html=fs.readFileSync(path.join(app,'public/room.html'),'utf8');
assert.equal((html.match(/class="die"/g)||[]).length,1);
assert.match(html,/room\.js\?v=[^"\s]+/);
assert.doesNotMatch(fs.readFileSync(path.join(app,'public/rooms.js'),'utf8'),/3 骰|msg\.dice/);
console.log('PASS: server single-point and duplicate/timeout rolls across 3 rounds in both modes; frontend one die, animation stops, reconnect restores face, next round and settlement render.');
