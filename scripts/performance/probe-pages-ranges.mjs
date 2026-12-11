#!/usr/bin/env node
// Fixed public Pages range probe. Loads no SDK, Wasm or Linux and sends no
// user credentials. This is an observed CDN condition, not a controlled A/B.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';

const require = createRequire(new URL('../../frontend/package.json',import.meta.url));
const {chromium} = require('playwright-core');
const must=(value,message)=>{if(!value)throw Error(message);};
const sha256=value=>crypto.createHash('sha256').update(value).digest('hex');
const absent=pid=>{try{process.kill(pid,0);return false;}catch(error){return error.code==='ESRCH';}};
const birth=pid=>{try{const value=fs.readFileSync(`/proc/${pid}/stat`,'utf8');return value.slice(value.lastIndexOf(')')+2).split(/\s+/)[19];}catch{return null;}};
const origin='https://mxschmitt.github.io';
const base=origin+'/try-playwright-testing/';
const documentURL=base+'diagnostics.html';
const imageURL=base+'unkernel/chromium.erofs';
const pinnedImage='cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651';
const sequence=[
  {atMs:0,start:0,end:1048575},
  {atMs:273.175,start:114294784,end:115343359},
  {atMs:390.605,start:115343360,end:116391935},
  {atMs:391.070,start:116391936,end:120586239},
  {atMs:506.105,start:127926272,end:128974847},
];
const {values}=parseArgs({strict:true,options:{config:{type:'string'},out:{type:'string'},
  mode:{type:'string',default:'force-cache'},chrome:{type:'string'}}});
must(values.config&&values.out,'Supply --config PRIVATE_JSON --out NEW_DIRECTORY [--mode force-cache|keyed|no-store] [--chrome EXECUTABLE].');
must(['force-cache','keyed','no-store'].includes(values.mode),'Unsupported probe policy.');
const config=JSON.parse(await fsp.readFile(values.config,'utf8'));
const image=config.images?.stock;
must(image?.path&&image.sha256===pinnedImage,'Require the pinned stock image descriptor in private config.');
const out=path.resolve(values.out);
await fsp.mkdir(out);
const started=performance.now();
const receipt={kind:'fixed-public-pages-range-probe',version:1,startedAt:new Date().toISOString(),
  sourceSha256:sha256(await fsp.readFile(new URL(import.meta.url))),mode:values.mode,
  documentURL,imageURL,sequence,pinnedImageSha256:pinnedImage,
  success:false,browserClosed:false,kernelLaunches:0,sdkImports:0,
  desiredImageBytes:8388608,network:[],networkOverflow:false,violations:[],
  limits:'Five JavaScript fetches, eight MiB requested plus browser internal retries.60s overall deadline,15s per fetch. NetLog is private. Observed CDN/DNS/TLS/HTTP protocol, not deterministic shaping.',
};
let browser,cdp,page,deadline,timedOut=false;
const save=()=>fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(receipt,null,2)+'\n');
save();
const allowed=url=>{
  if([documentURL,base+'hosting-probe.js',origin+'/favicon.ico'].includes(url))return true;
  if(url===imageURL)return true;
  if(values.mode!=='keyed')return false;
  try{
    const parsed=new URL(url);
    return parsed.origin===origin&&parsed.pathname==='/try-playwright-testing/unkernel/chromium.erofs'
      &&/^\?kwb=(?:27|30)$/.test(parsed.search)&&!parsed.hash;
  }catch{return false;}
};
try{
  await Promise.race([(async()=>{
    const hash=crypto.createHash('sha256');
    for await(const chunk of fs.createReadStream(image.path))hash.update(chunk);
    receipt.sourceImageSha256=hash.digest('hex');
    must(receipt.sourceImageSha256===pinnedImage,'Native source image SHA mismatch.');
    const handle=await fsp.open(image.path,'r');
    receipt.expected=[];
    try{
      const stat=await handle.stat();must(stat.size===213225472,'Pinned source size mismatch.');
      for(const item of sequence){
        const bytes=Buffer.alloc(item.end-item.start+1);
        must((await handle.read(bytes,0,bytes.length,item.start)).bytesRead===bytes.length,'Native source range short read.');
        receipt.expected.push({bytes:bytes.length,sha256:sha256(bytes),contentRange:`bytes ${item.start}-${item.end}/${stat.size}`});
      }
    }finally{await handle.close();}
    browser=await chromium.launch({executablePath:values.chrome??config.chromeExecutable??'/opt/google/chrome/chrome',
      headless:true,chromiumSandbox:true,timeout:30000,
      args:['--disable-dev-shm-usage',`--log-net-log=${path.join(out,'netlog.json')}`,'--net-log-capture-mode=Default']});
    receipt.outerBrowser=browser.version();
    const browserCDP=await browser.newBrowserCDPSession();
    receipt.outerProcess=(await browserCDP.send('SystemInfo.getProcessInfo')).processInfo.find(x=>x.type==='browser');
    must(receipt.outerProcess?.id>0,'Missing owned browser PID.');
    receipt.outerBirth=birth(receipt.outerProcess.id);
    const context=await browser.newContext({serviceWorkers:'block'});
    page=await context.newPage();
    cdp=await context.newCDPSession(page);
    // Network instrumentation only. No request routing/interception is used,
    // because those can change Chrome's HTTP-cache behavior under test.
    await cdp.send('Network.enable');
    const record=value=>{
      if(receipt.network.length<512)receipt.network.push({outerMs:performance.now()-started,...value});
      else receipt.networkOverflow=true;
    };
    cdp.on('Network.requestWillBeSent',event=>{
      record({event:'request',id:event.requestId,url:event.request.url,method:event.request.method,
        timestamp:event.timestamp,redirect:event.redirectResponse?{url:event.redirectResponse.url,status:event.redirectResponse.status,
          location:event.redirectResponse.headers.location??event.redirectResponse.headers.Location}:null});
      if(!allowed(event.request.url))receipt.violations.push({reason:'Unexpected page request URL',url:event.request.url});
      if(event.redirectResponse)receipt.violations.push({reason:'Unexpected redirect',url:event.request.url,from:event.redirectResponse.url});
    });
    cdp.on('Network.responseReceived',event=>{
      const r=event.response;
      record({event:'response',id:event.requestId,url:r.url,status:r.status,protocol:r.protocol,
        fromDiskCache:r.fromDiskCache??false,fromPrefetchCache:r.fromPrefetchCache??false,fromServiceWorker:r.fromServiceWorker??false,
        remoteIPAddress:r.remoteIPAddress,connectionReused:r.connectionReused,timing:r.timing,headers:r.headers,timestamp:event.timestamp});
      if(!allowed(r.url))receipt.violations.push({reason:'Unexpected final response URL',url:r.url});
    });
    cdp.on('Network.loadingFinished',event=>record({event:'finished',id:event.requestId,encodedDataLength:event.encodedDataLength,timestamp:event.timestamp}));
    cdp.on('Network.loadingFailed',event=>record({event:'failed',id:event.requestId,errorText:event.errorText,canceled:event.canceled,timestamp:event.timestamp}));
    receipt.navigationAtMs=performance.now()-started;
    const navigation=await page.goto(documentURL,{waitUntil:'load',timeout:20000});
    receipt.navigationEndAtMs=performance.now()-started;
    receipt.navigation={status:navigation?.status(),url:navigation?.url(),pageURL:page.url()};
    must(navigation?.status()===200&&navigation.url()===documentURL&&page.url()===documentURL,'Fixed diagnostic document status/URL changed.');
    // Diagnostics' Run button is not clicked. Its fixed page has no autorun
    // query. These are the only application image fetches issued by this tool.
    receipt.fetches=await page.evaluate(async({sequence,mode,imageURL})=>{
      const begin=performance.now();
      const run=async(item,index)=>{
        const row={index,plannedAtMs:item.atMs,range:`bytes=${item.start}-${item.end}`,
          cache:index===0?'no-cache':mode==='no-store'?'no-store':'force-cache'};
        row.atMs=performance.now()-begin;
        const expectedBytes=item.end-item.start+1;
        const url=mode==='keyed'&&index>0?imageURL+'?kwb='+Math.floor(item.start/4194304):imageURL;
        row.url=url;
        let response,reader;
        try{
          response=await fetch(url,{cache:row.cache,headers:{range:row.range},credentials:'omit',
            referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(15000)});
          row.headersAtMs=performance.now()-begin;
          row.status=response.status;row.finalURL=response.url;row.redirected=response.redirected;
          row.contentRange=response.headers.get('content-range');row.headers=Object.fromEntries(response.headers);
          if(response.status!==206||response.url!==url||response.redirected
            ||row.contentRange!==`bytes ${item.start}-${item.end}/213225472`){
            await response.body?.cancel();throw Error('Fixed image URL/status/range mismatch.');
          }
          const chunks=[];let length=0;reader=response.body.getReader();
          for(;;){
            const chunk=await reader.read();if(chunk.done)break;
            length+=chunk.value.length;
            if(length>expectedBytes){await reader.cancel();throw Error('Response exceeded bounded requested length.');}
            chunks.push(chunk.value);
          }
          row.bodyEndAtMs=performance.now()-begin;row.bytes=length;
          const bytes=new Uint8Array(length);let offset=0;
          for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
          row.sha256=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
        }catch(error){row.error=String(error);}
        return row;
      };
      return await Promise.all(sequence.map((item,index)=>new Promise(resolve=>setTimeout(()=>resolve(run(item,index)),item.atMs))));
    },{sequence,mode:values.mode,imageURL});
    for(let i=0;i<sequence.length;i++){
      const actual=receipt.fetches[i],expected=receipt.expected[i];
      must(!actual.error&&actual.bytes===expected.bytes&&actual.sha256===expected.sha256&&actual.contentRange===expected.contentRange,
        'CDN image content/range mismatch at '+i);
    }
    receipt.resources=await page.evaluate(()=>performance.getEntriesByType('resource').map(x=>x.toJSON()));
    must(!receipt.networkOverflow&&receipt.violations.length===0,'Unexpected URL/redirect or CDP observer overflow.');
    must(!timedOut,'Deadline expired.');receipt.success=true;
  })(),new Promise((_,reject)=>{deadline=setTimeout(()=>{timedOut=true;reject(Error('Fixed60-second public Pages probe deadline exceeded.'));},60000);})]);
}catch(error){receipt.error=String(error);}
finally{
  clearTimeout(deadline);
  if(browser){
    let timer;
    try{
      await Promise.race([browser.close(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Browser close exceeded10s.')),10000);})]);
      receipt.browserClosed=true;
    }catch(error){
      receipt.cleanupError=String(error);receipt.success=false;
      if(receipt.outerProcess&&birth(receipt.outerProcess.id)===receipt.outerBirth)
        try{process.kill(receipt.outerProcess.id,'SIGTERM');}catch{}
    }finally{clearTimeout(timer);}
  }
  if(receipt.outerProcess){receipt.outerPidAbsent=absent(receipt.outerProcess.id);if(!receipt.outerPidAbsent)receipt.success=false;}
  try{receipt.netlogSha256=sha256(await fsp.readFile(path.join(out,'netlog.json')));}catch{}
  if(timedOut)receipt.success=false;
  receipt.finishedAt=new Date().toISOString();receipt.elapsedMs=performance.now()-started;save();
}
console.log(JSON.stringify({success:receipt.success,error:receipt.error,mode:receipt.mode,
  applicationFetches:receipt.fetches?.length,desiredImageBytes:receipt.desiredImageBytes,
  protocols:[...new Set(receipt.network.filter(x=>x.event==='response'&&x.url.startsWith(imageURL)).map(x=>x.protocol))],
  browserClosed:receipt.browserClosed,outerPidAbsent:receipt.outerPidAbsent,result:path.join(out,'result.json')},null,2));
process.exitCode=receipt.success&&receipt.browserClosed&&receipt.outerPidAbsent?0:1;
