// 本机验证新旧引擎隔离，不启动对局、不操作玩家数据；公网需单独指定已授权入口。
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const origin=process.env.KOF_QA_ORIGIN || 'http://127.0.0.1:8083';
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.KOF_QA_EXECUTABLE_PATH,
    channel:process.env.KOF_QA_EXECUTABLE_PATH?undefined:'msedge',headless:true});
  const host=await (await browser.newContext()).newPage(),guest=await (await browser.newContext()).newPage();
  const lines=[];
  for(const p of[host,guest])p.on('console',m=>lines.push(m.text()));
  try {
    if(process.env.KOF_QA_OLD_BRIDGE) {
      // 同一人物/引擎下只更换旧网站协议，必须仍被拒绝，不能靠引擎版本差异冒充协议隔离。
      await guest.route(/\/game\/webrtc\.js(\?|$)/,r=>r.fulfill({path:process.env.KOF_QA_OLD_BRIDGE,contentType:'text/javascript'}));
    } else {
      const oldManifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../../apps/kof-game/public/game/engine-fs/manifest.json'),'utf8'));
      delete oldManifest.engineStamp;
      await guest.route('**/game/engine-fs/manifest.json',r=>r.fulfill({json:oldManifest}));
    }
    if(process.env.KOF_QA_OLD_ENGINE_FILE){
      const old=fs.readFileSync(process.env.KOF_QA_OLD_ENGINE_FILE);
      await guest.route(/\/game\/engine\.wasm(\.gz)?(\?|$)/,r=>r.fulfill({
        body:r.request().url().includes('.wasm.gz')?require('node:zlib').gzipSync(old):old,
        contentType:r.request().url().includes('.wasm.gz')?'application/gzip':'application/wasm',
      }));
    }
    await host.goto(origin+'/play?net=1');
    const name='版本隔离验证 '+Date.now();
    await host.getByLabel('房间名称',{exact:true}).fill(name);
    await host.getByRole('button',{name:'创建房间',exact:true}).click();
    await host.getByText('等待对手加入…',{exact:true}).waitFor();
    await guest.goto(origin+'/play?net=1');
    await guest.getByRole('button',{name:'加入'+name,exact:true}).click();
    await guest.waitForFunction(()=>!globalThis.ikemenNet?.connected() && typeof globalThis.engineBuildHex==='string',null,{timeout:60000});
    for(let i=0;i<100&&!lines.some(x=>x.includes('BUILD MISMATCH'));i++)await host.waitForTimeout(100);
    assert(lines.some(x=>x.includes('BUILD MISMATCH')),'新旧引擎未被拒绝');
    const hashes=await Promise.all([host,guest].map(p=>p.evaluate(()=>globalThis.engineBuildHex)));
    if(process.env.KOF_QA_OLD_BRIDGE) assert.equal(hashes[0],hashes[1],'protocol-only test must use the same engine/roster');
    else assert.notEqual(hashes[0],hashes[1]);
    console.log('PASS actual '+(process.env.KOF_QA_OLD_BRIDGE?'new/old session protocol':'new/old engine Build ID')+' mismatch refused',JSON.stringify(hashes));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
