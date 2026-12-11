'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const spec = require('./spec.cjs');
const compiler = require('./compile.cjs');
const identity = compiler.runtimeIdentity();
const loads = [];
let metadata;
let available = false;
try {
  const metadataPath = path.join(spec.cacheDir, 'metadata.json');
  const stat = fs.statSync(metadataPath);
  if (!stat.isFile() || stat.size > 65536) throw new Error('Cache metadata is absent or too large.');
  metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  const fields = ['node', 'v8', 'arch', 'platform', 'cachedDataVersionTag', 'wrapperSha256'];
  if (!compiler.supported() || metadata.format !== spec.format || metadata.packageVersion !== spec.packageVersion
    || !fields.every(field => metadata.identity?.[field] === identity[field])
    || !Array.isArray(metadata.files) || metadata.files.length !== spec.files.length)
    throw new Error('Cache runtime identity differs.');
  available = true;
} catch (error) {
  loads.push({ status: 'disabled', error: String(error) });
}
const original = Module.prototype._compile;
if (available) Module.prototype._compile = function (content, filename, format) {
  const file = spec.files.find(file => file.path === filename);
  if (!file) return original.call(this, content, filename, format);
  const timing = performance.now();
  let script, row;
  try {
    const entry = metadata.files.find(entry => entry.path === filename);
    if (format === 'module' || compiler.sha256(Buffer.from(content)) !== file.sha256
      || entry?.sha256 !== file.sha256 || entry?.name !== file.name
      || !Number.isSafeInteger(entry.dataBytes) || entry.dataBytes < 1 || entry.dataBytes > spec.maxDataBytes)
      throw new Error('Pinned source or cache entry differs.');
    const cachePath = path.join(spec.cacheDir, file.name);
    const stat = fs.statSync(cachePath);
    if (!stat.isFile() || stat.size !== entry.dataBytes) throw new Error('Cached bytecode size differs.');
    const data = fs.readFileSync(cachePath);
    if (compiler.sha256(data) !== entry.dataSha256) throw new Error('Cached bytecode hash differs.');
    const readMs = performance.now() - timing;
    script = compiler.makeScript(content, filename, data);
    if (script.cachedDataRejected) throw new Error('V8 rejected the cached data.');
    row = { file: filename, status: 'accepted', dataBytes: data.length,
      readAndGuardMs: readMs, compileMs: performance.now() - timing - readMs };
  } catch (error) {
    loads.push({ file: filename, status: 'fallback', error: String(error) });
    return original.call(this, content, filename, format);
  }
  // Errors from actual bundle evaluation retain the original propagation;
  // evaluating twice after an exception would alter package behavior.
  loads.push(row);
  const evaluated = performance.now();
  try { return compiler.evaluate(script, this, filename); }
  finally { row.evaluateMs = performance.now() - evaluated; }
};
process.on('exit', () => {
  console.log(JSON.stringify({ kind: 'pw-cached-data-stats', identity, available, loads }));
});
