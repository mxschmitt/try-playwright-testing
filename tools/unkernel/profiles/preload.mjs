// Build-only SDK profile. Selective reads use the actual worker image cache.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const must = (condition, message) => { if (!condition) throw Error(message); };
const expectedWebSha256 = 'ccdec27a04d1ad6439ed2aafce2cef2943b85384b41242b6c2c3cb739185fc90';
const openEnd = 'return y>_&&m.#x(_,y,h,v),m}read(e,t)';
const workerPrefix = '"/*unkernel-worker:web*/';

export function validateHotPlan(plan) {
  must(plan?.kind === 'source-bound-selective-worker-read-plan-v1'
    && ['boot', 'task'].includes(plan.phase) && [65536, 262144, 1048576].includes(plan.chunkSize),
  'Expected a bounded frozen hot plan.');
  must(/^[0-9a-f]{64}$/.test(plan.imageSha256 ?? '')
    && /^[0-9a-f]{64}$/.test(plan.receiptSha256 ?? '')
    && Number.isSafeInteger(plan.imageBytes) && plan.imageBytes > 0 && plan.imageBytes <= 2147483648,
  'Plan must pin a bounded image and source receipt.');
  must(Array.isArray(plan.ranges) && plan.ranges.length > 0 && plan.ranges.length <= 8192,
    'Expected bounded nonempty range list.');
  const seen = new Set();
  let total = 0;
  for (const range of plan.ranges) {
    must(Number.isSafeInteger(range.start) && range.start >= 0
      && Number.isSafeInteger(range.end) && range.end >= range.start && range.end < plan.imageBytes
      && range.end - range.start + 1 <= 4194304 && range.start % plan.chunkSize === 0
      && ((range.end + 1) % plan.chunkSize === 0 || range.end === plan.imageBytes - 1),
    'Plan ranges must be bounded, aligned and inside the pinned image.');
    for (let chunk = range.start / plan.chunkSize; chunk <= Math.floor(range.end / plan.chunkSize); chunk++) {
      must(!seen.has(chunk), 'Plan contains overlapping chunks.'); seen.add(chunk);
    }
    total += range.end - range.start + 1;
  }
  must(total === plan.coveredBytes && seen.size === plan.chunks, 'Plan byte/chunk accounting differs.');
  return plan;
}

// This function is serialized into the actual embedded kernel worker. Keep it self-contained.
export async function warmHttpBase(base, plan, options) {
  const start = performance.now();
  const initial = {bytes: base.stats.bytes, requests: base.stats.requests};
  const emit = value => base.log('[performance-preload] ' + JSON.stringify({version: 1,
    planPhase: plan.phase, mode: options.mode, ...value}));
  emit({phase: 'start', ranges: plan.ranges.length, coveredBytes: plan.coveredBytes,
    parallel: options.parallel, imageSha256: plan.imageSha256});
  if (base.size !== plan.imageBytes || base.chunkSize !== plan.chunkSize)
    throw Error('Selective preload image size/chunk size differs from frozen plan.');
  let cursor = 0, completed = 0, errors = 0;
  const workers = Array.from({length: options.parallel}, async () => {
    while (cursor < plan.ranges.length) {
      const range = plan.ranges[cursor++];
      try {
        const buffer = await base.read(range.start, range.end - range.start + 1);
        if (buffer.byteLength !== range.end - range.start + 1) throw Error('Warm read length differs.');
        completed++;
      } catch (error) {
        errors++;
        if (errors <= 3) emit({phase: 'read-error', message: String(error).slice(0, 240)});
      }
    }
  });
  await Promise.all(workers);
  emit({phase: 'end', success: errors === 0, completed, errors,
    elapsedMs: performance.now() - start, bytesDelta: base.stats.bytes - initial.bytes,
    requestsDelta: base.stats.requests - initial.requests});
  if (errors) throw Error('Selective preload had failed reads.');
}

async function inventory(directory) {
  const result = {};
  async function walk(relative = '') {
    for (const entry of await fs.readdir(path.join(directory, relative), {withFileTypes: true})) {
      const name = path.posix.join(relative, entry.name);
      must(!entry.isSymbolicLink(), 'SDK inventory cannot contain symlinks.');
      if (entry.isDirectory()) await walk(name);
      else { must(entry.isFile(), 'SDK inventory contains non-file entry.');
        const bytes = await fs.readFile(path.join(directory, name));
        result[name] = {bytes: bytes.length, sha256: sha(bytes)};
      }
    }
  }
  await walk(); return result;
}

export async function stageSelectivePreload({sdkRoot, out, plan, mode = 'background', parallel = 4}) {
  must(['background', 'wait'].includes(mode) && Number.isInteger(parallel)
    && parallel >= 1 && parallel <= 4, 'Use bounded parallelism 1–4 and background/wait mode.');
  validateHotPlan(plan);
  const source = await fs.realpath(sdkRoot), output = path.resolve(out);
  must(!output.startsWith(source + path.sep) && !source.startsWith(output + path.sep)
    && output !== source, 'Use a new derivative outside original SDK directory.');
  try { await fs.lstat(output); throw Error('Derivative output already exists.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const web = await fs.readFile(path.join(source, 'web.mjs'));
  must(sha(web) === expectedWebSha256, 'SDK source differs from exact pinned December 11 release.');
  const text = web.toString(), begin = text.indexOf(workerPrefix);
  must(begin > 0 && text.indexOf(workerPrefix, begin + 1) === -1, 'Expected one actual kernel worker literal.');
  let end = begin + 1;
  for (; end < text.length; end++) {
    if (text[end] === '\\') { end++; continue; }
    if (text[end] === '"') break;
  }
  const worker = JSON.parse(text.slice(begin, end + 1));
  must(worker.split(openEnd).length === 2, 'Expected one exact worker HttpBase.open seam.');
  const options = {mode, parallel};
  const invocation = `const __perfWarm=(${warmHttpBase.toString()})(m,${JSON.stringify(plan)},${JSON.stringify(options)});`;
  const waiting = mode === 'wait' ? 'await __perfWarm;' :
    '__perfWarm.catch(e=>m.log(`[performance-preload] ${JSON.stringify({phase:"failure",message:String(e).slice(0,240)})}`));';
  const replacement = `y>_&&m.#x(_,y,h,v);${invocation}${waiting}return m}read(e,t)`;
  const derivedWorker = worker.replace(openEnd, replacement);
  new vm.Script(derivedWorker); // Syntax only: never runs the SDK or worker.
  const derived = Buffer.from(text.slice(0, begin) + JSON.stringify(derivedWorker) + text.slice(end + 1));
  const before = await inventory(source);
  await fs.mkdir(output, {recursive: false});
  await fs.cp(source, path.join(output, 'sdk'), {recursive: true, errorOnExist: true});
  await fs.writeFile(path.join(output, 'sdk/web.mjs'), derived);
  const after = await inventory(path.join(output, 'sdk'));
  must(Object.keys(before).length === Object.keys(after).length
    && Object.entries(before).every(([name, pin]) => name === 'web.mjs'
      || pin.sha256 === after[name]?.sha256), 'Unrelated SDK assets changed.');
  const manifest = {kind: 'prepared-selective-worker-preload-sdk-derivative-v1',
    sourceVersion: '0.3.0-261211-8c60aa6', sourceWebSha256: expectedWebSha256,
    derivedWebSha256: sha(derived), sourceWorkerSha256: sha(worker),
    derivedWorkerSha256: sha(derivedWorker), plan, options, browserOrGuestLaunches: 0,
    sourceAssets: before, derivedAssets: after,
    changed: ['actual kernel worker HttpBase.open starts bounded own-cache read warming'],
    preserved: ['main-thread core', 'kernel Wasm', 'SMP CPUs', 'cacheTurns default',
      'readAhead implementation/default', 'all other SDK assets'],
  };
  await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
