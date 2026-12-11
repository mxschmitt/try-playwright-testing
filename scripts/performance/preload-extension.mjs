// Experiment-only SDK derivative. Selective reads use the real worker HttpBase.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';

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

export function createHotPlan(receipt, rawReceipt, {phase = 'boot', chunkSize = 262144} = {}) {
  must(['boot', 'task'].includes(phase), 'Plan phase must be boot or task.');
  must([65536, 262144, 1048576].includes(chunkSize), 'Unsupported bounded chunk size.');
  must(receipt.success === true && receipt.browserClosed === true && receipt.serverClosed === true,
    'Derive only from a completed successful receipt with closure witnesses.');
  must(receipt.http?.overflow === false && receipt.http.active === 0 && receipt.http.inflight === 0
    && !receipt.eventOverflow, 'Source ledgers must be complete and closed.');
  const image = receipt.http?.metadata?.imageMetadata;
  must(/^[0-9a-f]{64}$/.test(image?.sha256 ?? '') && Number.isSafeInteger(image.bytes)
    && image.bytes > 0, 'Receipt must pin the image SHA and byte size.');
  const ready = receipt.events.find(event => event.type === 'try-playwright:warm-kernel'
    && event.detail.state === 'ready' && event.detail.completedRuns === 0);
  const end = phase === 'boot' ? ready : receipt.runs?.[0]?.events.find(event =>
    event.detail.phase === 'warm_run_end' && event.detail.data.success === true);
  const cutoff = Date.parse(end?.detail?.at);
  must(Number.isFinite(cutoff), 'Missing exact recorded phase boundary.');
  const chunks = new Set();
  let completedResponses = 0, responseBytes = 0;
  for (const row of receipt.http.rows) {
    if (row.urlClass !== 'image' || row.method !== 'GET' || row.status !== 206 || !row.complete
      || Date.parse(row.startedAt) + row.endMs > cutoff) continue;
    const match = /^bytes=(\d+)-(\d+)$/.exec(row.range ?? '');
    must(match && !row.error && row.ambiguousBodyBytes === 0, 'Unexpected completed image range.');
    const start = Number(match[1]), end = Number(match[2]);
    must(Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(end)
      && end < image.bytes && row.bodyBytes === end - start + 1, 'Inconsistent image range.');
    completedResponses++; responseBytes += row.bodyBytes;
    // First observed request order is retained; adjacent newly seen chunks coalesce below.
    for (let chunk = Math.floor(start / chunkSize); chunk <= Math.floor(end / chunkSize); chunk++)
      chunks.add(chunk);
  }
  must(chunks.size > 0 && chunks.size <= 8192, 'Empty or unbounded hot set.');
  const ranges = [];
  for (const chunk of chunks) {
    const start = chunk * chunkSize, end = Math.min(image.bytes - 1, start + chunkSize - 1);
    const previous = ranges.at(-1);
    if (previous && previous.end + 1 === start && end - previous.start + 1 <= 4194304)
      previous.end = end;
    else ranges.push({start, end});
  }
  return validateHotPlan({
    kind: 'source-bound-selective-worker-read-plan-v1', phase, chunkSize,
    imageSha256: image.sha256, imageBytes: image.bytes,
    receiptSha256: sha(rawReceipt), sourceArm: receipt.arm.id, cutoffAt: end.detail.at,
    boundary: phase === 'boot' ? 'first-Linux-ready-event' : 'first-successful-Run-end-event',
    completedResponses, responseBytes, chunks: chunks.size,
    coveredBytes: ranges.reduce((sum, range) => sum + range.end - range.start + 1, 0),
    ranges,
    limitations: [
      'Derived from one fixed offline workload; task plan is workload-specific and not generic browser demand.',
      'Completed response ranges include read-ahead, not exact useful guest/file bytes.',
      'Only valid for this exact immutable image and chunk size; controller must verify image SHA.',
      'Warming uses HttpBase.read and can trigger unchanged adaptive read-ahead; actual transfer can exceed plan.',
      'Preparation and all warm reads belong inside navigation timing; no HTTP-cache-hit assumption.',
    ],
  });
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

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const {values} = parseArgs({strict: true, options: {
    receipt: {type: 'string'}, phase: {type: 'string', default: 'boot'},
    'chunk-size': {type: 'string', default: '262144'}, 'plan-out': {type: 'string'},
    sdk: {type: 'string'}, out: {type: 'string'}, plan: {type: 'string'},
    mode: {type: 'string', default: 'background'}, parallel: {type: 'string', default: '4'},
  }});
  if (values.receipt) {
    must(values['plan-out'] && !values.plan && !values.out && !values.sdk,
      'Plan mode requires --receipt and a new --plan-out.');
    const raw = await fs.readFile(values.receipt);
    must(raw.length <= 24 * 1024 * 1024, 'Receipt exceeds bound.');
    const plan = createHotPlan(JSON.parse(raw), raw,
      {phase: values.phase, chunkSize: Number(values['chunk-size'])});
    await fs.writeFile(values['plan-out'], JSON.stringify(plan, null, 2) + '\n', {flag: 'wx'});
    console.log(JSON.stringify({phase: plan.phase, ranges: plan.ranges.length,
      coveredBytes: plan.coveredBytes, receiptSha256: plan.receiptSha256}));
  } else {
    must(values.sdk && values.out && values.plan, 'Stage mode requires --sdk --out --plan.');
    const manifest = await stageSelectivePreload({sdkRoot: values.sdk, out: values.out,
      plan: JSON.parse(await fs.readFile(values.plan)), mode: values.mode, parallel: Number(values.parallel)});
    console.log(JSON.stringify({out: path.resolve(values.out), derivedWebSha256: manifest.derivedWebSha256,
      options: manifest.options, coveredBytes: manifest.plan.coveredBytes}));
  }
}
