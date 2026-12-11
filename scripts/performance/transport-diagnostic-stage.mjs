#!/usr/bin/env node
// Copy one pinned browser SDK and instrument its embedded worker. No SDK code,
// browser, guest or workload is executed by this preparation command.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const SOURCE_WEB_SHA256 = 'ccdec27a04d1ad6439ed2aafce2cef2943b85384b41242b6c2c3cb739185fc90';
const SOURCE_WORKER_SHA256 = '9623ef06900149784214adfbb9b3624708eb99761c1b0a254508f26ca219de60';
const REVISION = '8c60aa603a3e57e385b2abc7217702faf9a6cf81';
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const requireValue = (value, message) => { if (!value) throw Error(message); };

// Diagnostic only: retains original Response, body and reader identities, has
// no clone/tee/extra fetch, and delegates the original operations exactly once.
// Method replacement and logging can affect timing; do not time it as a win.
const prefix = `/*try-playwright-transport-diagnostic:v1*/
(() => {
  const nativeFetch = globalThis.fetch;
  let sequence = 0, count = 0;
  const limit = 4096;
  const text = value => String(value ?? '').slice(0, 2500);
  const log = value => {
    if (count++ < limit) {
      try { console.info('[transport]' + JSON.stringify({atWorkerMs: performance.now(), timeOrigin: performance.timeOrigin, ...value})); } catch {}
    } else if (count === limit + 1) {
      try { console.info('[transport]' + JSON.stringify({phase:'overflow', limit})); } catch {}
    }
  };
  globalThis.__tryPlaywrightTransportLog = log;
  const headers = response => ({status:response.status, type:response.type,
    responseURL:response.url, contentRange:response.headers.get('content-range'),
    contentLength:response.headers.get('content-length'), contentEncoding:response.headers.get('content-encoding'),
    etag:response.headers.get('etag'), lastModified:response.headers.get('last-modified')});
  globalThis.__tryPlaywrightTransportHeaders = headers;
  globalThis.fetch = async function(input, init) {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
    if (!String(url).includes('chromium.erofs')) return Reflect.apply(nativeFetch, this, [input, init]);
    const id = ++sequence;
    const requestHeaders = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const policy = init?.cache ?? (input instanceof Request ? input.cache : 'default');
    const range = requestHeaders.get('range');
    log({phase:'fetch-start', id, url, cache:policy, range,
      ifRange:requestHeaders.get('if-range'), ifNoneMatch:requestHeaders.get('if-none-match')});
    let response;
    try { response = await Reflect.apply(nativeFetch, this, [input, init]); }
    catch(error) { log({phase:'fetch-error', id, error:text(error), stack:text(error?.stack)}); throw error; }
    log({phase:'fetch-response', id, cache:policy, range, ...headers(response)});
    const body = response.body;
    if (body) {
      const nativeCancel = body.cancel;
      Object.defineProperty(body, 'cancel', {configurable:true, writable:true, value:function(reason) {
        log({phase:'body-cancel', id, reason:text(reason), stack:text(new Error('body.cancel').stack)});
        return Reflect.apply(nativeCancel, this, [reason]);
      }});
      const nativeGetReader = body.getReader;
      Object.defineProperty(body, 'getReader', {configurable:true, writable:true, value:function(...args) {
        const reader = Reflect.apply(nativeGetReader, this, args);
        const nativeReaderCancel = reader.cancel, nativeRead = reader.read;
        Object.defineProperty(reader, 'cancel', {configurable:true, writable:true, value:function(reason) {
          log({phase:'reader-cancel', id, reason:text(reason), stack:text(new Error('reader.cancel').stack)});
          return Reflect.apply(nativeReaderCancel, this, [reason]);
        }});
        Object.defineProperty(reader, 'read', {configurable:true, writable:true, value:async function(...args) {
          try { return await Reflect.apply(nativeRead, this, args); }
          catch(error) { log({phase:'reader-error', id, error:text(error), stack:text(error?.stack)}); throw error; }
        }});
        return reader;
      }});
    }
    return response;
  };
  log({phase:'installed', limit, responseIdentityPreserved:true, extraFetches:0});
})();
`;

async function inventory(root, relative = '') {
  const result = [];
  const entries = await fs.readdir(path.join(root, relative), {withFileTypes:true});
  for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name))) {
    const name = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isDirectory()) result.push(...await inventory(root, name));
    else {
      requireValue(entry.isFile(), 'SDK inventory must contain only directories and regular files: ' + name);
      const bytes = await fs.readFile(path.join(root, name));
      result.push({path:name, bytes:bytes.length, sha256:sha256(bytes)});
    }
  }
  return result;
}

const args = process.argv.slice(2);
requireValue(args.length === 4 && args[0] === '--sdk-dist' && args[2] === '--out',
  'Usage: node scripts/performance/transport-diagnostic-stage.mjs --sdk-dist PINNED_DIST --out NEW_DIRECTORY');
const source = await fs.realpath(args[1]);
const out = path.resolve(args[3]);
requireValue(out !== source && !out.startsWith(source + path.sep), 'Output must be separate from source.');
try { await fs.lstat(out); throw Error('Output must not exist: ' + out); }
catch(error) { if (error.code !== 'ENOENT') throw error; }
const original = await fs.readFile(path.join(source, 'web.mjs'));
requireValue(sha256(original) === SOURCE_WEB_SHA256, 'Pinned December 11 SDK web.mjs SHA256 mismatch.');
const web = original.toString('utf8');
const matches = [...web.matchAll(/inlineWorkerUrl\(("(?:[^"\\]|\\.)*")\)/g)];
requireValue(matches.length === 1, 'Expected exactly one embedded main worker.');
const match = matches[0], worker = JSON.parse(match[1]);
requireValue(sha256(worker) === SOURCE_WORKER_SHA256, 'Pinned decoded worker SHA256 mismatch.');
const seam = 'try{return n(a),a}catch{}let o=await fetch(e,{...i,cache:`reload`});';
requireValue(worker.split(seam).length === 2, 'Expected exactly one cache validation/reload seam.');
const replacement = 'try{return n(a),a}catch(__transportValidationError){globalThis.__tryPlaywrightTransportLog({phase:"cache-validation-rejected",url:e,range:t?.range??null,error:String(__transportValidationError),stack:String(__transportValidationError?.stack??""),...globalThis.__tryPlaywrightTransportHeaders(a)})}let o=await fetch(e,{...i,cache:`reload`});';
const instrumentedWorker = prefix + worker.replace(seam, replacement);
const derived = web.slice(0, match.index) + 'inlineWorkerUrl(' + JSON.stringify(instrumentedWorker) + ')'
  + web.slice(match.index + match[0].length);
const before = await inventory(source);
await fs.mkdir(path.dirname(out), {recursive:true});
await fs.mkdir(out);
for (const entry of await fs.readdir(source))
  await fs.cp(path.join(source,entry),path.join(out,entry),{recursive:true,errorOnExist:true,force:false});
await fs.writeFile(path.join(out,'web.mjs'),derived);
const after = await inventory(out);
requireValue(before.length === after.length, 'Derived SDK inventory count changed.');
const changed = before.filter((entry,i) => entry.path !== after[i].path || entry.sha256 !== after[i].sha256).map(entry => entry.path);
requireValue(JSON.stringify(changed) === '["web.mjs"]', 'Preparation must change only web.mjs.');
const manifest = {
  kind:'pinned-browser-sdk-transport-diagnostic',version:1,preparedAt:new Date().toISOString(),
  sdkVersion:'0.3.0-261211-8c60aa6',sourceRevision:REVISION,source,out,
  sourceWebSha256:SOURCE_WEB_SHA256,sourceWorkerSha256:SOURCE_WORKER_SHA256,
  derivedWebSha256:sha256(derived),derivedWorkerSha256:sha256(instrumentedWorker),
  prefixSha256:sha256(prefix),generatorSha256:sha256(await fs.readFile(new URL(import.meta.url))),
  validationSeamCount:1,changedFiles:changed,logPrefix:'[transport]',workerLogLimit:4096,
  changes:'Embedded worker fetch/cancel/reader diagnostics and the swallowed force-cache validation error only. No kernel/JIT/image changes. Timing is diagnostic, not an optimization comparison.',
  before,after,
};
await fs.writeFile(path.join(out,'transport-diagnostic.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({out,sourceWebSha256:SOURCE_WEB_SHA256,derivedWebSha256:manifest.derivedWebSha256,
  derivedWorkerSha256:manifest.derivedWorkerSha256,changedFiles:changed,manifest:path.join(out,'transport-diagnostic.json')},null,2));
