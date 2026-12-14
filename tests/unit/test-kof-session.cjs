'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {stripTypeScriptTypes} = require('node:module');
const root = path.resolve(__dirname, '../..');
const source = stripTypeScriptTypes(fs.readFileSync(path.join(root,'apps/kof-game/src/lib/net-session.ts'),'utf8'))
  .replace(/^export /gm,'') + '\nexports.acceptsNetControl=acceptsNetControl;exports.NetBootBarrier=NetBootBarrier;';
const moduleContext = {exports:{},setTimeout,clearTimeout,setInterval,clearInterval};
vm.runInNewContext(source,moduleContext);
const {acceptsNetControl:accept,NetBootBarrier} = moduleContext.exports;
const context = {role:'join',phase:'waiting',round:0,mine:{id:'iori',locked:true},opponent:{id:'kyo',locked:true},
  characters:new Set(['kyo','iori']),stages:new Set(['chapel']),groups:new Set(['chars']),peerFinished:false,last:null};
const go = {t:'go',seq:1,p1:'kyo',p2:'iori',stage:'chapel',dm:'16:9'};
assert(accept(go,context));
assert(!accept(go,{...context,role:'host'}),'guest cannot command the host to boot');
assert(!accept(go,{...context,phase:'fight'}),'duplicate/in-flight boot is refused');
assert(!accept(go,{...context,round:1}),'old round is refused');
assert(!accept({...go,p1:'missing'},context));
assert(!accept({...go,p1:'iori',p2:'kyo'},context),'picks must match the agreed sides');
assert(!accept({...go,dm:'invalid'},context));
assert(!accept({...go,seq:undefined},context),'old protocol without a round is refused');
assert(accept({t:'lock',seq:0,role:'host',id:'kyo',idx:0},context),'late host lock must reach a waiting guest');
assert(!accept({t:'lock',seq:0,role:'guest',id:'kyo',idx:0},context));
assert(!accept({t:'lock',seq:0,role:'host',id:'missing',idx:0},context));
assert(accept({t:'group',seq:0,src:'chars'},{...context,phase:'connecting'}),'early group sync is preserved');
assert(!accept({t:'group',seq:0,src:'unknown'},{...context,phase:'groupselect'}));
const finished = {...context,phase:'postfight',round:1,peerFinished:true,last:{p1:'kyo',p2:'iori',stage:'chapel'}};
assert(accept({...go,seq:2},finished));
assert(!accept({...go,seq:2},{...finished,peerFinished:false}));
assert(accept({t:'back',seq:1},finished));
assert(!accept({t:'back',seq:0},finished));
assert(!accept({t:'back',seq:1},{...finished,role:'host'}));
assert(accept({t:'rematch',seq:1},{...finished,role:'host'}));
assert(!accept({t:'rematch',seq:1},finished));

// 使用真实资源对象的替身检查实例归属：退出 A 不得取消网页或 B 的资源。
let frameId = 0;
const frames = new Map();
class AudioContextMock {constructor(){this.closed=0;} close(){this.closed++;return Promise.resolve();}}
const browser = {console:{debug(){},warn(){},log(){}},crypto:require('node:crypto').webcrypto,
  performance,TextEncoder,TextDecoder,setTimeout,clearTimeout,AudioContext:AudioContextMock,
  requestAnimationFrame:callback=>{const id=++frameId;frames.set(id,callback);return id;},
  cancelAnimationFrame:id=>frames.delete(id)};
vm.runInNewContext(fs.readFileSync(path.join(root,'apps/kof-game/public/game/wasm_exec.js'),'utf8'),browser);
const a = new browser.WasmRuntime(), b = new browser.WasmRuntime();
let pageFrame, aFrame, bFrame;
a._withRuntime(()=>{a._enterGo(()=>{pageFrame=browser.requestAnimationFrame(()=>{});});aFrame=browser.requestAnimationFrame(()=>{});});
b._withRuntime(()=>{bFrame=browser.requestAnimationFrame(()=>{});});
const audioA = new AudioContextMock(), audioB = new AudioContextMock();
a._trackNew(AudioContextMock,audioA); b._trackNew(AudioContextMock,audioB);
const node = {context:audioA,onaudioprocess:()=>{},disconnected:0,disconnect(){this.disconnected++;}};
a._trackCall(audioA,'createScriptProcessor',[],node);
const target = new EventTarget(); let ownCalls=0,pageCalls=0;
const ownListener = ()=>ownCalls++;
target.addEventListener('input',ownListener);target.addEventListener('input',()=>pageCalls++);
a._trackCall(target,'addEventListener',['input',ownListener],undefined);
const timer = setTimeout(()=>assert.fail('disposed runtime timer fired'),1000);
a._scheduledTimeouts.set(1,timer);
const lateCallback = a._makeFuncWrapper(1);
a.dispose(); a.dispose();
assert(!frames.has(aFrame)); assert(frames.has(pageFrame)); assert(frames.has(bFrame));
assert.equal(audioA.closed,1); assert.equal(audioB.closed,0);
assert.equal(node.onaudioprocess,null); assert.equal(node.disconnected,1);
target.dispatchEvent(new Event('input'));assert.equal(ownCalls,0);assert.equal(pageCalls,1);
assert.equal(a._scheduledTimeouts.size,0);assert.doesNotThrow(()=>lateCallback());
b.dispose();assert.equal(audioB.closed,1);assert(!frames.has(bFrame));

(async()=>{
  const left = new NetBootBarrier(), right = new NetBootBarrier(); const order=[];
  const first=left.wait(1,()=>order.push('flush-left'),()=>{order.push('ready-left');right.accept(1);return true;},()=>true);
  const second=right.wait(1,()=>order.push('flush-right'),()=>{order.push('ready-right');left.accept(1);return true;},()=>true);
  await Promise.all([first,second]);
  assert.deepEqual(order,['flush-left','ready-left','flush-right','ready-right']);
  const early=new NetBootBarrier();early.accept(2);await early.wait(2,()=>{},()=>true,()=>true);
  const cancelled=new NetBootBarrier();const pending=cancelled.wait(1,()=>{},()=>true,()=>true);cancelled.cancel();
  await assert.rejects(pending,/取消/);
  const stale=new NetBootBarrier();stale.accept(1);await assert.rejects(stale.wait(2,()=>{},()=>true,()=>true,5),/超时/);
  await assert.rejects(new NetBootBarrier().wait(1,()=>{},()=>true,()=>false),/断开/);
  await assert.rejects(new NetBootBarrier().wait(1,()=>{},()=>false,()=>true),/发送/);
  console.log('PASS KOF message roles/phases/rounds, two-peer boot barrier, per-runtime audio/frame/listener/timer disposal');
})().catch(error=>{console.error(error);process.exitCode=1;});
