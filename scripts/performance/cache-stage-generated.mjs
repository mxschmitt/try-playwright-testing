import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {stockCacheDescriptor, validateStockCacheDescriptor} from './cache-extension.mjs';

const must = (condition, message) => { if (!condition) throw Error(message); };
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const defaultProgram = '26d75a80faf4049c1e0f9f2ad356084f3f544c3de4cc4654d06e42d112b73e67';
const defaultPng = '0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5';
const fingerprint = stat => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;

async function readPinnedFile(file, limit) {
  const before = await fsp.lstat(file);
  must(before.isFile() && !before.isSymbolicLink() && before.size > 0 && before.size <= limit,
    `Expected bounded regular file: ${file}`);
  const bytes = await fsp.readFile(file);
  must(bytes.length === before.size && fingerprint(await fsp.lstat(file)) === fingerprint(before),
    `Input changed while reading: ${file}`);
  return {bytes, sha256: sha256(bytes)};
}

/**
 * Package only caches actually generated and exported from the qualified guest.
 * Metadata is copied byte-for-byte; this never edits or substitutes its tag.
 * The subsequent fresh-process acceptance smoke is still mandatory.
 */
export async function stageGeneratedStockCache({
  generatedDir, generationResult, helperSourceDir, out, sdkId, sdkRevision, expectedTag,
}) {
  must(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(sdkId) && /^[0-9a-f]{40}$/.test(sdkRevision),
    'Require an explicit existing SDK ID and full source revision.');
  must(Number.isInteger(expectedTag) && expectedTag >= 0 && expectedTag <= 0xffffffff,
    'Require an explicit expected actual guest V8 tag.');
  const generated = await fsp.realpath(generatedDir);
  const resultPath = await fsp.realpath(generationResult);
  must(path.dirname(generated) === path.dirname(resultPath),
    'Generated files must be in the same retained run directory as result.json.');
  const resultInput = await readPinnedFile(resultPath, 16 * 1024 * 1024);
  const result = JSON.parse(resultInput.bytes.toString('utf8'));
  must(result.success === true && result.browserClosed === true && result.serverClosed === true
    && result.outerPidAbsent === true && result.pageErrors?.length === 0
    && result.arm?.generateCache === true && result.runs?.length === 1
    && result.runs[0].success === true && result.runs[0].png?.sha256 === defaultPng
    && result.sourceSha256 === defaultProgram && result.server?.sdkMetadata?.sourceRevision === sdkRevision,
  'Require one successful generation-only default task, exact source/PNG, SDK revision and cleanup.');
  for (const [key, file] of [
    ['controllerSha256', new URL('./benchmark.mjs', import.meta.url)],
    ['serverSha256', new URL('./server.mjs', import.meta.url)],
  ]) {
    must(result.provenance?.[key] === sha256(await fsp.readFile(file)),
      `Generation ${key} differs from the retained current controller/server.`);
  }

  const generationSdk = await fsp.realpath(result.server.sdkMetadata.path);
  const stageInput = await readPinnedFile(path.join(generationSdk, 'stage-receipt.json'), 65536);
  const stage = JSON.parse(stageInput.bytes.toString('utf8'));
  must(stage.kind === 'guest-cache-generator-static-stage-v1'
    && stage.performanceUse === false && stage.sdkId === sdkId && stage.helpers?.length === 3,
  'Generation SDK was not the expected independently staged preparation.');
  for (const [name, expected] of [
    ['web.mjs', stage.entrySha256], ['cache-generate-extension.mjs', stage.adapterSha256],
  ]) {
    const input = await readPinnedFile(path.join(generationSdk, name), 262144);
    must(input.sha256 === expected, 'Generation SDK source changed after staging.');
  }
  must(stage.stagerSha256 === sha256(await fsp.readFile(new URL('./cache-generate-stage.mjs', import.meta.url)))
    && stage.adapterSha256 === sha256(await fsp.readFile(new URL('./cache-generate-extension.mjs', import.meta.url))),
  'Generation preparer/adapter provenance differs.');

  const files = new Map();
  let generatedBytes = 0;
  for (const name of ['coreBundle.bin', 'utilsBundle.bin', 'metadata.json', 'generation-receipt.json']) {
    const input = await readPinnedFile(path.join(generated, name), name.endsWith('.bin') ? 16 * 1024 * 1024 : 65536);
    generatedBytes += input.bytes.length;
    must(generatedBytes <= 16 * 1024 * 1024 + 131072, 'Generated inputs exceed their aggregate bound.');
    files.set(name, input);
  }
  const metadata = JSON.parse(files.get('metadata.json').bytes.toString('utf8'));
  const receipt = JSON.parse(files.get('generation-receipt.json').bytes.toString('utf8'));
  const identity = metadata.identity;
  must(metadata.format === 1 && metadata.packageVersion === '1.64.1'
    && identity && Object.entries(stockCacheDescriptor.runtime)
      .filter(([key]) => key !== 'cachedDataVersionTag').every(([key, value]) => identity[key] === value)
    && identity.cachedDataVersionTag === expectedTag
    && identity.nodeOptions === '--unhandled-rejections=strict'
    && same(identity.execArgv, ['--require', '/work/cache/generate-preload.cjs']),
  'Generated metadata must contain the exact actual generation runtime and tag.');
  must(receipt.kind === 'browser-guest-stock-cache-generation-v1'
    && receipt.mode === 'after-default-task-at-process-exit'
    && Number.isInteger(receipt.pid) && receipt.pid > 0
    && same(receipt.identity, identity) && same(receipt.files, metadata.files)
    && /^0x[0-9a-f]+$/.test(receipt.capabilities?.auxv?.['16'] ?? ''),
  'Guest generation receipt or CPU capability witness differs.');
  const generator = stage.helpers.find(row => row.name === 'generate-preload.cjs');
  must(generator?.sha256 === receipt.generatorSha256
    && generator.sha256 === sha256(await fsp.readFile(new URL('./cache-generate-preload.cjs', import.meta.url))),
  'Guest did not report the exact trusted generation preloader.');
  must(metadata.files?.length === 2
    && new Set(metadata.files.map(file => file.path)).size === 2, 'Require both distinct generated bundles.');
  const sources = [];
  let cacheBytes = 0;
  for (const source of stockCacheDescriptor.sources) {
    const name = source.path.endsWith('/coreBundle.js') ? 'coreBundle.bin' : 'utilsBundle.bin';
    const pin = metadata.files.find(file => file.path === source.path);
    const input = files.get(name);
    must(pin?.name === name && pin.sha256 === source.sha256 && pin.dataBytes === input.bytes.length
      && pin.dataSha256 === input.sha256, 'Generated cache is not bound to the exact stock source and exported bytes.');
    cacheBytes += input.bytes.length;
    sources.push({...source, dataBytes: input.bytes.length});
  }
  must(receipt.totalCacheBytes === cacheBytes && cacheBytes <= 16 * 1024 * 1024,
    'Guest cache total differs.');

  const helperFiles = [];
  for (const name of ['compile.cjs', 'preload.cjs', 'spec.cjs']) {
    const pin = stockCacheDescriptor.files.find(file => file.name === name);
    const extension = path.extname(name), stem = path.basename(name, extension);
    const input = await readPinnedFile(path.join(helperSourceDir, `${stem}-${pin.sha256}${extension}`), 65536);
    must(input.bytes.length === pin.bytes && input.sha256 === pin.sha256, 'Fixed loader helper differs.');
    if (name !== 'preload.cjs') {
      const staged = stage.helpers.find(file => file.name === name);
      const witness = name === 'compile.cjs' ? receipt.compileSha256 : receipt.specSha256;
      must(staged?.bytes === pin.bytes && staged.sha256 === pin.sha256 && witness === pin.sha256,
        'Guest generation helper provenance differs.');
    }
    files.set(name, input);
    helperFiles.push({...pin});
  }
  const descriptor = {
    kind: stockCacheDescriptor.kind,
    runtime: Object.fromEntries(Object.keys(stockCacheDescriptor.runtime).map(key => [key, identity[key]])),
    files: [...helperFiles, ...['coreBundle.bin', 'utilsBundle.bin', 'metadata.json'].map(name => ({
      name, bytes: files.get(name).bytes.length, sha256: files.get(name).sha256,
    }))],
    sources,
    provenance: {sdkRevision, generationResultSha256: resultInput.sha256,
      generationStageReceiptSha256: stageInput.sha256,
      guestGenerationReceiptSha256: files.get('generation-receipt.json').sha256},
  };
  descriptor.bytes = descriptor.files.reduce((sum, file) => sum + file.bytes, 0);
  validateStockCacheDescriptor(descriptor);
  const descriptorBytes = Buffer.from(JSON.stringify(descriptor, null, 2) + '\n');
  const adapter = await fsp.readFile(new URL('./cache-extension.mjs', import.meta.url));
  const entry = `// Fresh guest-generated cache overlay. Old cache metadata is untouched.\n`
    + `import * as SDK from ${JSON.stringify(`../${sdkId}/web.mjs`)};\n`
    + `export * from ${JSON.stringify(`../${sdkId}/web.mjs`)};\n`
    + `import {wrapStockCachedKernel} from './cache-extension.mjs';\n`
    + `export const stockCacheDescriptor = Object.freeze(${JSON.stringify(descriptor)});\n`
    + `export async function createKernel(options = {}) {\n`
    + `  return wrapStockCachedKernel(SDK, await SDK.createKernel(options), {assetBase: new URL('./cache-assets/', import.meta.url), signal: options.signal, descriptor: stockCacheDescriptor});\n`
    + `}\n`;
  const destination = path.resolve(out);
  await fsp.mkdir(path.dirname(destination), {recursive: true});
  await fsp.mkdir(destination);
  await fsp.mkdir(path.join(destination, 'cache-assets'));
  for (const name of descriptor.files.map(file => file.name))
    await fsp.writeFile(path.join(destination, 'cache-assets', name), files.get(name).bytes, {flag: 'wx'});
  await fsp.writeFile(path.join(destination, 'web.mjs'), entry, {flag: 'wx'});
  await fsp.writeFile(path.join(destination, 'cache-extension.mjs'), adapter, {flag: 'wx'});
  await fsp.writeFile(path.join(destination, 'descriptor.json'), descriptorBytes, {flag: 'wx'});
  const stageReceipt = {kind: 'guest-generated-stock-cache-stage-v1', sdkId, sdkRevision, expectedTag,
    descriptor, descriptorSha256: sha256(descriptorBytes),
    entrySha256: sha256(Buffer.from(entry)), adapterSha256: sha256(adapter),
    stagerSha256: sha256(await fsp.readFile(new URL('./cache-stage-generated.mjs', import.meta.url))),
    scope: 'Actual guest-generated bytes repackaged unchanged. Fresh-process acceptance smoke is still required.'};
  await fsp.writeFile(path.join(destination, 'stage-receipt.json'), JSON.stringify(stageReceipt, null, 2) + '\n', {flag: 'wx'});
  return {...stageReceipt, path: destination};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values} = parseArgs({strict: true, options: Object.fromEntries([
    'generated-dir', 'generation-result', 'helper-source-dir', 'out', 'sdk-id', 'sdk-revision', 'expected-tag',
  ].map(name => [name, {type: 'string'}]))});
  must(Object.values(values).length === 7 && Object.values(values).every(Boolean), 'Supply every named staging argument.');
  console.log(JSON.stringify(await stageGeneratedStockCache({
    generatedDir: values['generated-dir'], generationResult: values['generation-result'],
    helperSourceDir: values['helper-source-dir'], out: values.out, sdkId: values['sdk-id'],
    sdkRevision: values['sdk-revision'], expectedTag: Number(values['expected-tag']),
  }), null, 2));
}
