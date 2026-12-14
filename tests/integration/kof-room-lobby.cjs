// 只验证格斗内存房间和浏览器界面；默认本机，公网必须显式设置已授权入口。
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const origin=process.env.KOF_QA_ORIGIN || 'http://127.0.0.1:8083';
const out=process.env.KOF_QA_OUT || path.join(require('node:os').tmpdir(),'kof-room-lobby');
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.KOF_QA_EXECUTABLE_PATH,
    channel:process.env.KOF_QA_EXECUTABLE_PATH?undefined:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  const host=await context.newPage(),guest=await context.newPage(),viewer=await context.newPage();
  const logs=[];
  let hostListRequests=0;
  host.on('request',r=>{if(r.url().includes('/api/kof-rooms'))hostListRequests++;});
  for(const p of[host,guest,viewer]){
    p.on('dialog',d=>d.accept());
    p.on('pageerror',e=>logs.push(e.message));
    if(process.env.KOF_QA_GAME_FIXTURES==='1') {
      // 路由旧脚本会关闭浏览器 HTTP 缓存；复用相同引擎字节，避免此功能测试反复冷下载数十 MB。
      // 大厅页面、版本化 bridge、房间 API 与 WSS 仍走实际站点。
      const game=path.resolve(__dirname,'../../apps/kof-game/public/game');
      await p.route('**/game/**',async r=>{
        const url=new URL(r.request().url());
        if(url.pathname==='/game/webrtc.js')return r.continue();
        const file=path.resolve(game,decodeURIComponent(url.pathname.slice('/game/'.length)));
        if(!file.startsWith(game+path.sep)||!fs.existsSync(file))return r.continue();
        const contentType=file.endsWith('.js')?'text/javascript':file.endsWith('.json')?'application/json':
          file.endsWith('.gz')?'application/gzip':file.endsWith('.wasm')?'application/wasm':'application/octet-stream';
        await r.fulfill({path:file,contentType});
      });
    }
    if(process.env.KOF_QA_LEGACY_BRIDGE) {
      // 模拟普通 URL 留在旧缓存里；新页面必须通过带版本 URL 取得包含 openRoom 的脚本。
      await p.route(/\/game\/webrtc\.js$/,r=>r.fulfill({path:process.env.KOF_QA_LEGACY_BRIDGE,contentType:'text/javascript'}));
    }
  }
  const lobby=async p=>{
    await p.goto(origin+'/play?net=1');
    await p.getByRole('heading',{name:'拳皇房间大厅'}).waitFor({timeout:120000});
  };
  const list=async()=> (await (await viewer.request.get(origin+'/api/kof-rooms')).json()).rooms;
  const waitRemoved=async id=>{
    for(let i=0;i<100;i++){
      if(!(await list()).some(r=>r.id===id))return;
      await viewer.waitForTimeout(100);
    }
    throw new Error('room remained in lobby');
  };
  const create=async(name,password='')=>{
    await lobby(host);
    await host.getByLabel('房间名称',{exact:true}).fill(name);
    await host.getByLabel('房间密码（选填）',{exact:true}).fill(password);
    await host.getByRole('button',{name:'创建房间',exact:true}).click();
    await host.getByText('等待对手加入…',{exact:true}).waitFor({timeout:120000});
    return (await list()).find(r=>r.name===name).id;
  };
  try {
    await lobby(viewer);
    const name='<b>大厅验证 '+Date.now()+'</b>';
    const id=await create(name);
    const requests=hostListRequests;
    await host.waitForTimeout(5500);
    assert.equal(hostListRequests,requests,'离开大厅后不得继续轮询列表');
    await lobby(guest);
    const row=guest.getByRole('article',{name,exact:true});
    await row.waitFor();
    assert.equal(await row.locator('h3').innerText(),name);
    assert.equal(await row.locator('h3 b').count(),0,'名称必须作为文本显示');
    await row.getByRole('button',{name:'加入'+name,exact:true}).click();
    await host.getByRole('button',{name:'继续',exact:true}).waitFor({timeout:60000});
    await lobby(viewer);
    const full=viewer.getByRole('button',{name:name+'已满员',exact:true});
    await full.waitFor();
    assert(await full.isDisabled());
    await viewer.screenshot({path:path.join(out,'rooms-desktop.png')});
    await viewer.setViewportSize({width:390,height:844});
    assert(await viewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await viewer.screenshot({path:path.join(out,'rooms-mobile.png')});
    await guest.goto('about:blank');
    await waitRemoved(id);

    const protectedName='加密验证 '+Date.now();
    const roomPass = require('node:crypto').randomBytes(7).toString('hex');
    const protectedId=await create(protectedName,roomPass);
    assert(!JSON.stringify(await list()).includes(roomPass));
    await lobby(guest);
    await guest.getByRole('button',{name:'加入'+protectedName,exact:true}).click();
    const dialog=guest.getByRole('dialog',{name:'加入加密房间'});
    await dialog.getByLabel('房间密码',{exact:true}).fill('wrong');
    await dialog.getByRole('button',{name:'确认加入',exact:true}).click();
    await guest.getByText('房间密码不正确',{exact:true}).waitFor();
    assert.equal((await list()).find(r=>r.id===protectedId).players,1);
    await lobby(guest);
    await guest.getByRole('button',{name:'加入'+protectedName,exact:true}).click();
    await guest.getByRole('dialog').getByLabel('房间密码',{exact:true}).fill(roomPass);
    await guest.getByRole('dialog').getByRole('button',{name:'确认加入',exact:true}).click();
    await host.getByRole('button',{name:'继续',exact:true}).waitFor();
    await host.goto('about:blank');
    await waitRemoved(protectedId);

    const cancelledId=await create('取消等待验证 '+Date.now());
    await host.getByRole('button',{name:'返回房间大厅',exact:true}).click();
    await host.getByRole('heading',{name:'拳皇房间大厅'}).waitFor();
    await waitRemoved(cancelledId);

    const legacyId=await create('旧链接兼容验证 '+Date.now(),'legacy-pass');
    await guest.goto(origin+'/play?net=1&join='+legacyId+'&p=legacy-pass');
    await host.getByRole('button',{name:'继续',exact:true}).waitFor();
    await host.goto('about:blank');
    await waitRemoved(legacyId);

    let broken=true;
    await viewer.route('**/api/kof-rooms',r=>broken?r.fulfill({status:503,json:{error:'unavailable'}}):r.continue());
    await lobby(viewer);
    const error=viewer.getByText('房间列表暂时不可用，请刷新重试。',{exact:true});
    await error.waitFor();
    broken=false;
    await viewer.getByRole('button',{name:'刷新房间',exact:true}).click();
    await error.waitFor({state:'hidden'});
    assert.equal(logs.length,0,'unexpected page errors: '+logs.join('\n'));
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({origin,passed:true,
      cases:['list join without code','escaped room name','full room disabled','password reject/retry',
        'host/guest close removes room','cancel waiting','legacy invite compatibility','no polling outside lobby','390px layout','list error retry']},null,2),'utf8');
    console.log('PASS room lobby, password/retry, full/closed rooms, no polling outside lobby and 390px layout');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
