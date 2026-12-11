import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {stockCacheDescriptor} from './cache-extension.mjs';

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const must = (condition, message) => { if (!condition) throw Error(message); };
const fingerprint = stat => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;

/**
 * Prepare a NEW SDK overlay. The selected original SDK must also be declared
 * to the benchmark server; no existing SDK, image or frontend is modified.
 * This preparation must finish outside any timed window.
 */
export async function stageStockCacheOverlay({sourceDir, out, sdkId}) {
  must(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(sdkId), 'Supply the existing benchmark SDK identifier.');
  const source = await fsp.realpath(sourceDir);
  const destination = path.resolve(out);
  try { await fsp.lstat(destination); throw Error('Refusing an existing overlay output.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const files = [];
  for (const pin of stockCacheDescriptor.files) {
    const extension = path.extname(pin.name), stem = path.basename(pin.name, extension);
    const file = path.join(source, `${stem}-${pin.sha256}${extension}`);
    const before = await fsp.lstat(file);
    must(before.isFile() && !before.isSymbolicLink() && before.size === pin.bytes,
      `Expected the exact retained regular file: ${pin.name}`);
    const bytes = await fsp.readFile(file);
    must(fingerprint(await fsp.lstat(file)) === fingerprint(before)
      && bytes.length === pin.bytes && sha256(bytes) === pin.sha256,
    `Retained cache file changed or differs: ${pin.name}`);
    files.push({pin, bytes});
  }
  // Nothing is written until all six retained inputs are qualified.
  await fsp.mkdir(path.dirname(destination), {recursive: true});
  await fsp.mkdir(destination);
  await fsp.mkdir(path.join(destination, 'cache-assets'));
  const adapter = await fsp.readFile(new URL('./cache-extension.mjs', import.meta.url));
  const entry = `// Benchmark-only stock cache overlay; original SDK and image remain unchanged.\n`
    + `import * as SDK from ${JSON.stringify(`../${sdkId}/web.mjs`)};\n`
    + `export * from ${JSON.stringify(`../${sdkId}/web.mjs`)};\n`
    + `import {wrapStockCachedKernel} from './cache-extension.mjs';\n`
    + `export {stockCacheDescriptor} from './cache-extension.mjs';\n`
    + `export async function createKernel(options = {}) {\n`
    + `  const kernel = await SDK.createKernel(options);\n`
    + `  return wrapStockCachedKernel(SDK, kernel, {assetBase: new URL('./cache-assets/', import.meta.url), signal: options.signal});\n`
    + `}\n`;
  await fsp.writeFile(path.join(destination, 'web.mjs'), entry, {flag: 'wx'});
  await fsp.writeFile(path.join(destination, 'cache-extension.mjs'), adapter, {flag: 'wx'});
  for (const {pin, bytes} of files)
    await fsp.writeFile(path.join(destination, 'cache-assets', pin.name), bytes, {flag: 'wx'});
  const receipt = {
    kind: 'stock-playwright-cache-overlay-stage-v1', sdkId,
    descriptor: stockCacheDescriptor, entrySha256: sha256(Buffer.from(entry)),
    adapterSha256: sha256(adapter),
    stagerSha256: sha256(await fsp.readFile(new URL('./cache-stage.mjs', import.meta.url))),
    scope: 'Static preparation only; actual guest cache acceptance and functional qualification remain required.',
  };
  await fsp.writeFile(path.join(destination, 'stage-receipt.json'), JSON.stringify(receipt, null, 2) + '\n', {flag: 'wx'});
  return {...receipt, path: destination};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values} = parseArgs({strict: true, options: {
    'source-dir': {type: 'string'}, out: {type: 'string'}, 'sdk-id': {type: 'string'},
  }});
  must(values['source-dir'] && values.out && values['sdk-id'], 'Supply --source-dir RETAINED_DIRECTORY --out NEW_DIRECTORY --sdk-id ORIGINAL_ID.');
  console.log(JSON.stringify(await stageStockCacheOverlay({
    sourceDir: values['source-dir'], out: values.out, sdkId: values['sdk-id'],
  }), null, 2));
}
