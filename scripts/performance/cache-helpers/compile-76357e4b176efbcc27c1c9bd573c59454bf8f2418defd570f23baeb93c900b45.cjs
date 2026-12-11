'use strict';
const Module = require('node:module');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto');
const v8 = require('node:v8');
const spec = require('./spec.cjs');
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

function runtimeIdentity() {
  return {
    node: process.versions.node, v8: process.versions.v8,
    arch: process.arch, platform: process.platform,
    cachedDataVersionTag: v8.cachedDataVersionTag(),
    wrapperSha256: sha256(Module.wrapper.join('')),
    execArgv: process.execArgv, nodeOptions: process.env.NODE_OPTIONS ?? null,
  };
}

function supported() {
  return process.versions.node === spec.nodeVersion
    && process.arch === spec.architecture && process.platform === 'linux'
    && vm.constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER !== undefined;
}

function makeScript(content, filename, cachedData) {
  return new vm.Script(Module.wrap(content), {
    filename,
    importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
    ...(cachedData ? { cachedData } : {}),
  });
}

function evaluate(script, module, filename) {
  const compiled = script.runInThisContext();
  // module.require keeps the actual parent/child graph. createRequire supplies
  // the normal resolve/main/cache/extensions properties for this fixed path.
  const properties = Module.createRequire(filename);
  const requireForModule = function require(name) { return module.require(name); };
  Object.assign(requireForModule, properties);
  return Reflect.apply(compiled, module.exports, [
    module.exports, requireForModule, module, filename, path.dirname(filename),
  ]);
}

module.exports = { runtimeIdentity, supported, makeScript, evaluate, sha256 };
