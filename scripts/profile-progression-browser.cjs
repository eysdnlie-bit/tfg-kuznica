const {chromium}=require('playwright');
const {createServer}=require('node:http');
const {createReadStream}=require('node:fs');
const {stat}=require('node:fs/promises');
const {extname,join}=require('node:path');
const assert=require('node:assert/strict');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.webmanifest':'application/manifest+json','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'};
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/favicon.ico'){res.writeHead(204).end();return}
 const name=join(process.cwd(),path.replace(/^\/tfg-kuznica\//,'')||'index.html');
 try{if(!(await stat(name)).isFile())throw Error();res.writeHead(200,{'Content-Type':types[extname(name)]||'application/octet-stream'});createReadStream(name).pipe(res)}
 catch{res.writeHead(404).end()}
});
const rates=(process.env.PROGRESSION_CPU||'4,6').split(',').map(Number);
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const root='http://127.0.0.1:'+server.address().port+'/tfg-kuznica/';
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
 try{
  for(const rate of rates){
   const context=await browser.newContext({viewport:{width:390,height:850},deviceScaleFactor:3,isMobile:true,hasTouch:true,serviceWorkers:'block'});
   const page=await context.newPage(),client=await context.newCDPSession(page),errors=[];
   page.on('pageerror',error=>errors.push(String(error)));
   await client.send('Emulation.setCPUThrottlingRate',{rate});
   await client.send('Performance.enable');
   await page.addInitScript(()=>{
    window.profileLong=[];
    new PerformanceObserver(list=>profileLong.push(...list.getEntries().map(entry=>[entry.startTime,entry.duration]))).observe({type:'longtask',buffered:true});
   });
   const metric=async()=>Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(row=>[row.name,row.value]));
   const measure=async (name, action)=>{
    const earlier=await metric(),start=await page.evaluate(()=>performance.now());
    const detail=await action();
    const timing=await page.evaluate(start=>({ms:performance.now()-start,long:profileLong.filter(([time])=>time>=start)}),start);
    const later=await metric();
    return {name,ms:Math.round(timing.ms),long:timing.long.length,longMax:Math.round(Math.max(0,...timing.long.map(([,duration])=>duration))),
     cpu:Math.round((later.TaskDuration-earlier.TaskDuration)*1000),script:Math.round((later.ScriptDuration-earlier.ScriptDuration)*1000),
     layout:later.LayoutCount-earlier.LayoutCount,...detail};
   };
   const rows=[],frame='.quest-map :is(.quest-svg,.quest-canvas)';
   await page.goto(root);
   await page.locator('#homeTools button').first().waitFor();
   rows.push(await measure('open',async()=>{
    await page.locator('#navProgression').evaluate(el=>el.click());
    await page.locator(frame).waitFor();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    return await page.locator('.quest-map').evaluate(el=>({mapDOM:el.querySelectorAll('*').length}));
   }));
   const chapter=async id=>{
    await page.selectOption('#questChapter',id);
    await page.waitForFunction(id=>{
      const host=document.querySelector('.quest-map');
      return (!host?.dataset.chapter||host.dataset.chapter===id)&&host?.querySelector(':is(.quest-svg,.quest-canvas)');
    },id);
   };
   await chapter('questsmetallurgy');
   await page.waitForTimeout(500);
   const gesture=mode=>page.evaluate(async({selector,mode})=>{
    const surface=document.querySelector(selector);
    const rect=surface.getBoundingClientRect(),frames=[];
    const original=surface.setPointerCapture;
    surface.setPointerCapture=()=>{};
    const send=(type,x,y)=>surface.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'touch',pointerId:41,clientX:x,clientY:y}));
    const start=performance.now();
    let last=start,i=0;
    send('pointerdown',rect.x+100,rect.y+100);
    while(performance.now()-start<2100){
     await new Promise(resolve=>requestAnimationFrame(resolve));
     const now=performance.now();
     frames.push(now-last);last=now;
     for(let burst=0;burst<4;burst++,i++){
      if(mode!=='zoom')send('pointermove',rect.x+100+Math.cos(i/25)*36,rect.y+100+Math.sin(i/25)*28);
      if(mode!=='pan')surface.dispatchEvent(new WheelEvent('wheel',{clientX:rect.x+110,clientY:rect.y+130,deltaY:i%4<2?-6:6,cancelable:true}));
     }
    }
    send('pointerup',rect.x+100,rect.y+100);surface.setPointerCapture=original;
    return {fps:+(frames.length*1000/(last-start)).toFixed(1),p95:+frames.sort((a,b)=>a-b)[Math.ceil(frames.length*.95)-1].toFixed(1),
     mapDOM:document.querySelector('.quest-map').querySelectorAll('*').length};
   },{selector:frame,mode});
   for(const mode of ['pan+zoom','pan','zoom']){
    rows.push(await measure(mode,()=>gesture(mode)));
    await page.waitForTimeout(300);
   }
   const search=async term=>{
    await page.evaluate(()=>window.previousSearchButton=document.querySelector('.quest-search-results button'));
    await page.locator('#questSearch').fill(term);
    await page.waitForFunction(()=>{
      const button=document.querySelector('.quest-search-results button');
      return button&&button!==window.previousSearchButton;
    });
    await page.evaluate(()=>window.previousSearchButton=null);
   };
   rows.push(await measure('search cold',()=>search('наковальня')));
   rows.push(await measure('search warm',()=>search('металлическая пила')));
   await search('76B145EFF9B5DB67');
   await page.locator('.quest-search-results button').first().click();
   await page.locator('.quest-detail h3').waitFor();
   rows.push(await measure('mark',async()=>{
    const click=await page.getByRole('button',{name:'Отметить выполненным'}).evaluate(async el=>{
     const start=performance.now();
     el.click();
     const handler=Math.round(performance.now()-start);
     await new Promise(resolve=>requestAnimationFrame(resolve));
     return {handler,raf:Math.round(performance.now()-start)};
    });
    await page.waitForFunction(()=>document.querySelector('.quest-detail .quest-state')?.textContent==='Выполнен');
    return click;
   }));
   await chapter('hv__high_voltage');
   rows.push(await measure('route HV',async()=>{
    await page.getByRole('button',{name:'Текущая глава — цель'}).evaluate(el=>el.click());
    await page.locator('.quest-route li').first().waitFor();
   }));
   await page.getByRole('button',{name:'Убрать цель',exact:true}).evaluate(el=>el.click());
   async function heap(){
    await client.send('HeapProfiler.collectGarbage');
    const {usedSize}=await client.send('Runtime.getHeapUsage');
    const {nodes}=await client.send('Memory.getDOMCounters');
    return {heapMiB:+(usedSize/1048576).toFixed(2),nodes};
   }
   for(const id of ['questsstoneage','questsmetallurgy','hv__high_voltage'])await chapter(id);
   const memoryBefore=await heap();
   for(let cycle=0;cycle<4;cycle++)for(const id of ['questsstoneage','questsmetallurgy','hv__high_voltage'])await chapter(id);
   const memoryAfter=await heap();
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({rate,browser:browser.version(),rows,memoryBefore,memoryAfter}));
   if(process.env.PROGRESSION_TRACE&&rate===6){
    await client.send('Tracing.start',{categories:'devtools.timeline,blink.user_timing,cc',transferMode:'ReturnAsStream'});
    await chapter('questsmetallurgy');
    await chapter('hv__high_voltage');
    await page.getByRole('button',{name:'Текущая глава — цель'}).evaluate(el=>el.click());
    await page.locator('.quest-route li').first().waitFor();
    const complete=new Promise(resolve=>client.once('Tracing.tracingComplete',resolve));
    await client.send('Tracing.end');
    const {stream}=await complete;
    const chunks=[];
    while(true){
     const result=await client.send('IO.read',{handle:stream});
     chunks.push(result.data);
     if(result.eof)break;
    }
    await client.send('IO.close',{handle:stream});
    require('node:fs').writeFileSync(process.env.PROGRESSION_TRACE,chunks.join(''));
   }
   await context.close();
  }
 }finally{await browser.close();server.closeAllConnections();server.close()}
})().catch(err=>{server.close();console.error(err);process.exitCode=1});
