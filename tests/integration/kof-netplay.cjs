// 默认只验证本机；只有用户明确授权线上验证后才设置 KOF_QA_ORIGIN 为公网地址。
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs');
const {PNG} = require('../../apps/kof-game/node_modules/pngjs');
const origin = process.env.KOF_QA_ORIGIN || 'http://127.0.0.1:8083';
const fighterNames = (process.env.KOF_QA_FIGHTERS || '草薙京,八神庵').split(',');
const perfMs = Number(process.env.KOF_QA_PERF_MS || 0);
const perfQuery = perfMs > 0 ? '&fps=1' : '';
const out = process.env.KOF_QA_OUT || require('node:path').join(require('node:os').tmpdir(), 'modaoxuan-kof-qa');
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const options={channel:process.env.KOF_QA_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),executablePath:process.env.KOF_QA_EXECUTABLE_PATH,headless:true,viewport:{width:1280,height:720},args:['--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding']};
  // 此用例模拟双方前台设备，不覆盖同窗后台标签：Playwright 默认焦点仿真及下方参数会掩盖隐藏页暂停。
  // 后台诊断需独立启动 QA Chrome，再 connectOverCDP(noDefaults:true)，不添加禁用后台节流参数。
  // 两个独立浏览器配置模拟双方设备，并保留真实资源缓存，避免重试测试反复冷下载。
  const a=await chromium.launchPersistentContext(out+'/profile-host',options);
  const b=await chromium.launchPersistentContext(out+'/profile-guest',options);
  const browser={close:()=>Promise.all([a.close(),b.close()])};
  const host=await a.newPage(), guest=await b.newPage();
  const logs=[];
  for(const [name,p] of [['host',host],['guest',guest]]) {
    if (process.env.KOF_QA_RENDER_SIZE) {
      const size=/^(\d+)x(\d+)$/.exec(process.env.KOF_QA_RENDER_SIZE);
      if (!size) throw new Error('invalid KOF_QA_RENDER_SIZE');
      const config=fs.readFileSync(require('node:path').join(__dirname,'../../apps/kof-game/public/game/engine-fs/file/save/config.ini'),'utf8')
        .replace(/^GameWidth\s*=.*$/m,'GameWidth = '+size[1]).replace(/^GameHeight\s*=.*$/m,'GameHeight = '+size[2]);
      await p.addInitScript(raw=>{
        localStorage.setItem('engine-vfs12:save/config.ini',btoa(raw));
        localStorage.setItem('engine-display-mode-v2','16:9');
      },config);
    }
    if (process.env.KOF_QA_ENGINE_FILE) {
      // 仅用于同机 A/B：经页面正常启动替换候选引擎，不改运行服务器文件或玩家数据。
      const candidate=fs.readFileSync(process.env.KOF_QA_ENGINE_FILE);
      await p.route(/\/game\/engine\.wasm(\.gz)?(\?|$)/,r=>r.fulfill({
        body:r.request().url().includes('.wasm.gz')?require('node:zlib').gzipSync(candidate):candidate,
        contentType:r.request().url().includes('.wasm.gz')?'application/gzip':'application/wasm',
      }));
    }
    if (perfMs > 0) await p.addInitScript(() => {
      // 独立 rAF 链测浏览器实际显示机会，配合 WebGL 最终提交帧数，防止“后台一直绘制但画面不刷新”漏检。
      globalThis.__qaRaf = [];
      const tick = now => { __qaRaf.push(now); if (__qaRaf.length > 6000) __qaRaf.shift(); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    p.on('dialog',d=>d.accept());
    p.on('console',m=>{logs.push(name+' '+m.text()); if(/synchronized|handshake complete|roster manifest/.test(m.text()))console.log(name+' '+m.text());});
    p.on('pageerror',e=>logs.push(name+' ERROR '+e.message));
    p.on('requestfailed',r=>logs.push(name+' REQUEST_FAILED '+r.url()+' '+r.failure()?.errorText));
    p.on('response',r=>{if(r.status()>=400)logs.push(name+' HTTP '+r.status()+' '+r.url());});
  }
  try {
    await host.goto(origin+'/play?net=1'+perfQuery);
    const roomName='联机验证 '+Date.now();
    await host.getByLabel('房间名称',{exact:true}).fill(roomName);
    await host.getByRole('button',{name:'创建房间',exact:true}).click();
    await host.getByText('等待对手加入…',{exact:true}).waitFor();
    await guest.goto(origin+'/play?net=1'+perfQuery);
    await guest.getByRole('button',{name:'加入'+roomName,exact:true}).click();
    await host.getByRole('button',{name:/^(CONTINUE ▶|继续)$/}).click({timeout:300000});
    for(const [p,name] of [[host,fighterNames[0]],[guest,fighterNames[1]]]) {
      await p.getByRole('gridcell',{name:new RegExp(name)}).click();
      // 缓存命中时点角色卡就会锁定并立即换页；在同一任务内检查按钮，避免随后误点已禁用的等待按钮。
      await p.evaluate(() => {
        const button = document.querySelector('button.cs__btn-fight');
        if (button && !button.disabled && !/^(LOCKED|已锁定)/.test(button.textContent.trim())) button.click();
      });
      // 客端锁定后会立即进入等待场景，锁定按钮可能已卸载；两个状态都表示确认成功。
      await p.getByRole('button',{name:/^(LOCKED ✓|已锁定 ✓)$/}).or(p.locator('main.ss')).first().waitFor({state:'visible',timeout:600000});
    }
    await host.getByRole('button',{name:/^(DOWNLOAD & FIGHT|FIGHT|加载并开战|开始对战)$/}).click({timeout:300000});
    await Promise.all([host.locator('#ikemen-canvas').waitFor({state:'visible',timeout:300000}),guest.locator('#ikemen-canvas').waitFor({state:'visible',timeout:300000})]);
    // 等待人物编译与开局动画后再检查，不把“创建了画布”当成进入对战。
    for(let i=0;i<1800 && logs.filter(l=>/Network synchronized/.test(l)).length<2;i++) await host.waitForTimeout(100);
    await host.waitForTimeout(Number(process.env.KOF_QA_SETTLE_MS || 30000));
    // 角色包兼容验证时，编译失败必须直接保留错误日志，不能继续等待永远不会启动的回合。
    const fatalEngineLog = logs.find(line => /ENGINE CRASHED|FAILED TO START|Engine error:/.test(line));
    if (fatalEngineLog) throw new Error(fatalEngineLog);
    // 开场字幕消失不能只靠固定等待；计时器至少变化两次，才开始检验角色操作。
    let previous = PNG.sync.read(await host.screenshot()), clockTicks = 0;
    for(let attempt=0;attempt<45 && clockTicks<2;attempt++) {
      await host.waitForTimeout(700);
      const current=PNG.sync.read(await host.screenshot()); let difference=0, samples=0;
      for(let y=42;y<82;y++) for(let x=598;x<682;x++) {
        const i=(y*current.width+x)*4;
        for(let c=0;c<3;c++){difference+=Math.abs(previous.data[i+c]-current.data[i+c]);samples++;}
      }
      if(difference/samples>1)clockTicks++;
      previous=current;
    }
    if(clockTicks<2)throw new Error('round clock did not start');
    let performanceCheck = null;
    if (perfMs > 0) {
      const start = await Promise.all([host,guest].map(p=>p.evaluate(()=>({t:performance.now(),frames:__fightPerf().frames}))));
      await host.waitForTimeout(perfMs);
      performanceCheck = await Promise.all([host,guest].map((p,i)=>p.evaluate(begin=>{
        const now=performance.now(), snap=__fightPerf(), ts=__qaRaf.filter(t=>t>=begin.t);
        const gaps=ts.slice(1).map((t,j)=>t-ts[j]);
        return {seconds:(now-begin.t)/1000,presentFps:(snap.frames-begin.frames)*1000/(now-begin.t),
          browserFps:ts.length*1000/(now-begin.t),worstBrowserGap:Math.max(0,...gaps),
          rtt:ikemenNet.rtt(),snapshot:snap,canvas:[document.querySelector('#ikemen-canvas').width,document.querySelector('#ikemen-canvas').height]};
      },start[i])));
      fs.writeFileSync(out+'/mdx-kof-performance.json',JSON.stringify(performanceCheck,null,2),'utf8');
      console.log('PERFORMANCE '+JSON.stringify(performanceCheck));
      if(performanceCheck.some(s=>s.presentFps<Number(process.env.KOF_QA_MIN_FPS||25)||s.worstBrowserGap>Number(process.env.KOF_QA_MAX_RAF_GAP||250)))
        throw new Error('sustained frame pacing regression: '+JSON.stringify(performanceCheck));
    }
    const snap=async p=>p.evaluate(()=>{
      const characterDownloads=performance.getEntriesByType('resource').filter(item=>item.name.includes('/api/cdn/chars/')).reduce((sum,item)=>({
        requests:sum.requests+1,bodyBytes:sum.bodyBytes+item.encodedBodySize,transferBytes:sum.transferBytes+item.transferSize
      }),{requests:0,bodyBytes:0,transferBytes:0});
      return {text:document.body.innerText,rosterVersion:globalThis.engineRosterVersion,net:ikemenNet.connected(),flow:ikemenNet.flow(),characterDownloads};
    });
    const first={host:await snap(host),guest:await snap(guest)};
    const beforePictures = [PNG.sync.read(await host.screenshot()), PNG.sync.read(await guest.screenshot())];
    // 真人对战在未输入前应保持满血；仅检查动作变化会把强制 AI 的自动战斗误判成可操作。
    const idleHealth = beforePictures.map(picture => [[170,555],[720,1100]].map(([start,end]) => {
      let green=0;
      for(let x=start;x<end;x++) {
        const i=(40*picture.width+x)*4;
        if(picture.data[i+1]>picture.data[i]+25 && picture.data[i+1]>picture.data[i+2]+15)green++;
      }
      return green/(end-start);
    }));
    if(idleHealth.some(sides=>sides.some(fraction=>fraction<0.9)))throw new Error('fighters attacked without user input: '+JSON.stringify(idleHealth));
    // 两个独立浏览器窗口会交替获取焦点；先激活画布，保证按键真正送入引擎窗口。
    await host.bringToFront(); await host.locator('#ikemen-canvas').click({position:{x:100,y:100}});
    await host.keyboard.down('ArrowRight'); await host.waitForTimeout(4000); await host.keyboard.up('ArrowRight');
    await guest.bringToFront(); await guest.locator('#ikemen-canvas').click({position:{x:100,y:100}});
    await guest.keyboard.down('z'); await guest.waitForTimeout(180); await guest.keyboard.up('z');
    await host.waitForTimeout(1500);
    await host.screenshot({path:out+'/mdx-kof-online-host.png'});
    await guest.screenshot({path:out+'/mdx-kof-online-guest.png'});
    // 输入帧持续增长仍可能是角色脚本锁住控制；必须确认按键后实际场景发生明显空间变化。
    // 排除顶部计时器与血条，低于阈值的待机/背景小动画不能算移动成功。
    const visualChanges = ['host','guest'].map((side, index) => {
      const after = PNG.sync.read(fs.readFileSync(out+'/mdx-kof-online-'+side+'.png'));
      const before = beforePictures[index]; let sum=0, count=0;
      for(let y=280;y<Math.min(680,after.height);y+=2) for(let x=200;x<Math.min(1100,after.width);x+=2) {
        const offset=(y*after.width+x)*4;
        for(let c=0;c<3;c++){sum+=Math.abs(before.data[offset+c]-after.data[offset+c]);count++;}
      }
      return sum/count;
    });
    if(visualChanges.some(change=>change<3))throw new Error('input stream is live but fighters did not visibly move: '+JSON.stringify(visualChanges));
    const second={host:await snap(host),guest:await snap(guest)};
    if(second.host.flow.sent <= first.host.flow.sent || second.guest.flow.sent <= first.guest.flow.sent) throw new Error('no ongoing input stream: '+JSON.stringify({first,second}));
    if(/FAILED TO START|ENGINE CRASHED|LOST CONNECTION/.test(first.host.text+first.guest.text+second.host.text+second.guest.text)) throw new Error('fight failed');
    const handshake=logs.filter(l=>/handshake complete/.test(l));
    if(handshake.length<2)throw new Error('both engine handshakes not confirmed');
    fs.writeFileSync(out+'/mdx-kof-e2e-result.json',JSON.stringify({origin,fighterNames,first,second,handshake,visualChanges,idleHealth,performanceCheck},null,2),'utf8');
    console.log('PASS two independent contexts connected and entered a running KOF match');
    console.log(JSON.stringify({first,second,handshake}));
  } catch(e) {
    fs.writeFileSync(out+'/mdx-kof-error.txt', 'HOST '+await host.locator('body').innerText()+'\nGUEST '+await guest.locator('body').innerText(), 'utf8');
    await host.screenshot({path:out+'/mdx-kof-error-host.png'});
    await guest.screenshot({path:out+'/mdx-kof-error-guest.png'});
    throw e;
  } finally {
    fs.writeFileSync(out+'/mdx-kof-e2e.log',logs.join('\n'),'utf8');
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
