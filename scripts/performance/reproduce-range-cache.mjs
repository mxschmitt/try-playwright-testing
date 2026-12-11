#!/usr/bin/env node
// Bounded pure browser fetch replay. Does not load an SDK, Wasm or Linux.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';
import {startPerformanceServer} from './server.mjs';

const require = createRequire(new URL('../../frontend/package.json', import.meta.url));
const {chromium} = require('playwright-core');
const must = (value, message) => { if (!value) throw Error(message); };
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const absent = pid => { try { process.kill(pid,0); return false; } catch(error) { return error.code === 'ESRCH'; } };
const birth = pid => { try { const raw=fs.readFileSync(`/proc/${pid}/stat`,'utf8'); return raw.slice(raw.lastIndexOf(')')+2).split(/\s+/)[19]; } catch { return null; } };
const sourceSequence = [
  {atMs:0,start:0,end:1048575},
  {atMs:273.175,start:114294784,end:115343359},
  {atMs:390.605,start:115343360,end:116391935},
  {atMs:391.070,start:116391936,end:120586239},
  {atMs:506.105,start:127926272,end:128974847},
  {atMs:735.640,start:176160768,end:177209343},
  {atMs:847.700,start:131072000,end:133169151},
  {atMs:1010.795,start:185597952,end:186646527},
  {atMs:1107.270,start:188743680,end:189792255},
  {atMs:1227.715,start:175112192,end:176160767},
];
const {values} = parseArgs({strict:true,options:{
  config:{type:'string'},out:{type:'string'},mode:{type:'string',default:'force-cache'},
  count:{type:'string',default:'5'},serial:{type:'boolean',default:false},
  synthetic:{type:'boolean',default:false},chrome:{type:'string'},trace:{type:'boolean',default:false},
  'net-log':{type:'boolean',default:true},
}});
must(values.out && (values.config || values.synthetic),'Supply --out NEW_DIRECTORY and either --config PRIVATE_JSON or --synthetic [--chrome EXECUTABLE] [--mode force-cache|no-store|keyed] [--count 5|10] [--serial] [--trace].');
must(['force-cache','no-store','keyed'].includes(values.mode),'Unknown fetch policy.');
must(['5','10'].includes(values.count),'Use bounded count 5 or 10.');
const config = values.config ? JSON.parse(await fsp.readFile(values.config,'utf8')) : {};
let imageDescriptor = values.synthetic ? undefined : (typeof config.images.stock === 'string' ? {path:config.images.stock} : config.images.stock);
const out = path.resolve(values.out);
await fsp.mkdir(out);
const started = performance.now();
const receipt = {kind:'pure-browser-range-cache-replay',version:1,startedAt:new Date().toISOString(),
  mode:values.mode,serial:values.serial,sequence:sourceSequence.slice(0,Number(values.count)),
  sourceSequenceReceiptSha256:'18fe7990b1b9f1d6ff9e5fdd5d952ed9ef06adeccca84c5c22cc0cc96c70f26a',
  sourcePins:{controllerSha256:sha256(await fsp.readFile(new URL(import.meta.url))),
    serverSha256:sha256(await fsp.readFile(new URL('./server.mjs',import.meta.url)))},
  success:false,browserClosed:false,serverClosed:false,kernelLaunches:0,sdkImports:0,
  synthetic:values.synthetic,
  instrumentation:'NetLog is local/private and diagnostic; do not use these elapsed values as performance qualification.'};
let server,browser,deadline,timedOut=false,cdp,tracing=false;
const save=()=>fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(receipt,null,2)+'\n');
save();
try {
  await Promise.race([(async()=>{
    const fixture=path.join(out,'fixture');
    await fsp.mkdir(fixture);
    if(values.synthetic){
      const imagePath=path.join(fixture,'synthetic.erofs');
      const generated=await fsp.open(imagePath,'wx');
      const written=[];
      try {
        await generated.truncate(213225472);
        for(const item of receipt.sequence){
          const bytes=Buffer.alloc(item.end-item.start+1);
          for(let i=0;i<bytes.length;i++)bytes[i]=(item.start+i)%251;
          must((await generated.write(bytes,0,bytes.length,item.start)).bytesWritten===bytes.length,
            'Synthetic source range short write.');
          written.push({start:item.start,end:item.end,bytes:bytes.length,sha256:sha256(bytes)});
        }
      } finally {await generated.close();}
      imageDescriptor={path:imagePath};
      receipt.imageSha256=null;
      receipt.syntheticFixture={logicalBytes:213225472,written,
        unrequestedBytes:'sparse zero holes',requestedPattern:'absolute byte offset modulo251',
        etag:'strong opaque metadata fingerprint, stable within this attempt; no claim of whole-image SHA256'};
      const stub=path.join(fixture,'unused-sdk');
      await fsp.mkdir(stub);
      await fsp.writeFile(path.join(stub,'web.mjs'),'export {};\n');
      config.sdks={stub:{path:stub,version:'unused-stub-no-request'}};
    } else {
      const imageHash=crypto.createHash('sha256');
      for await(const chunk of fs.createReadStream(imageDescriptor.path))imageHash.update(chunk);
      receipt.imageSha256=imageHash.digest('hex');
      must(!imageDescriptor.sha256 || receipt.imageSha256===imageDescriptor.sha256,'Pinned source image mismatch.');
    }
    const expected=[];
    const handle=await fsp.open(imageDescriptor.path,'r');
    try {
      for(const item of receipt.sequence){
        const bytes=Buffer.alloc(item.end-item.start+1);
        const read=await handle.read(bytes,0,bytes.length,item.start);
        must(read.bytesRead===bytes.length,'Source range short read.');
        expected.push({bytes:bytes.length,sha256:sha256(bytes),contentRange:`bytes ${item.start}-${item.end}/${(await handle.stat()).size}`});
      }
    } finally {await handle.close();}
    receipt.expected=expected;
    await fsp.writeFile(path.join(fixture,'index.html'),'<!doctype html><meta charset="utf-8"><title>Pure range-fetch diagnostic</title><p>No SDK or guest is loaded.</p>');
    server=await startPerformanceServer({distRoot:fixture,sdks:config.sdks,images:{stock:imageDescriptor},nativeIsolation:true});
    const sdk=config.sdks.latest ? 'latest' : Object.keys(config.sdks)[0];
    receipt.server=server.setVariant({id:'pure-range-replay',sdk,image:'stock',disk:{mode:'http'},
      shaping:{latencyMs:40,bytesPerSecond:20*1024*1024,burstBytes:65536}},{browserClosed:true});
    receipt.serverURL=server.url;
    const netlog=path.join(out,'netlog.json');
    browser=await chromium.launch({executablePath:values.chrome??config.chromeExecutable??'/opt/google/chrome/chrome',
      headless:true,chromiumSandbox:true,timeout:30000,
      args:['--disable-dev-shm-usage',...(values['net-log']?[`--log-net-log=${netlog}`,'--net-log-capture-mode=Default']:[])]});
    receipt.outerBrowser=browser.version();
    cdp=await browser.newBrowserCDPSession();
    if(values.trace){
      await cdp.send('Tracing.start',{categories:'disabled-by-default-net',transferMode:'ReturnAsStream',streamFormat:'json'});
      tracing=true;
    }
    receipt.outerProcess=(await cdp.send('SystemInfo.getProcessInfo')).processInfo.find(x=>x.type==='browser');
    must(receipt.outerProcess?.id>0,'Missing owned browser PID.');
    receipt.outerBirth=birth(receipt.outerProcess.id);
    receipt.outerAffinity=fs.readFileSync(`/proc/${receipt.outerProcess.id}/status`,'utf8').match(/^Cpus_allowed_list:\s*(.*)$/m)?.[1];
    const context=await browser.newContext({serviceWorkers:'block'});
    const page=await context.newPage();
    await page.goto(server.url,{waitUntil:'domcontentloaded',timeout:10000});
    receipt.fetches=await page.evaluate(async({sequence,mode,serial,imageURL})=>{
      const begin=performance.now();
      const run=async(item,index)=>{
        const row={index,plannedAtMs:item.atMs,cache:index===0?'no-cache':mode==='no-store'?'no-store':'force-cache',
          range:`bytes=${item.start}-${item.end}`};
        row.atMs=performance.now()-begin;
        let response;
        try {
          const url=mode==='keyed' && index>0 ? imageURL+'?kwb='+Math.floor(item.start/4194304):imageURL;
          row.url=url;
          response=await fetch(url,{cache:row.cache,headers:{range:row.range}});
          row.headersAtMs=performance.now()-begin;
          row.status=response.status;
          row.contentRange=response.headers.get('content-range');
          row.etag=response.headers.get('etag');
          const bytes=await response.arrayBuffer();
          row.bodyEndAtMs=performance.now()-begin;
          row.bytes=bytes.byteLength;
          row.sha256=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
        } catch(error){row.error=String(error);}
        return row;
      };
      if(serial){const result=[];for(let i=0;i<sequence.length;i++)result.push(await run(sequence[i],i));return result;}
      return await Promise.all(sequence.map((item,index)=>new Promise(resolve=>setTimeout(()=>resolve(run(item,index)),Math.max(0,item.atMs)))));
    },{sequence:receipt.sequence,mode:values.mode,serial:values.serial,imageURL:server.url+'unkernel/chromium.erofs'});
    for(let i=0;i<expected.length;i++){
      const actual=receipt.fetches[i],want=expected[i];
      must(!actual.error && actual.status===206 && actual.bytes===want.bytes && actual.sha256===want.sha256
        && actual.contentRange===want.contentRange,'Fetch range/bytes/hash outcome failed at '+i);
    }
    must(!timedOut,'Deadline elapsed.');
    receipt.success=true;
  })(),new Promise((_,reject)=>{deadline=setTimeout(()=>{timedOut=true;reject(Error('Fixed60-second pure-fetch deadline exceeded.'));},60000);})]);
} catch(error){receipt.error=String(error);}
finally {
  clearTimeout(deadline);
  if(tracing && cdp){
    let traceTimer;
    try {
      await Promise.race([(async()=>{
        const complete=new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));
        await cdp.send('Tracing.end');
        const event=await complete;
        must(event.stream,'Tracing stream missing.');
        const chunks=[];let length=0;
        try {
          for(;;){
            const chunk=await cdp.send('IO.read',{handle:event.stream,size:1024*1024});
            const bytes=Buffer.from(chunk.data,chunk.base64Encoded?'base64':'utf8');
            length+=bytes.length;must(length<=32*1024*1024,'Trace exceeds32MiB.');chunks.push(bytes);
            if(chunk.eof)break;
          }
        } finally {await cdp.send('IO.close',{handle:event.stream});}
        const data=Buffer.concat(chunks);
        await fsp.writeFile(path.join(out,'nettrace.json'),data);
        receipt.nettraceSha256=sha256(data);
      })(),new Promise((_,reject)=>{traceTimer=setTimeout(()=>reject(Error('Trace collection exceeded5s.')),5000);})]);
    } catch(error){receipt.traceError=String(error);}
    finally{clearTimeout(traceTimer);}
  }
  if(browser){
    let timer;
    try {
      await Promise.race([browser.close(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Browser close exceeded10s.')),10000);})]);
      receipt.browserClosed=true;
    } catch(error){
      receipt.cleanupError=String(error);receipt.success=false;
      if(receipt.outerProcess && birth(receipt.outerProcess.id)===receipt.outerBirth)
        try{process.kill(receipt.outerProcess.id,'SIGTERM');}catch{}
    } finally {clearTimeout(timer);}
  }
  if(receipt.outerProcess){receipt.outerPidAbsent=absent(receipt.outerProcess.id);if(!receipt.outerPidAbsent)receipt.success=false;}
  if(server){
    await server.stop();receipt.serverClosed=true;receipt.http=server.snapshot();
    receipt.imageResponses=receipt.http.rows.filter(x=>x.urlClass==='image').length;
    receipt.partialImageResponses=receipt.http.rows.filter(x=>x.urlClass==='image'&&!x.complete).length;
    receipt.imageBodyBytes=receipt.http.rows.filter(x=>x.urlClass==='image').reduce((s,x)=>s+x.bodyBytes,0);
  }
  try{receipt.netlogSha256=sha256(await fsp.readFile(path.join(out,'netlog.json')));}catch{}
  receipt.finishedAt=new Date().toISOString();receipt.elapsedMs=performance.now()-started;
  if(timedOut)receipt.success=false;
  save();
}
console.log(JSON.stringify({success:receipt.success,error:receipt.error,mode:receipt.mode,serial:receipt.serial,
  browserFetchCalls:receipt.fetches?.length,imageResponses:receipt.imageResponses,partialImageResponses:receipt.partialImageResponses,
  imageBodyBytes:receipt.imageBodyBytes,browserClosed:receipt.browserClosed,outerPidAbsent:receipt.outerPidAbsent,serverClosed:receipt.serverClosed,
  result:path.join(out,'result.json')},null,2));
process.exitCode=receipt.success&&receipt.browserClosed&&receipt.outerPidAbsent&&receipt.serverClosed?0:1;
