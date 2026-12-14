// 默认仅本机内存房间；公网需显式指定用户已授权的 KOF_QA_ORIGIN。
'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const origin=process.env.KOF_QA_ORIGIN || 'http://127.0.0.1:8083';
const out=process.env.KOF_QA_OUT || path.join(require('node:os').tmpdir(),'kof-session-qa');
const profiles=process.env.KOF_QA_PROFILE_DIR || out;
const safePublic=process.env.KOF_QA_SAFE_PUBLIC==='1';
const roomPassword=safePublic?require('node:crypto').randomBytes(12).toString('hex'):'';
fs.mkdirSync(out,{recursive:true});
const config=fs.readFileSync(path.join(__dirname,'../../apps/kof-game/public/game/engine-fs/file/save/config.ini'),'utf8');
const fastConfig=config.replace(/^Time\s*=.*$/m,'Time = 1').replace(/^Match.Wins\s*=.*$/m,'Match.Wins = 1')
  .replace(/^Match.MaxDrawGames\s*=.*$/m,'Match.MaxDrawGames = 0');
(async()=>{
  const contexts=await Promise.all(['host','guest'].map((side,i)=>chromium.launchPersistentContext(path.join(profiles,'profile-'+side),{
    executablePath:process.env.KOF_QA_EXECUTABLE_PATH,channel:process.env.KOF_QA_EXECUTABLE_PATH?undefined:'msedge',
    headless:true,viewport:i?{width:1280,height:720}:{width:390,height:844},isMobile:!i,hasTouch:!i,
    args:['--autoplay-policy=no-user-gesture-required'],
  })));
  const host=await contexts[0].newPage(),guest=await contexts[1].newPage();
  const events=[],errors=[],rounds=[];
  for(const [side,page] of [['host',host],['guest',guest]]) {
    await page.context().addInitScript(raw=>{
      // 只缩短专用 QA 配置，应用正常读取配置；不修改源码、人物或任何玩家数据库。
      localStorage.setItem('engine-vfs12:save/config.ini',btoa(raw));
      localStorage.setItem('fg-fps-stats','1');
    },fastConfig);
    page.on('dialog',dialog=>dialog.accept());
    page.on('console',message=>{
      if(/\[runtime\]|Network synchronized|\[boot\]|ignored control|BUILD MISMATCH/.test(message.text())) {
        const event={side,time:new Date().toISOString(),text:message.text()};events.push(event);
        fs.appendFileSync(path.join(out,'events.jsonl'),JSON.stringify(event)+'\n','utf8');
      }
    });
    page.on('pageerror',error=>errors.push({side,text:error.message,stack:error.stack}));
  }
  const body=page=>page.locator('body').innerText();
  const join=async name=>{
    await guest.getByRole('button',{name:'加入'+name,exact:true}).click();
    if(roomPassword) {
      const dialog=guest.getByRole('dialog');
      await dialog.getByLabel('房间密码',{exact:true}).fill(roomPassword);
      await dialog.getByRole('button',{name:'确认加入',exact:true}).click();
    }
  };
  const pick=async(a,b,beforeStage)=>{
    for(const [page,name] of [[host,a],[guest,b]]) {
      await page.getByRole('gridcell',{name:new RegExp(name)}).click({timeout:20000});
      await page.evaluate(()=>{
        const button=document.querySelector('button.cs__btn-fight');
        if(button&&!button.disabled&&!/^(LOCKED|已锁定)/.test(button.textContent.trim()))button.click();
      });
    }
    if(beforeStage)await beforeStage();
    await host.getByRole('button',{name:/^(DOWNLOAD & FIGHT|FIGHT|加载并开战|开始对战)$/}).click({timeout:30000});
  };
  const waitFight=async(number)=>{
    await Promise.all([host,guest].map(page=>page.locator('#ikemen-canvas').waitFor({timeout:90000})));
    // 新人物首次解析会长时间占用主线程，不能把冷编译期间无法响应 DOM 查询判为按钮缺失。
    await host.getByRole('button',{name:'退出对战',exact:true}).waitFor({timeout:90000});
    await Promise.all([host,guest].map(async page=>{
      const sent=await page.evaluate(()=>ikemenNet.flow().sent);
      await page.waitForFunction(before=>ikemenNet.flow().sent>before+512,sent,{timeout:90000});
    }));
    const before=await Promise.all([host,guest].map(page=>page.evaluate(()=>({t:performance.now(),flow:ikemenNet.flow(),
      frames:globalThis.__fightPerf?.().frames || 0}))));
    await host.waitForTimeout(1500);
    const after=await Promise.all([host,guest].map(page=>page.evaluate(()=>({t:performance.now(),flow:ikemenNet.flow(),
      frames:globalThis.__fightPerf?.().frames || 0}))));
    assert(after.every((value,i)=>value.flow.sent>before[i].flow.sent),'both engines must consume/send new inputs');
    assert.equal(await host.locator('#ikemen-canvas').count(),1,'no concurrent engine canvas');
    rounds.push({number,before,after});
    console.log('RUNNING round '+number);
  };
  const finish=async(number)=>{
    await Promise.all([host,guest].map(page=>page.getByText('FIGHT COMPLETE',{exact:true}).waitFor({timeout:120000})));
    await host.waitForTimeout(700);
    assert.equal(errors.length,0,'postfight must not leave exited-runtime callbacks');
    assert.equal(await host.locator('#ikemen-canvas').count(),0);
    assert.equal(await guest.locator('#ikemen-canvas').count(),0);
    assert(events.filter(event=>event.text.includes('[runtime] resources released')).length>=number*2);
    console.log('FINISHED round '+number+' without residual callbacks');
  };
  try {
    await host.goto(origin+'/play?net=1');
    const name='连续会话验证 '+Date.now();
    await host.getByLabel('房间名称',{exact:true}).fill(name);
    if(roomPassword)await host.getByLabel('房间密码（选填）',{exact:true}).fill(roomPassword);
    await host.getByRole('button',{name:'创建房间',exact:true}).click();
    await guest.goto(origin+'/play?net=1');
    await join(name);
    await host.getByRole('button',{name:/^(CONTINUE ▶|继续)$/}).waitFor({timeout:30000});
    if(!safePublic)await guest.evaluate(()=>{
      ikemenNet.control({t:'go',seq:1,p1:'kyo_classic',p2:'iori_classic',stage:'svc_chapel',dm:'16:9'});
      ikemenNet.control({t:'back',seq:0});
      ikemenNet.control({t:'group',seq:0,src:'chars'});
    });
    await host.waitForTimeout(150);
    assert.equal(await host.locator('#ikemen-canvas').count(),0,'guest cannot start the host engine');
    assert(await host.getByRole('button',{name:/^(CONTINUE ▶|继续)$/}).isVisible());
    await host.getByRole('button',{name:/^(CONTINUE ▶|继续)$/}).click();
    await pick('草薙京','八神庵');await waitFight(1);
    if(!safePublic) {
      await guest.evaluate(()=>ikemenNet.control({t:'back',seq:1}));
      await host.evaluate(()=>ikemenNet.control({t:'go',seq:1,p1:'kyo_classic',p2:'iori_classic',stage:'svc_chapel',dm:'16:9'}));
    }
    await host.waitForTimeout(150);
    assert.equal(await host.getByRole('gridcell').count(),0,'in-flight back is refused');
    await finish(1);
    await guest.getByRole('button',{name:'REQUEST REMATCH',exact:true}).click();
    await host.getByRole('button',{name:'REMATCH',exact:true}).click();
    await waitFight(2);await finish(2);
    await host.getByRole('button',{name:'CHANGE FIGHTERS',exact:true}).click();
    await pick('特瑞','洛克');await waitFight(3);
    await host.getByRole('button',{name:'退出对战',exact:true}).click();
    assert((await body(host)).includes('SESSION IS LIVE'),'mobile exit asks before closing the room');
    fs.writeFileSync(path.join(out,'exit-confirmation.txt'),await body(host),'utf8');
    // 确认按钮按页面语义定位，不触碰引擎内部状态，验证真正的站点退出路径。
    await host.getByRole('button',{name:/^LEAVE( SESSION| THE SESSION)?$/}).click();
    await host.getByRole('heading',{name:'拳皇房间大厅'}).waitFor({timeout:15000});
    await guest.waitForFunction(()=>!globalThis.ikemenNet?.connected(),null,{timeout:10000});
    await guest.waitForTimeout(700);
    assert.equal(errors.length,0,'peer leave must clean runtime callbacks');
    assert.equal(await guest.locator('.error-state').count(),1,'normal peer leave produces one connection error');
    const guestAfterLeave=await body(guest);
    // 故意不投递客端准备确认，验证等对手时可从页面取消，不必等三分钟超时。
    const waitingName='准备取消验证 '+Date.now();
    await host.getByLabel('房间名称',{exact:true}).fill(waitingName);
    if(roomPassword)await host.getByLabel('房间密码（选填）',{exact:true}).fill(roomPassword);
    await host.getByRole('button',{name:'创建房间',exact:true}).click();
    await guest.goto(origin+'/play?net=1');
    await join(waitingName);
    await host.getByRole('button',{name:/^(CONTINUE ▶|继续)$/}).click();
    await pick('草薙京','八神庵',()=>guest.evaluate(()=>{
      const control=ikemenNet.control.bind(ikemenNet);
      ikemenNet.control=message=>message.t==='boot-ready'?true:control(message);
    }));
    await host.getByRole('button',{name:'取消并返回大厅',exact:true}).click({timeout:20000});
    await host.getByRole('button',{name:/^LEAVE( SESSION| THE SESSION)?$/}).click();
    await host.getByRole('heading',{name:'拳皇房间大厅'}).waitFor({timeout:15000});
    await guest.waitForFunction(()=>!globalThis.ikemenNet?.connected(),null,{timeout:10000});
    assert.equal(errors.length,0);
    const result={origin,safePublic,rounds,errors,ignored:events.filter(event=>event.text.includes('ignored control')),
      resources:events.filter(event=>event.text.includes('[runtime] resources released')),guestAfterLeave,preparationCancelled:true};
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2),'utf8');
    console.log('PASS continuous rematch, change fighters, control authority, runtime disposal and mobile exit');
  } catch(error) {
    for(const [side,page] of [['host',host],['guest',guest]]) {
      const toggle=page.locator('.error-state__details-toggle');
      if(await toggle.count())await toggle.first().click({timeout:1000}).catch(()=>{});
      fs.writeFileSync(path.join(out,side+'-error.txt'),await body(page),'utf8');
      await page.screenshot({path:path.join(out,side+'-error.png')}).catch(()=>{});
    }
    fs.writeFileSync(path.join(out,'errors.json'),JSON.stringify(errors,null,2),'utf8');
    throw error;
  } finally {
    // 恢复专用 QA 浏览器配置，避免缩短局时影响下次性能测试。
    for(const page of [host,guest]) {
      await page.goto(origin+'/lobby').catch(()=>{});
      await page.evaluate(raw=>localStorage.setItem('engine-vfs12:save/config.ini',btoa(raw)),config).catch(()=>{});
    }
    await Promise.all(contexts.map(context=>context.close()));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
