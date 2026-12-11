import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const {chromium}=require('playwright-core');
const {values}=parseArgs({strict:true,options:{url:{type:'string'},out:{type:'string'},'allow-loopback':{type:'boolean'},'expected-profile':{type:'string'}}});
if(!values.url||!values.out)throw Error('Supply --url HTTPS_PAGES_URL --out NEW_RECEIPT_DIRECTORY');
const target=new URL(values.url);
if(target.username||target.password||target.hash||target.search||!(target.protocol==='https:'||(values['allow-loopback']&&target.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(target.hostname))))throw Error('Use HTTPS, or explicitly allow a loopback HTTP preview without credentials or query');
if(values['expected-profile']&&!['task-preload','task-preload-cache'].includes(values['expected-profile']))throw Error('Unknown performance profile');
const out=values.out;
fs.mkdirSync(out);
const result={kind:'github-pages-real-guest-qualification',url:target.href,expectedProfile:values['expected-profile'],startedAt:new Date().toISOString(),success:false,runs:[],requests:[],pageErrors:[],browserClosed:false};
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
 const context=await browser.newContext({viewport:{width:1500,height:1100},serviceWorkers:'allow',acceptDownloads:true});
 const page=await context.newPage();
 page.on('request', request => {
  if (result.requests.length >= 4096) { result.requestOverflow = true; return; }
  const url = new URL(request.url());
  const http = ['http:', 'https:'].includes(url.protocol);
  result.requests.push({
   url: http ? url.origin + url.pathname : url.protocol,
   protocol: url.protocol, path: http ? url.pathname : undefined,
   cacheKey: http && url.pathname.endsWith('.erofs') && url.searchParams.has('kwb')
    ? Number(url.searchParams.get('kwb')) : undefined,
   method: request.method(), range: request.headers().range,
  });
 });
 result.mainNavigations=[];
 page.on('framenavigated',frame=>{if(frame===page.mainFrame())result.mainNavigations.push({url:frame.url(),at:new Date().toISOString()})});
 result.imageResponses=[];
 const responseObservers=[];
 page.on('response',r=>{if(new URL(r.url()).pathname.endsWith('.erofs'))responseObservers.push((async()=>{const h=await r.allHeaders();result.imageResponses.push({status:r.status(),range:h['content-range'],length:h['content-length'],fromServiceWorker:r.fromServiceWorker()})})())});
 page.on('pageerror',e=>result.pageErrors.push(String(e)));
 await page.addInitScript(()=>{
   window.__qualification={events:[],overflow:false};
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
 if(values['expected-profile']){
  must(result.isolation.serviceWorkerControlled,'Performance preview must exercise the isolation service worker');
  must(result.initialEvents.some(e=>e.detail.phase==='performance-profile'&&e.detail.data.profile===values['expected-profile']),'Configured performance profile absent');
  must(result.initialEvents.some(e=>e.detail.phase==='image-observer'&&e.detail.data.available===true),'Actual image observer unavailable');
 }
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
 if(values['expected-profile']==='task-preload-cache')for(const row of [first,second])must(row.events.some(e=>e.detail.phase==='performance-cache'&&e.detail.data.accepted===2&&e.detail.data.fallback===0),'Both compilation caches must be accepted');
 must(first.sessionId===second.sessionId&&first.runId!==second.runId,'OS reuse / fresh Run identities');
 must(first.png.sha256===second.png.sha256,'Repeated screenshot bytes differ');
 for(const row of [first,second])for(const marker of ['Program entered; Node uptime:','Load Playwright:','Launch Chromium:','Create page:','Page content and click:','Take screenshot:','Close Chromium:','It works!'])must(row.output.includes(marker),row.label+' missing '+marker);
 await page.getByText('Show timing timeline',{exact:true}).click();
 const downloadPromise=page.waitForEvent('download',{timeout:10000});
 await page.getByRole('button',{name:'Download timings',exact:true}).click();
 const download=await downloadPromise;await download.saveAs(out+'/timings.json');
 const timing=JSON.parse(fs.readFileSync(out+'/timings.json','utf8'));
 must(timing.runId===second.runId&&timing.sessionId===second.sessionId&&timing.rows.length>=7,'Timing export identity/rows');
 result.timingExport=timing;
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
 if(values['expected-profile']){
  must(result.finalEvents.some(e=>e.detail.phase==='performance-preload'&&e.detail.data.phase==='end'&&e.detail.data.success===true&&e.detail.data.completed===223&&e.detail.data.errors===0),'Selective preload did not complete');
  must(result.imageResponses.some(r=>r.fromServiceWorker&&r.status===206),'No image range passed through service worker');
  must(result.requests.some(r=>Number.isSafeInteger(r.cacheKey)&&r.cacheKey>=0),'No keyed image request observed');
 }
 result.eventOverflow=await page.evaluate(()=>window.__qualification.overflow);
 must(!result.eventOverflow&&!result.requestOverflow,'Observer overflow');must(result.pageErrors.length===0,'Frontend page error');
 must(!result.requests.some(r=>['/api/','/service/','/file-uploads/'].some(prefix=>r.path?.includes(prefix))),'Local mode made execution API request');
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
