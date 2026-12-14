// 默认仅在本机验证资源缓存换版；通过真实 UI 下载，不直接读写缓存数据库。
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
(async()=>{
 const b=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined,headless:true});
 try{
  const p=await b.newPage();let version=null,rootRequests=0;
  await p.route('**/api/assets-manifest',async route=>{const response=await route.fetch();const manifest=await response.json();if(version===null)version=manifest.version;manifest.version=version;await route.fulfill({response,json:manifest});});
  p.on('request',r=>{if(r.url().includes('/kyo_classic/cns/kyo.cns?'))rootRequests++;});
  await p.goto('http://127.0.0.1:8083/local?mode=vs-ai&diff=normal&group=chars');
  let card=p.getByRole('gridcell',{name:/草薙京/});await card.click();await card.getByText('✓ CACHED',{exact:true}).waitFor({timeout:30000});
  if(rootRequests!==1)throw new Error('initial download missing');
  version+=10000;await p.reload();card=p.getByRole('gridcell',{name:/草薙京/});await card.waitFor();
  if(await card.getByText('✓ CACHED',{exact:true}).isVisible())throw new Error('stale cache shown ready');
  await card.click();await card.getByText('✓ CACHED',{exact:true}).waitFor({timeout:30000});
  if(rootRequests!==2)throw new Error('changed manifest did not redownload CNS');
  console.log('PASS changed manifest invalidates same-name cached character and re-downloads control script');
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
