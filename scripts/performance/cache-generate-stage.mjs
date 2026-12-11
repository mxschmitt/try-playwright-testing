import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {stockCacheDescriptor} from './cache-extension.mjs';

const must = (condition, message) => { if (!condition) throw Error(message); };
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

export async function stageCacheGenerator({sourceDir, out, sdkId}) {
  must(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(sdkId), 'Supply the existing original SDK ID.');
  const helpers = {};
  for (const name of ['compile.cjs', 'spec.cjs']) {
    const pin = stockCacheDescriptor.files.find(row => row.name === name);
    const extension = path.extname(name), stem = path.basename(name, extension);
    const file = path.join(sourceDir, `${stem}-${pin.sha256}${extension}`);
    const before = await fsp.lstat(file);
    must(before.isFile() && !before.isSymbolicLink() && before.size === pin.bytes, `Invalid helper: ${name}`);
    const bytes = await fsp.readFile(file), after = await fsp.lstat(file);
    must(before.dev === after.dev && before.ino === after.ino && before.mtimeMs === after.mtimeMs
      && bytes.length === pin.bytes && sha256(bytes) === pin.sha256, `Helper changed or differs: ${name}`);
    helpers[name] = bytes.toString('utf8');
  }
  helpers['generate-preload.cjs'] = await fsp.readFile(new URL('./cache-generate-preload.cjs', import.meta.url), 'utf8');
  const adapter = await fsp.readFile(new URL('./cache-generate-extension.mjs', import.meta.url));
  const entry = `// Trusted guest cache generation only; excluded from performance.\n`
    + `import * as SDK from ${JSON.stringify(`../${sdkId}/web.mjs`)};\n`
    + `export * from ${JSON.stringify(`../${sdkId}/web.mjs`)};\n`
    + `import {wrapCacheGenerationKernel} from './cache-generate-extension.mjs';\n`
    + `const helpers = ${JSON.stringify(helpers)};\n`
    + `export async function createKernel(options = {}) {\n`
    + `  return wrapCacheGenerationKernel(SDK, await SDK.createKernel(options), helpers);\n`
    + `}\n`;
  const destination = path.resolve(out);
  await fsp.mkdir(path.dirname(destination), {recursive: true});
  await fsp.mkdir(destination); // Refuse overwrite, including any earlier failed attempt.
  await fsp.writeFile(path.join(destination, 'web.mjs'), entry, {flag: 'wx'});
  await fsp.writeFile(path.join(destination, 'cache-generate-extension.mjs'), adapter, {flag: 'wx'});
  const receipt = {
    kind: 'guest-cache-generator-static-stage-v1', sdkId, performanceUse: false,
    entrySha256: sha256(Buffer.from(entry)), adapterSha256: sha256(adapter),
    stagerSha256: sha256(await fsp.readFile(new URL('./cache-generate-stage.mjs', import.meta.url))),
    helpers: Object.entries(helpers).map(([name, text]) => ({
      name, bytes: Buffer.byteLength(text), sha256: sha256(Buffer.from(text)),
    })),
    scope: 'Static preparation only; run one exact default task, then export window.__cacheGeneration before closing the browser.',
  };
  await fsp.writeFile(path.join(destination, 'stage-receipt.json'), JSON.stringify(receipt, null, 2) + '\n', {flag: 'wx'});
  return {...receipt, path: destination};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values} = parseArgs({strict: true, options: {
    'source-dir': {type: 'string'}, out: {type: 'string'}, 'sdk-id': {type: 'string'},
  }});
  must(values['source-dir'] && values.out && values['sdk-id'], 'Supply --source-dir RETAINED_DIRECTORY --out NEW_DIRECTORY --sdk-id ORIGINAL_ID.');
  console.log(JSON.stringify(await stageCacheGenerator({
    sourceDir: values['source-dir'], out: values.out, sdkId: values['sdk-id'],
  }), null, 2));
}
