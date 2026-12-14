// 仅在明确授权的发布验证中使用：保留一个自建测试房间，验证网页更新不切断中继字节流。
const {WebSocket}=require('../../apps/arcade-server/node_modules/ws');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const origin=process.env.KOF_QA_ORIGIN || 'http://127.0.0.1:8083';
const url=origin.startsWith('https:')?origin.replace(/^https:/,'wss:')+'/fight-ws':'ws://127.0.0.1:8082/fight-ws';
const out=process.env.KOF_QA_OUT || path.join(require('node:os').tmpdir(),'kof-continuity');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const startedAt=new Date().toISOString();
  const host=new WebSocket(url+'?create=1&name='+encodeURIComponent('发布连接连续性验证'),{origin});
  let guest,ending=false,failure='',received=0,sent=0;
  const pending=new Map(),messages=[];
  host.on('message',(data,binary)=>{
    if(binary){
      const sequence=data.readUInt32BE();
      if(!pending.delete(sequence))failure='unexpected stream payload';
      received++;
    } else messages.push(JSON.parse(data.toString()));
  });
  host.on('error',e=>{failure=e.message;});
  host.on('close',()=>{if(!ending)failure='host disconnected';});
  try {
    await once(host,'open');
    for(let i=0;i<100&&!messages.some(m=>m.t==='room');i++)await delay(100);
    const room=messages.find(m=>m.t==='room'); assert(room);
    guest=new WebSocket(url+'?join='+room.code,{origin});
    guest.on('message',(data,binary)=>{if(binary)guest.send(data);});
    guest.on('error',e=>{failure=e.message;});
    guest.on('close',()=>{if(!ending)failure='guest disconnected';});
    await once(guest,'open');
    for(let i=0;i<100&&!messages.some(m=>m.t==='ready');i++)await delay(100);
    assert(messages.some(m=>m.t==='ready'));
    console.log('READY continuity stream');
    const until=Date.now()+Number(process.env.KOF_QA_HOLD_MS||30000);
    while(Date.now()<until && !(process.env.KOF_QA_STOP_FILE&&fs.existsSync(process.env.KOF_QA_STOP_FILE))){
      if(failure)throw new Error(failure);
      const payload=Buffer.alloc(4); payload.writeUInt32BE(++sent); pending.set(sent,Date.now()); host.send(payload);
      await delay(250);
      if([...pending.values()].some(t=>Date.now()-t>5000))throw new Error('stream stalled');
    }
    await delay(500);
    assert(!failure,failure);assert(received>=3);assert.equal(pending.size,0);
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({origin,startedAt,endedAt:new Date().toISOString(),sent,received,uninterrupted:true},null,2),'utf8');
    console.log('PASS uninterrupted live WSS stream across frontend deployment',sent,received);
  } finally {
    ending=true; host.close();guest?.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
