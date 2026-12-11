'use strict';
// Run inside each Linux ARM64 guest with the same image and Node flags.
const fs = require('node:fs');
const v8 = require('node:v8');
if (process.platform !== 'linux' || process.arch !== 'arm64')
  throw Error('This probe is for the Linux ARM64 guest.');
const auxv = fs.readFileSync('/proc/self/auxv');
if (auxv.length > 16384 || auxv.length % 16) throw Error('Unexpected auxv size.');
const capabilities = {};
for (let i = 0; i < auxv.length; i += 16) {
  const tag = auxv.readBigUInt64LE(i);
  if (!tag) break;
  if (tag === 16n || tag === 26n)
    capabilities[String(tag)] = `0x${auxv.readBigUInt64LE(i + 8).toString(16)}`;
}
console.log(JSON.stringify({
  node: process.version, v8: process.versions.v8, flags: process.execArgv,
  nodeOptions: process.env.NODE_OPTIONS ?? null,
  cachedDataVersionTag: v8.cachedDataVersionTag(), capabilities,
}));
