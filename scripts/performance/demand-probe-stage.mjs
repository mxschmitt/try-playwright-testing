// Bounded diagnostic only. No timers or read instrumentation enter timed candidates.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const must = (condition, message) => { if (!condition) throw Error(message); };
const sourceWebSha = 'ccdec27a04d1ad6439ed2aafce2cef2943b85384b41242b6c2c3cb739185fc90';
const stockImageSha = 'cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651';
const openEnd = 'return y>_&&m.#x(_,y,h,v),m}read(e,t)';

// Self-contained: serialized unchanged into the kernel worker; no per-read logging.
export function recordDemand(state, off, len) {
  state.dirty = true;
  if (!Number.isSafeInteger(off) || !Number.isSafeInteger(len) || off < 0 || len < 0
    || off + len > state.imageBytes) { state.invalidReads++; return; }
  state.reads++;
  if (!Number.isSafeInteger(state.requestedBytes + len)) state.counterOverflow = true;
  else state.requestedBytes += len;
  if (!len) return;
  for (let chunk = Math.floor(off / state.granularity);
    chunk <= Math.floor((off + len - 1) / state.granularity); chunk++) {
    const byte = chunk >> 3, mask = 1 << (chunk & 7);
    if (!(state.bits[byte] & mask)) {
      state.bits[byte] |= mask; state.uniqueChunks++;
      state.coveredBytes += Math.min(state.granularity, state.imageBytes - chunk * state.granularity);
    }
  }
}

// Self-contained; receives recordDemand as an argument in generated worker source.
export function installDemandProbe(base, record, options) {
  if (base.size !== options.imageBytes || base.chunkSize !== options.granularity)
    throw Error('Demand probe requires exact stock image size and SDK chunk size.');
  const state = {imageBytes: base.size, granularity: options.granularity,
    bits: new Uint8Array(Math.ceil(Math.ceil(base.size / options.granularity) / 8)),
    reads: 0, requestedBytes: 0, uniqueChunks: 0, coveredBytes: 0,
    invalidReads: 0, counterOverflow: false, dirty: false};
  const start = performance.now();
  let sequence = 0;
  const emit = value => {
    const message = '[performance-demand] ' + JSON.stringify(value);
    if (message.length >= 600) throw Error('Demand diagnostic exceeds captured message bound.');
    base.log(message);
  };
  emit({version: 1, phase: 'start', imageBytes: base.size,
    imageSha256: options.imageSha256, granularity: state.granularity,
    intervalMs: options.intervalMs, maxSnapshots: options.maxSnapshots});
  const original = base.read.bind(base);
  base.read = (off, len) => { record(state, off, len); return original(off, len); };
  const timer = setInterval(() => {
    if (!state.dirty) return;
    if (sequence >= options.maxSnapshots) {
      emit({version: 1, phase: 'overflow', snapshots: sequence});
      clearInterval(timer); return;
    }
    state.dirty = false;
    let binary = '';
    for (const byte of state.bits) binary += String.fromCharCode(byte);
    emit({version: 1, phase: 'snapshot', sequence: ++sequence,
      elapsedMs: Math.round(performance.now() - start), imageBytes: state.imageBytes,
      granularity: state.granularity, reads: state.reads, requestedBytes: state.requestedBytes,
      uniqueChunks: state.uniqueChunks, coveredBytes: state.coveredBytes,
      invalidReads: state.invalidReads, counterOverflow: state.counterOverflow,
      bitmapBase64: btoa(binary)});
  }, options.intervalMs);
}

async function inventory(directory) {
  const records = {};
  async function walk(relative = '') {
    for (const entry of await fs.readdir(path.join(directory, relative), {withFileTypes: true})) {
      const name = path.posix.join(relative, entry.name);
      must(!entry.isSymbolicLink(), 'SDK cannot contain symlinks.');
      if (entry.isDirectory()) await walk(name);
      else {
        must(entry.isFile(), 'SDK entry must be regular file.');
        const bytes = await fs.readFile(path.join(directory, name));
        records[name] = {bytes: bytes.length, sha256: sha(bytes)};
      }
    }
  }
  await walk(); return records;
}

export async function stageDemandProbe({sdkRoot, out}) {
  const source = await fs.realpath(sdkRoot), destination = path.resolve(out);
  must(source !== destination && !destination.startsWith(source + path.sep)
    && !source.startsWith(destination + path.sep), 'Use separate new diagnostic output.');
  const bytes = await fs.readFile(path.join(source, 'web.mjs'));
  must(sha(bytes) === sourceWebSha, 'Demand probe requires exact pinned December 11 SDK.');
  const text = bytes.toString(), prefix = '"/*unkernel-worker:web*/', begin = text.indexOf(prefix);
  must(begin > 0 && text.indexOf(prefix, begin + 1) === -1, 'Require unique kernel-worker literal.');
  let end = begin + 1;
  for (; end < text.length; end++) {
    if (text[end] === '\\') { end++; continue; }
    if (text[end] === '"') break;
  }
  const worker = JSON.parse(text.slice(begin, end + 1));
  must(worker.split(openEnd).length === 2
    && worker.split('read(e,t){let n=this.chunkSize').length === 2, 'Demand read/open source seam differs.');
  const options = {imageBytes: 213225472, imageSha256: stockImageSha,
    granularity: 262144, intervalMs: 200, maxSnapshots: 512};
  const patch = `y>_&&m.#x(_,y,h,v);(${installDemandProbe.toString()})(m,(${recordDemand.toString()}),${JSON.stringify(options)});return m}read(e,t)`;
  const derivedWorker = worker.replace(openEnd, patch);
  new vm.Script(derivedWorker); // Syntax only; SDK code is never executed by staging.
  const derivedOriginal = Buffer.from(text.slice(0, begin) + JSON.stringify(derivedWorker) + text.slice(end + 1));
  // Bypass the product's 60-message log cap only for this diagnostic, before its callback.
  // Existing benchmark captures these same diagnostic events; product UI ignores missing sessionId.
  const wrapper = `// Bounded demand-only diagnostic; never a timing candidate.\n`
    + `import * as SDK from './demand-sdk-original.mjs';\nexport * from './demand-sdk-original.mjs';\n`
    + `export function createKernel(options={}) {\n`
    + ` const prior=options.log;let messages=0;\n`
    + ` return SDK.createKernel({...options,log(message){\n`
    + `  if(typeof message==='string'&&message.startsWith('[performance-demand] ')){\n`
    + `   if(++messages>514||message.length>=600)throw Error('Demand log bound exceeded.');\n`
    + `   window.dispatchEvent(new CustomEvent('try-playwright:diagnostic',{detail:{version:1,phase:'runtime-log',at:new Date().toISOString(),data:{message,demandProbe:true}}}));\n`
    + `  } else prior?.(message);\n } });\n}\n`;
  const before = await inventory(source);
  await fs.mkdir(destination);
  await fs.cp(source, path.join(destination, 'sdk'), {recursive: true, errorOnExist: true});
  await fs.writeFile(path.join(destination, 'sdk/demand-sdk-original.mjs'), derivedOriginal, {flag: 'wx'});
  await fs.writeFile(path.join(destination, 'sdk/web.mjs'), wrapper);
  const after = await inventory(path.join(destination, 'sdk'));
  must(Object.entries(before).every(([name, pin]) => name === 'web.mjs'
    || after[name]?.sha256 === pin.sha256), 'Unrelated kernel/CPU/SDK asset changed.');
  const manifest = {kind: 'prepared-bounded-worker-demand-diagnostic-v1', options,
    sourceWebSha256: sourceWebSha, sourceWorkerSha256: sha(worker),
    derivedWorkerSha256: sha(derivedWorker), derivedOriginalSha256: sha(derivedOriginal),
    entrySha256: sha(wrapper), sourceAssets: before, derivedAssets: after,
    stagerSha256: sha(await fs.readFile(fileURLToPath(import.meta.url))),
    browserOrGuestLaunches: 0,
    diagnosticOnly: true,
    semantics: 'Cumulative 256KiB union at actual HttpBase.read entry; repeated/retry calls included in counters. No preload helper present. Not file bytes or exact phase-boundary state.',
    logRouting: 'Dedicated bounded SDK wrapper dispatches captured runtime-log events before product 60-log cap; missing sessionId keeps these out of product UI store.',
    timerLifecycle: 'Worker-owned 200ms dirty timer; worker termination clears it. Drain at least1s after Run before closure.',
  };
  await fs.writeFile(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const {values} = parseArgs({strict: true, options: {sdk: {type: 'string'}, out: {type: 'string'}}});
  must(values.sdk && values.out, 'Supply --sdk and new --out.');
  const manifest = await stageDemandProbe({sdkRoot: values.sdk, out: values.out});
  console.log(JSON.stringify({out: path.resolve(values.out), entrySha256: manifest.entrySha256,
    derivedOriginalSha256: manifest.derivedOriginalSha256, options: manifest.options}));
}
