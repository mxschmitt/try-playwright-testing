/** Build-only opt-in performance profiles. Stock staging remains owned by stage.mjs. */
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {stageSelectivePreload, validateHotPlan} from '../../scripts/performance/preload-extension.mjs';
import {validateStockCacheDescriptor} from '../../scripts/performance/cache-extension.mjs';

const sdkVersion = '0.3.0-261211-8c60aa6';
const imageSha256 = 'cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651';
const imageBytes = 213225472;
const taskPlanSha256 = '6fdfcc90e973b4aa96129880d27022f53ddc624dfad08b5f05d83344e3551b6d';
const derivedWebSha256 = '00bedb609d5fa205e45524287d4b33ddaa031acf81fa93353d2a4637980d7d4b';
const cacheDescriptorSha256 = '9904931fffc1f34ef6c78aed16733977961faa84e273de9c85efae71ed8c9210';
const cacheAdapterSha256 = 'e592e0a4c77e7ba1abc3ba11c4dfdd8b9fd6f02fc47f24d719c36cbbd0c65136';
const sdkPins = Object.freeze({
  "_chunks/cli-imports.mjs": {
    "bytes": 1053,
    "sha256": "36f7f2687a3ef7e3014afc0d5c010f1655a86c9b18e7292a5dc0cf26e34eb460"
  },
  "_chunks/client.mjs": {
    "bytes": 179350,
    "sha256": "c9cc231ed46a169b6a5dadf040dd5e19ecde25152bb0b09ad1ead1425c44075b"
  },
  "_chunks/core.mjs": {
    "bytes": 1108248,
    "sha256": "89964df580cfd84757be69612c7d9d0d8b7f78fd8bafb1aaad91722821071c92"
  },
  "_chunks/index.d.mts": {
    "bytes": 454354,
    "sha256": "deacadc6494423e46244d2530c1ea6f240c6d9cd10e6d0228f90e089e788228e"
  },
  "_chunks/node.mjs": {
    "bytes": 442833,
    "sha256": "c0772406cc13719aabd67fecdbd9eec5ae4a399648f44074208a7eee867deebe"
  },
  "_chunks/rolldown-runtime.mjs": {
    "bytes": 382,
    "sha256": "4b292861a6f77cc1c93684dd21d7538f51ab2bef9620069486d9869ca39f86d5"
  },
  "_chunks/vk-host.mjs": {
    "bytes": 410,
    "sha256": "31144191d1f426a40633952cde4cca66d71a5c77cc34a6741b12bc51e058561e"
  },
  "_chunks/vk-shader.mjs": {
    "bytes": 43,
    "sha256": "10fa58e384c1786282a938145f8f36b36bc9b2e70d73c48134b0c0c018afb4e7"
  },
  "cli.d.mts": {
    "bytes": 9,
    "sha256": "f4c5cf9bb78e85f15dc27180260637cf24b2a24bc39e0788783a3accc4dde614"
  },
  "cli.mjs": {
    "bytes": 44742,
    "sha256": "7962beb21c321d7a09d6124c319647a93d4a0ebd736143e9e7ad1be22b8f6c5e"
  },
  "kwvk-naga.wasm": {
    "bytes": 1478369,
    "sha256": "62e1aaeb43fcff7eb0696137816f6f3de628294565f44d89e73e672c51c0efae"
  },
  "node.d.mts": {
    "bytes": 26543,
    "sha256": "3b0e8ede5083c992bb2c84d8656c6b4d52f5b7c5e31a072b1200473b3e5e9394"
  },
  "node.mjs": {
    "bytes": 8444,
    "sha256": "d4e94f2e9900abb4d674d311e35bba963ff1beb0eb75d364b052ef12b09353f1"
  },
  "unkernel.wasm": {
    "bytes": 13346400,
    "sha256": "462be42ae29e3b0797dbb49fd55bf1a092d8b7f31c4dcd781c42038edd52d61b"
  },
  "virgl.mjs": {
    "bytes": 112812,
    "sha256": "ab244c6bbd34b22a36a3042b01acb92412d109ef7f6ca61c41abc1b2d8276115"
  },
  "virgl.wasm": {
    "bytes": 490165,
    "sha256": "8d0fa5ff9ac7c9360f82fd3d88b530e2d9510076d0d6fef0a7ff2cb344d35979"
  },
  "web.d.mts": {
    "bytes": 61298,
    "sha256": "d26833614a18e8abe03870d24e8a18ed7d2359bd2845ca10c4dba5d5dd9cbc3f"
  },
  "web.mjs": {
    "bytes": 518984,
    "sha256": "ccdec27a04d1ad6439ed2aafce2cef2943b85384b41242b6c2c3cb739185fc90"
  }
});
const must = (value, message) => { if (!value) throw Error(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const planUrl = new URL('../../results/performance/preload-task-plan.json', import.meta.url);
const adapterUrl = new URL('../../scripts/performance/cache-extension.mjs', import.meta.url);
const inside = (parent, child) => child === parent || child.startsWith(parent + path.sep);

async function present(file) {
  try { await fs.lstat(file); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function boundedFile(file, limit) {
  const before = await fs.lstat(file);
  must(before.isFile() && !before.isSymbolicLink() && before.size > 0 && before.size <= limit,
    'Expected a bounded regular source file.');
  const bytes = await fs.readFile(file), after = await fs.lstat(file);
  must(bytes.length === before.size && before.dev === after.dev && before.ino === after.ino
    && before.size === after.size && before.mtimeMs === after.mtimeMs,
  'Source file changed while reading.');
  return bytes;
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function inventory(directory) {
  const files = {};
  async function walk(relative = '') {
    for (const entry of await fs.readdir(path.join(directory, relative), {withFileTypes: true})) {
      const name = path.posix.join(relative, entry.name);
      must(!entry.isSymbolicLink(), 'SDK/assets cannot contain symlinks.');
      if (entry.isDirectory()) await walk(name);
      else {
        must(entry.isFile(), 'SDK/assets must contain only regular files.');
        const file = path.join(directory, name), stat = await fs.stat(file);
        files[name] = {bytes: stat.size, sha256: await digest(file)};
      }
    }
  }
  await walk(); return files;
}

/** Verify the final copied SDK against fixed release pins, not a later source snapshot. */
export function verifyPerformanceSdkInventory(files, prefix = 'sdk/') {
  const names = Object.keys(files).filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length));
  must(JSON.stringify(names.sort()) === JSON.stringify(Object.keys(sdkPins).sort()),
    'Final staged SDK inventory has missing or extra assets.');
  for (const [name, pin] of Object.entries(sdkPins)) {
    const staged = files[prefix + name];
    must(staged && (name === 'web.mjs'
      ? staged.sha256 === derivedWebSha256
      : staged.sha256 === pin.sha256 && staged.bytes === pin.bytes),
    'Final staged SDK differs from fixed release/derived pins.');
  }
}

/** Read and validate the public immutable plan; no private receipt is required. */
export async function readPerformancePlan() {
  const bytes = await boundedFile(planUrl, 131072);
  must(sha(bytes) === taskPlanSha256, 'Public preload plan differs from the qualified pin.');
  const plan = validateHotPlan(JSON.parse(bytes));
  must(plan.imageSha256 === imageSha256 && plan.imageBytes === imageBytes
    && plan.chunkSize === 262144 && plan.phase === 'task'
    && plan.ranges.length === 223 && plan.coveredBytes === 141819904,
  'Public preload plan does not describe the qualified task/image.');
  return plan;
}

async function readCache(cacheDir) {
  must(typeof cacheDir === 'string' && cacheDir.length > 0, 'Combined profile requires explicit cacheDir.');
  const root = await fs.realpath(cacheDir);
  const descriptorBytes = await boundedFile(path.join(root, 'descriptor.json'), 65536);
  must(sha(descriptorBytes) === cacheDescriptorSha256, 'Cache descriptor differs from the qualified pin.');
  const descriptor = validateStockCacheDescriptor(JSON.parse(descriptorBytes));
  must(descriptor.runtime.cachedDataVersionTag === 2960025426, 'Cache runtime tag differs from the qualified pin.');
  const flat = await present(path.join(root, 'coreBundle.bin'));
  const nested = await present(path.join(root, 'cache-assets'));
  must(flat !== nested, 'Use one cache layout: flat assets or cache-assets, alongside descriptor.json.');
  const assetRoot = nested ? path.join(root, 'cache-assets') : root;
  const stat = await fs.lstat(assetRoot);
  must(stat.isDirectory() && !stat.isSymbolicLink(), 'Cache assets must use a regular source directory.');
  const files = new Map();
  for (const pin of descriptor.files) {
    const bytes = await boundedFile(path.join(assetRoot, pin.name), 16 * 1024 * 1024);
    must(bytes.length === pin.bytes && sha(bytes) === pin.sha256, 'Cache asset differs from its exact pin.');
    files.set(pin.name, bytes);
  }
  const adapter = await boundedFile(adapterUrl, 65536);
  must(sha(adapter) === cacheAdapterSha256, 'Cache adapter differs from the measured source.');
  const notices = new Map();
  for (const name of ['CACHE-ASSETS.md', 'LICENSE-PLAYWRIGHT', 'NOTICE-PLAYWRIGHT', 'LICENSE-TRY-PLAYWRIGHT'])
    notices.set(name, await boundedFile(new URL(`./cache-notices/${name}`, import.meta.url), 65536));
  return {root, descriptor, descriptorBytes, files, adapter, notices};
}

function cacheEntry(descriptor) {
  return `// Optional source-guarded cache + task-preload profile; fresh Node/Chromium per Run.\n`
    + `import * as SDK from './preload/web.mjs';\nexport * from './preload/web.mjs';\n`
    + `import {wrapStockCachedKernel} from './cache-extension.mjs';\n`
    + `export const stockCacheDescriptor=Object.freeze(${JSON.stringify(descriptor)});\n`
    + `export async function createKernel(options={}) {\n`
    + ` return wrapStockCachedKernel(SDK,await SDK.createKernel(options),{assetBase:new URL('./cache-assets/',import.meta.url),signal:options.signal,descriptor:stockCacheDescriptor});\n}\n`;
}

/**
 * Validate source inputs first, then atomically publish a NEW SDK asset tree.
 * This verifies but does not copy the image: the caller owns image/notices/config.
 * No browser, guest, server, package script or SDK Node entry is executed.
 */
export async function stagePerformanceProfile({profile = 'stock', sdkDist, image, out, cacheDir} = {}) {
  must(['stock', 'task-preload', 'task-preload-cache'].includes(profile), 'Unknown performance profile.');
  if (profile === 'stock') return {sdkEntry: 'sdk/web.mjs', config: {}, manifest: {profile: 'stock', staged: false}};
  must(typeof sdkDist === 'string' && typeof image === 'string' && typeof out === 'string'
    && sdkDist && image && out, 'Opt-in profiles require explicit sdkDist, image and NEW out paths.');
  must(profile === 'task-preload-cache' || cacheDir === undefined, 'Cache input requires the combined profile.');
  must(!await present(out), 'Output already exists; use a new directory.');
  const source = await fs.realpath(sdkDist), imageFile = await fs.realpath(image), destination = path.resolve(out);
  must(!inside(source, destination) && !inside(destination, source)
    && !inside(destination, imageFile), 'Output must be separate from source SDK/image.');
  const imageStat = await fs.lstat(image);
  must(imageStat.isFile() && !imageStat.isSymbolicLink() && imageStat.size === imageBytes,
    'Performance profile requires the exact stock image byte size.');
  const metadata = JSON.parse(await boundedFile(path.join(source, '..', 'package.json'), 65536));
  must(metadata.name === 'unkernel' && metadata.version === sdkVersion, 'SDK package version differs from the pinned profile.');
  const sourceAssets = await inventory(source);
  must(JSON.stringify(Object.keys(sourceAssets).sort()) === JSON.stringify(Object.keys(sdkPins).sort())
    && Object.entries(sdkPins).every(([name, pin]) => sourceAssets[name].bytes === pin.bytes
      && sourceAssets[name].sha256 === pin.sha256), 'SDK distribution differs from the exact pinned inventory.');
  must(await digest(imageFile) === imageSha256, 'Performance profile image SHA-256 differs from the exact pin.');
  const plan = await readPerformancePlan();
  const cache = profile === 'task-preload-cache' ? await readCache(cacheDir) : undefined;
  if (cache) must(!inside(cache.root, destination) && !inside(destination, cache.root),
    'Output must be separate from cache inputs.');

  await fs.mkdir(path.dirname(destination), {recursive: true});
  const temporary = await fs.mkdtemp(path.join(path.dirname(destination), '.performance-stage-'));
  try {
    const derived = await stageSelectivePreload({sdkRoot: source,
      out: path.join(temporary, 'derived'), plan, mode: 'background', parallel: 4});
    must(derived.derivedWebSha256 === derivedWebSha256, 'Derived SDK differs from the qualified worker profile.');
    const target = path.join(temporary, 'output'); await fs.mkdir(target);
    if (cache) {
      await fs.mkdir(path.join(target, 'sdk'));
      await fs.rename(path.join(temporary, 'derived/sdk'), path.join(target, 'sdk/preload'));
      await fs.mkdir(path.join(target, 'sdk/cache-assets'));
      for (const [name, bytes] of cache.files)
        await fs.writeFile(path.join(target, 'sdk/cache-assets', name), bytes, {flag: 'wx'});
      await fs.writeFile(path.join(target, 'sdk/descriptor.json'), cache.descriptorBytes, {flag: 'wx'});
      await fs.writeFile(path.join(target, 'sdk/cache-extension.mjs'), cache.adapter, {flag: 'wx'});
      await fs.writeFile(path.join(target, 'sdk/web.mjs'), cacheEntry(cache.descriptor), {flag: 'wx'});
      for (const [name, bytes] of cache.notices)
        await fs.writeFile(path.join(target, name), bytes, {flag: 'wx'});
    } else await fs.rename(path.join(temporary, 'derived/sdk'), path.join(target, 'sdk'));
    const files = await inventory(target);
    verifyPerformanceSdkInventory(files, cache ? 'sdk/preload/' : 'sdk/');
    const performance = {profile, imageSha256, sdkVersion};
    const manifest = {kind: 'optional-browser-performance-profile-build-v1', profile, sdkVersion,
      sdkRevision: '8c60aa603a3e57e385b2abc7217702faf9a6cf81',
      imageSha256, imageBytes, taskPlanSha256, sourceAssets,
      preload: {entrySha256: derivedWebSha256, chunkSize: 262144, cacheTurns: true,
        background: true, parallel: 4, ranges: 223, coveredBytes: 141819904,
        sourceReceiptSha256: plan.receiptSha256},
      ...(cache ? {cache: {descriptorSha256: cacheDescriptorSha256, adapterSha256: cacheAdapterSha256,
        bytes: cache.descriptor.bytes, expectedTag: cache.descriptor.runtime.cachedDataVersionTag,
        sourcePins: cache.descriptor.sources, generationHashes: cache.descriptor.provenance}} : {}),
      files,
      qualification: 'Build staging only. Run real browser task/cache-acceptance/reset/cancel checks separately.',
      limits: ['Opt-in fixed-task warming set; arbitrary programs can demand other regions.',
        'Keep lazy fallback and fresh per-Run Node/Chromium lifecycle.',
        'Cache loader guards actual source/runtime and falls back when incompatible.'],
      browserOrGuestLaunches: 0};
    await fs.writeFile(path.join(target, 'performance-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', {flag: 'wx'});
    must(!await present(destination), 'Output appeared while staging; refusing to replace it.');
    await fs.rename(target, destination);
    return {sdkEntry: 'sdk/web.mjs', config: {performance}, manifest};
  } finally { await fs.rm(temporary, {recursive: true, force: true}); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const {values} = parseArgs({strict: true, options: Object.fromEntries(
    ['profile', 'sdk-dist', 'image', 'out', 'cache-dir'].map(name => [name, {type: 'string'}]))});
  const result = await stagePerformanceProfile({profile: values.profile, sdkDist: values['sdk-dist'],
    image: values.image, out: values.out, cacheDir: values['cache-dir']});
  console.log(JSON.stringify({sdkEntry: result.sdkEntry, config: result.config, manifest: result.manifest}));
}
