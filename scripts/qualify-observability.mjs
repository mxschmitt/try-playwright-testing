import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const {chromium}=require('playwright-core');
const {values}=parseArgs({strict:true,options:{url:{type:'string'},out:{type:'string'}}});
if(!values.url||!values.out)throw Error('Supply --url HTTPS_PAGES_URL --out NEW_RECEIPT_DIRECTORY');
const target=new URL(values.url);
if(target.protocol!=='https:')throw Error('Use the actual HTTPS deployment');
const out=values.out;
fs.mkdirSync(out);
const result={kind:'github-pages-dark-observability-qualification',url:target.href,startedAt:new Date().toISOString(),success:false,runs:[],requests:[],pageErrors:[],browserClosed:false};
const save=()=>fs.writeFileSync(out+'/result.json',JSON.stringify(result,null,2)+'\n');
const must=(v,m)=>{if(!v)throw Error(m)};
let browser, timeout;
try {
 await Promise.race([(async()=>{
 browser=await chromium.launch({executablePath:process.env.CHROME_EXECUTABLE||undefined,headless:true,chromiumSandbox:true,args:['--disable-dev-shm-usage'],timeout:30000});
 result.outerBrowser=browser.version();
 const cdp=await browser.newBrowserCDPSession();
 result.outerProcess=(await cdp.send('SystemInfo.getProcessInfo')).processInfo.find(p=>p.type==='browser');
 await cdp.detach();
 const context=await browser.newContext({viewport:{width:1500,height:1100},colorScheme:'dark',serviceWorkers:'allow',acceptDownloads:true});
 const page=await context.newPage();
 page.on('request',r=>{if(result.requests.length<4096){const u=new URL(r.url());result.requests.push({url:u.origin+u.pathname,method:r.method(),range:r.headers().range});}else result.requestOverflow=true});
 result.mainNavigations=[];
 page.on('framenavigated',frame=>{if(frame===page.mainFrame())result.mainNavigations.push({url:frame.url(),at:new Date().toISOString()})});
 result.imageResponses=[];
 const responseObservers=[];
 page.on('response',r=>{if(new URL(r.url()).pathname.endsWith('.erofs'))responseObservers.push((async()=>{const h=await r.allHeaders();result.imageResponses.push({status:r.status(),range:h['content-range'],length:h['content-length'],fromServiceWorker:r.fromServiceWorker()})})())});
 page.on('pageerror',e=>result.pageErrors.push(String(e)));
 await page.addInitScript(()=>{
   window.__qualification={events:[],overflow:false};
   window.__imageObservations=[];
   navigator.serviceWorker?.addEventListener('message',event=>{if(event.data?.type==='try-playwright:image-progress'&&window.__imageObservations.length<4096)window.__imageObservations.push(event.data)});
   for(const name of ['try-playwright:diagnostic','try-playwright:warm-kernel'])window.addEventListener(name,e=>{
     if(window.__qualification.events.length>=2048){window.__qualification.overflow=true;return;}
     window.__qualification.events.push({type:name,atPageMs:performance.now(),detail:e.detail});
   });
 });
 result.navigationStartedAt=new Date().toISOString();
 await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(()=>crossOriginIsolated,null,{timeout:90000});
 result.isolation={crossOriginIsolated:await page.evaluate(()=>crossOriginIsolated),serviceWorkerControlled:await page.evaluate(()=>Boolean(navigator.serviceWorker.controller)),readyAt:new Date().toISOString()};
 await page.waitForFunction(()=>window.monacoEditorModel&&window.__qualification.events.some(e=>e.detail.phase==='session-ready'),null,{timeout:190000});
 result.initialEvents=await page.evaluate(()=>window.__qualification.events);
 result.theme=await page.evaluate(()=>({theme:document.documentElement.dataset.theme,body:getComputedStyle(document.body).backgroundColor}));
 must(result.theme.theme==='dark','System dark theme was not applied');
 await page.screenshot({path:out+'/dark-ready.png'});
 result.defaultSource=await page.evaluate(()=>window.monacoEditorModel.getValue());
 fs.writeFileSync(out+'/default-as-run.cjs',result.defaultSource);
 const runButton=page.getByRole('button',{name:'Run',exact:true});
 const output=page.getByTestId('right-panel');
 const events=()=>page.evaluate(()=>window.__qualification.events);
 async function run(label,source,expectedSuccess) {
   if(source!==undefined)await page.evaluate(s=>window.monacoEditorModel.setValue(s),source);
   const before=await page.evaluate(()=>window.__qualification.events.length);
   const row={label,sourceSha256:crypto.createHash('sha256').update(await page.evaluate(()=>window.monacoEditorModel.getValue())).digest('hex'),startedAt:new Date().toISOString()};
   result.runs.push(row);save();
   await runButton.click();
   await page.waitForFunction(n=>window.__qualification.events.slice(n).some(e=>e.detail.phase==='warm_run_end'),before,{timeout:190000});
   await runButton.waitFor({state:'visible'});
   await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Run'&&!b.disabled),null,{timeout:10000});
   row.events=(await events()).slice(before);
   row.output=await output.innerText();
   const end=row.events.find(e=>e.detail.phase==='warm_run_end');
   must(end.detail.data.success===expectedSuccess,label+' unexpected success status');
   row.runId=end.detail.runId;row.sessionId=end.detail.sessionId;
   const spawn=row.events.find(e=>e.detail.phase==='spawn_ready');
   must(Number.isSafeInteger(spawn?.detail.data.pid)&&spawn.detail.data.pid>0,label+' no actual spawn PID');
   row.pid=spawn.detail.data.pid;
   if(expectedSuccess){
      const exit=row.events.find(e=>e.detail.phase==='fixture_exit');
      must(exit?.detail.data.ended.type==='exit'&&exit.detail.data.ended.code===0,label+' not exit zero');
      must(row.events.some(e=>e.detail.phase==='work_unmount_end'),label+' no work cleanup');
   }
   row.finishedAt=new Date().toISOString();save();return row;
 }
 async function png(row,label){
   const image=output.locator('img');await image.waitFor({state:'visible',timeout:10000});
   const p=await image.evaluate(async img=>{
      const b=new Uint8Array(await(await fetch(img.src)).arrayBuffer());
      return {src:img.src,bytes:Array.from(b),width:img.naturalWidth,height:img.naturalHeight};
   });
   must(p.src.startsWith('blob:'),'PNG not local Blob');
   const b=Buffer.from(p.bytes);must(b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'PNG signature');
   fs.writeFileSync(out+'/'+label+'.png',b);
   row.png={bytes:b.length,width:p.width,height:p.height,sha256:crypto.createHash('sha256').update(b).digest('hex')};
   must(p.width===1280&&p.height===720,'Unexpected screenshot dimensions');save();
 }
 const first=await run('default-first',undefined,true);await png(first,'default-first');
 const second=await run('default-repeat',undefined,true);await png(second,'default-repeat');
 must(first.sessionId===second.sessionId&&first.runId!==second.runId,'OS reuse / fresh Run identities');
 must(first.png.sha256===second.png.sha256,'Repeated screenshot bytes differ');
 for(const row of [first,second])for(const marker of ['Program entered; Node uptime:','Load Playwright:','Launch Chromium:','Create page:','Page content and click:','Take screenshot:','Close Chromium:','It works!'])must(row.output.includes(marker),row.label+' missing '+marker);
 await page.getByText('Show timing timeline',{exact:true}).click();
 const downloadPromise=page.waitForEvent('download',{timeout:10000});
 await page.getByRole('button',{name:'Download timings',exact:true}).click();
 const download=await downloadPromise;await download.saveAs(out+'/timings.json');
 const timing=JSON.parse(fs.readFileSync(out+'/timings.json','utf8'));
 must(timing.runId===second.runId&&timing.sessionId===second.sessionId&&timing.rows.length>=7,'Timing export identity/rows');
 must(timing.version===2&&timing.image.available===true&&timing.image.covered>0&&timing.image.total===213225472,'Live image observation absent');
 must(timing.programTimings.length===6,'Missing guest phase timing details');
 must(timing.rows.some(r=>r.scope==='boot')&&timing.rows.some(r=>r.scope==='run'),'Boot/Run clocks were not retained separately');
 must(!timing.image.limited,'Image observer limit exceeded');
 result.timingExport=timing;
 // A second controlled window fetches a tiny image range without booting Linux.
 // Its messages must remain in that window rather than leaking into this session.
 const other=await context.newPage();
 await other.goto(new URL('diagnostics.html',target).href,{waitUntil:'domcontentloaded',timeout:30000});
 result.secondTab=await other.evaluate(async()=>{
   const messages=[];
   const observed=e=>{if(e.data?.type==='try-playwright:image-progress')messages.push(e.data)};
   navigator.serviceWorker.addEventListener('message',observed);
   try{
    const ready=await new Promise((resolve,reject)=>{
      const channel=new MessageChannel();
      const timer=setTimeout(()=>reject(Error('Second-tab handshake timed out')),5000);
      channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data)};
      navigator.serviceWorker.controller.postMessage({type:'try-playwright:image-observer',version:1},[channel.port2]);
    });
    const response=await fetch(new URL(`__image/${ready.ownerId}/second-tab-probe/chromium.erofs`,ready.scope),{headers:{Range:'bytes=16-79'}});
    const bytes=(await response.arrayBuffer()).byteLength;
    const deadline=Date.now()+5000;
    while(!messages.some(m=>m.phase==='end')&&Date.now()<deadline)await new Promise(r=>setTimeout(r,25));
    return {status:response.status,bytes,contentRange:response.headers.get('content-range'),messages};
   }finally{navigator.serviceWorker.removeEventListener('message',observed)}
 });
 must(result.secondTab.status===206&&result.secondTab.bytes===64&&result.secondTab.messages.some(m=>m.sessionId==='second-tab-probe'&&m.phase==='end'),'Second-tab range telemetry failed');
 await other.close();

 await page.screenshot({path:out+'/qualified-default-ui.png'});
 const resetBefore=(await events()).length;
 await page.getByRole('button',{name:'Reset Linux',exact:true}).click();
 await page.waitForFunction(n=>window.__qualification.events.slice(n).some(e=>e.detail.phase==='session-ready'),resetBefore,{timeout:90000});
 result.resetEvents=(await events()).slice(resetBefore);
 const retired=result.resetEvents.find(e=>e.detail.phase==='session-retired');
 const ready=result.resetEvents.find(e=>e.detail.phase==='session-ready');
 must(retired?.detail.sessionId===second.sessionId&&retired.detail.data.complete===true,'Reset did not retire old Linux');
 must(ready?.detail.sessionId&&ready.detail.sessionId!==second.sessionId,'Reset did not create new Linux');
 const syntax=await run('syntax-failure','const = invalid;',false);
 must(syntax.output.includes('SyntaxError'),'Syntax failure absent');
 syntax.displayedPngCountAfterFailure=await output.locator('img').count();
 must(syntax.displayedPngCountAfterFailure===0,'Stale PNG remains after failure');
 must(syntax.events.some(e=>e.detail.phase==='session-retired'&&e.detail.data.complete===true),'Syntax failure did not retire Linux');
 // A fixed authored idle program permits a cancellation after actual guest stdout.
 await page.evaluate(()=>window.monacoEditorModel.setValue("console.log('cancel-probe-active'); setInterval(() => {}, 1000);"));
 const cancelBefore=(await events()).length;
 await runButton.click();
 await output.getByText('cancel-probe-active',{exact:false}).waitFor({state:'visible',timeout:90000});
 result.cancelStdoutBeforeClick=await output.innerText();
 must(result.cancelStdoutBeforeClick.includes('cancel-probe-active'),'Cancel stdout absent');
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 await page.waitForFunction(n=>window.__qualification.events.slice(n).some(e=>e.detail.phase==='warm_run_end'),cancelBefore,{timeout:30000});
 result.cancelEvents=(await events()).slice(cancelBefore);
 const cancelled=result.cancelEvents.find(e=>e.detail.phase==='warm_run_end');
 must(cancelled?.detail.data.success===false,'Cancelled program claimed success');
 must(result.cancelEvents.some(e=>e.detail.phase==='session-retired'&&e.detail.data.complete===true),'Cancel did not retire Linux');
 must(result.cancelEvents.some(e=>e.detail.phase==='spawn_ready'&&e.detail.data.pid>0),'Cancel before actual process');
 const recovery=await run('recovery-after-cancel',"console.log('recovery-passed');",true);
 must(recovery.output.includes('recovery-passed')&&recovery.sessionId!==cancelled.detail.sessionId,'Recovery did not use fresh Linux');
 result.finalEvents=await events();
 result.imageObservations=await page.evaluate(()=>window.__imageObservations);
 const ownSessions=new Set(result.finalEvents.map(e=>e.detail.sessionId).filter(Boolean));
 must(result.imageObservations.length>0&&result.imageObservations.every(e=>ownSessions.has(e.sessionId)),'Image messages were missing or crossed sessions');
 must(result.runs.slice(0,2).every(r=>r.events.some(e=>e.detail.phase==='program-stage'&&e.detail.data.label==='Loading Playwright')),'No live program-stage events');
 await page.getByRole('combobox',{name:'Color theme',exact:true}).selectOption('light');
 result.manualLight=await page.evaluate(()=>document.documentElement.dataset.theme);
 must(result.manualLight==='light','Manual light theme failed');
 await page.screenshot({path:out+'/light-complete.png'});
 await page.getByRole('combobox',{name:'Color theme',exact:true}).selectOption('dark');
 await page.setViewportSize({width:390,height:844});
 result.mobile=await page.evaluate(()=>({viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,editorHeight:document.querySelector('.monaco-editor').getBoundingClientRect().height}));
 must(result.mobile.scrollWidth<=result.mobile.viewport&&result.mobile.editorHeight>=220,'Mobile layout overflow/collapsed editor');
 await page.screenshot({path:out+'/dark-mobile.png',fullPage:true});
 result.eventOverflow=await page.evaluate(()=>window.__qualification.overflow);
 must(!result.eventOverflow&&!result.requestOverflow,'Observer overflow');must(result.pageErrors.length===0,'Frontend page error');
 must(!result.requests.some(r=>['/api/','/service/','/file-uploads/'].some(prefix=>new URL(r.url).pathname.includes(prefix))),'Local mode made execution API request');
 await Promise.all(responseObservers);
 result.success=true;
 })(),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Fixed 900-second observer deadline exceeded')),900000)})]);
} catch(e){result.error=String(e);}
finally {
 if(browser){
  let closeTimer;
  try{await Promise.race([browser.close(),new Promise((_,reject)=>{closeTimer=setTimeout(()=>reject(Error('Browser close exceeded 10 seconds')),10000)})]);result.browserClosed=true;}
  catch(e){result.cleanupError=String(e);result.success=false;}
  finally{clearTimeout(closeTimer);}
 }
 result.finishedAt=new Date().toISOString();save();clearTimeout(timeout);
 console.log(JSON.stringify({success:result.success,browserClosed:result.browserClosed,error:result.error,runs:result.runs.map(r=>({label:r.label,pid:r.pid,sessionId:r.sessionId,runId:r.runId,png:r.png})),out},null,2));
 if(!result.browserClosed)process.exit(124);
 process.exitCode=result.success?0:1;
}
