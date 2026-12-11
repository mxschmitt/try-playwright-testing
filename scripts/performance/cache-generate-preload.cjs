'use strict';
// Trusted preparation inside the browser guest. Never a performance sample.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const compiler = require('./compile.cjs');
const spec = require('./spec.cjs');
const identity = compiler.runtimeIdentity();
const output = '/work/cache-generated';
const maximum = 16 * 1024 * 1024;
const pinned = [
  {path: '/opt/node_modules/playwright-core/lib/coreBundle.js', name: 'coreBundle.bin',
    sha256: '829521b67ed7be90c7d6d6098ff39f2241562d47e4ad7ccab13710924a56001d'},
  {path: '/opt/node_modules/playwright-core/lib/utilsBundle.js', name: 'utilsBundle.bin',
    sha256: '75f1431ea7ee00b2b291a0a72d4fa1c07ae04d999f21a00cd03b8f454a5840fc'},
];
const must = (condition, message) => { if (!condition) throw Error(message); };
must(compiler.supported() && identity.node === '20.19.2'
  && identity.v8 === '11.3.244.8-node.38' && identity.arch === 'arm64' && identity.platform === 'linux'
  && identity.wrapperSha256 === 'c7ef4cb391930735912f25b4471d4e183028d51d00c3f8e23ac4f409e46e86b3'
  && identity.nodeOptions === '--unhandled-rejections=strict'
  && JSON.stringify(identity.execArgv) === JSON.stringify(['--require', '/work/cache/generate-preload.cjs']),
'Unexpected generator runtime or invocation.');
must(Number.isInteger(identity.cachedDataVersionTag) && identity.cachedDataVersionTag >= 0,
  'Missing actual V8 cache tag.');
must(spec.format === 1 && spec.packageVersion === '1.64.1'
  && spec.files.length === pinned.length
  && pinned.every((pin, index) => ['path', 'name', 'sha256'].every(key => spec.files[index][key] === pin[key])),
'Generator source specification differs.');
must(!fs.existsSync(output), 'Generation output must not already exist.');

const scripts = new Map();
const original = Module.prototype._compile;
Module.prototype._compile = function(content, filename, format) {
  const pin = pinned.find(row => row.path === filename);
  if (!pin) return original.call(this, content, filename, format);
  must(format !== 'module' && !scripts.has(filename)
    && compiler.sha256(Buffer.from(content)) === pin.sha256,
  'Generator requires one evaluation of each exact pinned CommonJS bundle.');
  const script = compiler.makeScript(content, filename);
  const row = {pin, script, evaluated: false};
  scripts.set(filename, row);
  // No fallback or second evaluation after a package exception.
  const result = compiler.evaluate(script, this, filename);
  row.evaluated = true;
  return result;
};

function readBounded(filename, limit) {
  const handle = fs.openSync(filename, 'r');
  try {
    const bytes = Buffer.alloc(limit + 1);
    const count = fs.readSync(handle, bytes, 0, bytes.length, 0);
    must(count <= limit, `Diagnostic file exceeds its bound: ${filename}`);
    return bytes.subarray(0, count);
  } finally { fs.closeSync(handle); }
}

function capabilities() {
  const auxv = readBounded('/proc/self/auxv', 16384);
  must(auxv.length % 16 === 0, 'Expected ARM64 auxv entries.');
  const values = {};
  for (let offset = 0; offset < auxv.length; offset += 16) {
    const tag = auxv.readBigUInt64LE(offset), value = auxv.readBigUInt64LE(offset + 8);
    if (tag === 0n) break;
    if ([6n, 16n, 26n].includes(tag)) values[String(tag)] = `0x${value.toString(16)}`;
  }
  const cpuinfo = readBounded('/proc/cpuinfo', 16384).toString('utf8');
  return {auxv: values, features: cpuinfo.match(/^Features\s*:\s*(.*)$/m)?.[1] ?? null};
}

process.on('exit', code => {
  try {
    must(code === 0 && scripts.size === pinned.length
      && pinned.every(pin => scripts.get(pin.path)?.evaluated),
    'Default program failed or did not evaluate both pinned bundles.');
    const current = compiler.runtimeIdentity();
    must(['node', 'v8', 'arch', 'platform', 'cachedDataVersionTag', 'wrapperSha256', 'nodeOptions']
      .every(key => current[key] === identity[key]), 'Runtime identity changed during generation.');
    const files = [];
    const buffers = [];
    let total = 0;
    for (const pin of pinned) {
      const data = scripts.get(pin.path).script.createCachedData();
      total += data.length;
      must(data.length > 0 && total <= maximum, 'Generated caches exceed the aggregate 16MiB bound.');
      files.push({path: pin.path, name: pin.name, sha256: pin.sha256,
        dataBytes: data.length, dataSha256: compiler.sha256(data)});
      buffers.push([pin.name, data]);
    }
    const metadata = {format: 1, packageVersion: spec.packageVersion, identity, files};
    const receipt = {
      kind: 'browser-guest-stock-cache-generation-v1', pid: process.pid,
      mode: 'after-default-task-at-process-exit', identity, capabilities: capabilities(),
      generatorSha256: compiler.sha256(fs.readFileSync(__filename)),
      compileSha256: compiler.sha256(fs.readFileSync(path.join(__dirname, 'compile.cjs'))),
      specSha256: compiler.sha256(fs.readFileSync(path.join(__dirname, 'spec.cjs'))),
      files, totalCacheBytes: total,
      scope: 'Fresh caches generated in this guest; generation is excluded from performance evidence.',
    };
    const metadataBytes = Buffer.from(JSON.stringify(metadata, null, 2) + '\n');
    const receiptBytes = Buffer.from(JSON.stringify(receipt, null, 2) + '\n');
    must(metadataBytes.length <= 65536 && receiptBytes.length <= 65536, 'Generated metadata exceeds its bound.');
    fs.mkdirSync(output, {mode: 0o700});
    for (const [name, data] of [...buffers, ['metadata.json', metadataBytes], ['generation-receipt.json', receiptBytes]])
      fs.writeFileSync(path.join(output, name), data, {flag: 'wx', mode: 0o400});
    console.log(JSON.stringify({kind: receipt.kind, success: true, identity, files,
      totalCacheBytes: total, capabilities: receipt.capabilities}));
  } catch (error) {
    process.exitCode = 1;
    console.error(JSON.stringify({kind: 'browser-guest-stock-cache-generation-v1',
      success: false, error: String(error)}));
  }
});
