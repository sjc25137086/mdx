// 本机优先，使用一个同屏页面和真实键盘事件；不建联机房间，不写玩家战绩。
'use strict';
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {PNG} = require('../../apps/kof-game/node_modules/pngjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const origin = process.env.KOF_QA_ORIGIN || 'http://127.0.0.1:8083';
const out = process.env.KOF_QA_OUT || path.join(require('node:os').tmpdir(),'kof-local-keys-qa');
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const context = await chromium.launchPersistentContext(process.env.KOF_QA_PROFILE_DIR || path.join(out,'profile'),{
    executablePath:process.env.KOF_QA_EXECUTABLE_PATH,channel:process.env.KOF_QA_EXECUTABLE_PATH?undefined:'msedge',
    headless:true,viewport:{width:1280,height:800},args:['--autoplay-policy=no-user-gesture-required'],
  });
  const page=await context.newPage(), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const capture=async name=>{const bytes=await page.screenshot();fs.writeFileSync(path.join(out,name+'.png'),bytes);return PNG.sync.read(bytes);};
  const hold=async(code,ms)=>{await page.keyboard.down(code);await page.waitForTimeout(ms);await page.keyboard.up(code);};
  const greens=image=>[[170,555],[720,1100]].map(([a,b])=>{
    let green=0;for(let x=a;x<b;x++){const i=(80*image.width+x)*4;
      if(image.data[i+1]>image.data[i]+25&&image.data[i+1]>image.data[i+2]+15)green++;}
    return green/(b-a);
  });
  try {
    await page.goto(origin+'/play?p1=kyo_classic&p2=iori_classic&stage=svc_chapel&p2ai=0&time=999&local2p=1&fps=1');
    await page.locator('#ikemen-canvas').waitFor({timeout:90000});
    await page.locator('#ikemen-canvas').click({position:{x:100,y:100}});
    // 淡入也会改变计时器区域像素，先等实际画面推进，不能把淡入误认作计时器已开始。
    await page.waitForFunction(()=>globalThis.__fightPerf?.().frames>800,null,{timeout:90000});
    // 创建画布还可能在编译或开场；计时器实际变化两次才检查控制，避免把待机动画当输入成功。
    let previous=await capture('opening'),ticks=0;
    for(let attempt=0;attempt<70&&ticks<2;attempt++){
      await page.waitForTimeout(700);const current=PNG.sync.read(await page.screenshot());let sum=0;
      for(let y=82;y<122;y++)for(let x=598;x<682;x++)for(let c=0;c<3;c++){
        const i=(y*current.width+x)*4+c;sum+=Math.abs(current.data[i]-previous.data[i]);
      }
      if(sum/(40*84*3)>1)ticks++;previous=current;
    }
    assert.equal(ticks,2,'round clock must start');
    const idle=greens(await capture('idle'));assert(idle.every(v=>v>0.9),'no AI attacks before input');
    await page.evaluate(()=>{globalThis.__qaLocalKeys=[];for(const type of ['keydown','keyup'])document.addEventListener(type,e=>{
      globalThis.__qaLocalKeys.push([e.type,e.code,e.isTrusted]);
    },true);});
    await hold('d',1200);await capture('p1-move');
    await hold('r',120);await page.waitForTimeout(450);
    const p1Hit=greens(await capture('p1-hit'));
    assert(p1Hit[0]>0.9&&p1Hit[1]<0.9,'P1 R must hit P2, without P1 taking damage');
    await hold('ArrowLeft',800);
    let p2Hit;
    // 社区人物可能先触发一次弹反，受击后也会后退；重新靠近并出拳，不能把一次弹反当成按键失效。
    for(let attempt=0;attempt<5;attempt++){
      if(attempt)await hold('ArrowLeft',250);
      await hold('u',120);await page.waitForTimeout(500);
      p2Hit=greens(await capture('p2-hit'));
      if(p2Hit[0]<0.9)break;
    }
    assert(p2Hit[0]<0.9,'P2 U must hit P1');
    await hold('Numpad4',80);
    // 同时输入必须保留两个人的方向，数字区与字母区输出同一个 P2 拳键。
    await page.keyboard.down('a');await page.keyboard.down('ArrowRight');await page.waitForTimeout(300);
    await page.keyboard.up('a');await page.keyboard.up('ArrowRight');
    const keys=await page.evaluate(()=>__qaLocalKeys);
    assert(keys.every(e=>e[2]===false),'raw physical input must not also reach the native engine');
    for(const code of ['ArrowRight','KeyA','KeyJ','KeyR','ArrowLeft','KeyL'])assert(keys.some(e=>e[0]==='keydown'&&e[1]===code),code);
    assert(keys.filter(e=>e[0]==='keydown'&&e[1]==='KeyR').length>=2,'P2 U and numpad 4 must both work');
    await page.getByText('同屏双人键位',{exact:true}).click();await capture('help');
    assert.equal(errors.length,0);
    const result={origin,idle,p1Hit,p2Hit,keys,errors};
    fs.writeFileSync(path.join(out,'verification.json'),JSON.stringify(result,null,2)+'\n','utf8');
    console.log('PASS same-screen movement, both actual hits, numpad, concurrent inputs and help; '+out);
  }finally{await context.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
