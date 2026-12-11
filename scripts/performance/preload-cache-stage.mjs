// Explicit composition of two already-staged, independently pinned experiments.
// This does not regenerate cached data or waive the original generation checks.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {validateStockCacheDescriptor} from './cache-extension.mjs';

const must = (condition, message) => { if (!condition) throw Error(message); };
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const descriptorSha = '9904931fffc1f34ef6c78aed16733977961faa84e273de9c85efae71ed8c9210';
const preloadWebSha = '00bedb609d5fa205e45524287d4b33ddaa031acf81fa93353d2a4637980d7d4b';

async function readFile(file, limit = 64 * 1024 * 1024) {
  const stat = await fs.lstat(file);
  must(stat.isFile() && !stat.isSymbolicLink() && stat.size <= limit, 'Expected bounded regular pinned file.');
  const bytes = await fs.readFile(file);
  must(bytes.length === stat.size, 'Source length changed while reading.');
  return bytes;
}

export async function stagePreloadCache({cacheRoot, preloadRoot, out, sdkId}) {
  must(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(sdkId), 'Require explicit registered preload SDK id.');
  const cache = await fs.realpath(cacheRoot), preload = await fs.realpath(preloadRoot);
  const stageBytes = await readFile(path.join(cache, 'stage-receipt.json'), 65536);
  const stage = JSON.parse(stageBytes);
  const descriptorBytes = await readFile(path.join(cache, 'descriptor.json'), 65536);
  must(sha(descriptorBytes) === descriptorSha && stage.descriptorSha256 === descriptorSha,
    'Only the exact qualified current cache descriptor is admitted.');
  const descriptor = validateStockCacheDescriptor(JSON.parse(descriptorBytes));
  must(stage.kind === 'guest-generated-stock-cache-stage-v1' && stage.sdkId === 'latest'
    && stage.sdkRevision === '8c60aa603a3e57e385b2abc7217702faf9a6cf81'
    && stage.expectedTag === 2960025426 && descriptor.runtime.cachedDataVersionTag === stage.expectedTag
    && JSON.stringify(stage.descriptor) === JSON.stringify(descriptor), 'Parent cache-stage identity differs.');
  const adapter = await readFile(path.join(cache, 'cache-extension.mjs'), 65536);
  const sourceEntry = await readFile(path.join(cache, 'web.mjs'), 65536);
  must(sha(adapter) === stage.adapterSha256
    && sha(adapter) === sha(await readFile(new URL('./cache-extension.mjs', import.meta.url), 65536))
    && sha(sourceEntry) === stage.entrySha256, 'Parent adapter/entry pins differ.');
  const assets = new Map();
  for (const pin of descriptor.files) {
    const bytes = await readFile(path.join(cache, 'cache-assets', pin.name));
    must(bytes.length === pin.bytes && sha(bytes) === pin.sha256, 'Parent cached-data asset differs.');
    assets.set(pin.name, bytes);
  }
  const preloadManifestBytes = await readFile(path.join(path.dirname(preload), 'manifest.json'), 131072);
  const preloadManifest = JSON.parse(preloadManifestBytes);
  must(preloadManifest.kind === 'prepared-selective-worker-preload-sdk-derivative-v1'
    && preloadManifest.plan.phase === 'task' && preloadManifest.options.mode === 'background'
    && preloadManifest.options.parallel === 4 && preloadManifest.plan.chunkSize === 262144
    && preloadManifest.derivedWebSha256 === preloadWebSha,
  'Only the exact prepared task-background derivative is admitted.');
  for (const [name, pin] of Object.entries(preloadManifest.derivedAssets)) {
    const bytes = await readFile(path.join(preload, name));
    must(bytes.length === pin.bytes && sha(bytes) === pin.sha256, 'Prepared preload SDK asset differs.');
    if (name !== 'web.mjs') must(pin.sha256 === preloadManifest.sourceAssets[name]?.sha256,
      'Preload must preserve kernel/CPU/other assets byte-for-byte.');
  }
  must(sha(await readFile(path.join(preload, 'web.mjs'))) === preloadWebSha, 'Preload entry differs.');
  const before = '"../latest/web.mjs"', after = JSON.stringify(`../${sdkId}/web.mjs`);
  must(sourceEntry.toString().split(before).length === 3, 'Expected exactly two original SDK references.');
  const entry = Buffer.from(sourceEntry.toString().replaceAll(before, after));
  const destination = path.resolve(out);
  for (const parent of [cache, preload]) must(destination !== parent
    && !destination.startsWith(parent + path.sep) && !parent.startsWith(destination + path.sep),
  'Composition output must be separate from both input trees.');
  await fs.mkdir(destination);
  await fs.mkdir(path.join(destination, 'cache-assets'));
  for (const [name, bytes] of assets) await fs.writeFile(path.join(destination, 'cache-assets', name), bytes, {flag: 'wx'});
  await fs.writeFile(path.join(destination, 'cache-extension.mjs'), adapter, {flag: 'wx'});
  await fs.writeFile(path.join(destination, 'descriptor.json'), descriptorBytes, {flag: 'wx'});
  await fs.writeFile(path.join(destination, 'web.mjs'), entry, {flag: 'wx'});
  await fs.writeFile(path.join(destination, 'parent-cache-stage-receipt.json'), stageBytes, {flag: 'wx'});
  const composition = {kind: 'preload-and-existing-cache-composition-v1', sdkId,
    parentCacheStageReceiptSha256: sha(stageBytes), parentCacheEntrySha256: sha(sourceEntry),
    parentPreloadManifestSha256: sha(preloadManifestBytes), preloadWebSha256: preloadWebSha,
    descriptorSha256: descriptorSha, entrySha256: sha(entry), adapterSha256: sha(adapter),
    expectedTag: stage.expectedTag, unchangedCacheBytes: descriptor.bytes,
    files: descriptor.files, sourceRuntime: descriptor.runtime,
    sourceImageSha256: preloadManifest.plan.imageSha256,
    changes: ['Only two overlay import/export paths now reference the prepared task-background SDK id.'],
    preserved: ['cache metadata and bytes', 'loader/adapter', 'guest sources', 'kernel/CPU assets'],
    qualification: 'Fresh-process actual acceptance of both caches and successful preload end are still mandatory.',
    originalGenerationChecks: 'Retained as-run in parent stage; not rerun or waived by this composition.',
    browserOrGuestLaunches: 0,
  };
  await fs.writeFile(path.join(destination, 'stage-receipt.json'), JSON.stringify(composition, null, 2) + '\n', {flag: 'wx'});
  return composition;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const {values} = parseArgs({strict: true, options: Object.fromEntries(
    ['cache-root', 'preload-root', 'out', 'sdk-id'].map(name => [name, {type: 'string'}]))});
  must(Object.keys(values).length === 4 && Object.values(values).every(Boolean), 'Supply all four named staging arguments.');
  console.log(JSON.stringify(await stagePreloadCache({cacheRoot: values['cache-root'],
    preloadRoot: values['preload-root'], out: values.out, sdkId: values['sdk-id']}), null, 2));
}
