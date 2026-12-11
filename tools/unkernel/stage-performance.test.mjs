import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {watch} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {stagePerformanceProfile, readPerformancePlan, verifyPerformanceSdkInventory} from './stage-performance.mjs';

const temporary = async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'unkernel-performance-test-'));
  t.after(() => fs.rm(root, {recursive: true, force: true})); return root;
};
const exists = async file => { try { await fs.lstat(file); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; } };
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('standard is the default and does not resolve or write optional inputs', async () => {
  const result = await stagePerformanceProfile();
  assert.deepEqual(result, {sdkEntry: 'sdk/web.mjs', config: {}, manifest: {profile: 'standard', staged: false}});
});

test('the public task plan retains the qualified image, source and bounds', async () => {
  const plan = await readPerformancePlan();
  assert.equal(plan.ranges.length, 223); assert.equal(plan.chunks, 541);
  assert.equal(plan.coveredBytes, 141819904); assert.equal(plan.imageBytes, 213225472);
  assert.equal(plan.receiptSha256, 'c211806208f09842bba85a95d44ee0d20e068947c35425f4efdebc3dddd3f4da');
  plan.ranges.length = 0;
  assert.equal((await readPerformancePlan()).ranges.length, 223);
});

test('unknown/implicit inputs and a cache on plain profile fail before output', async t => {
  const root = await temporary(t), out = path.join(root, 'out');
  await assert.rejects(stagePerformanceProfile({profile: 'fast'}), /Unknown performance profile/);
  await assert.rejects(stagePerformanceProfile({profile: 'task-preload', out}), /explicit/);
  await assert.rejects(stagePerformanceProfile({profile: 'task-preload', sdkDist: root,
    image: 'unused', out, cacheDir: root}), /combined profile/);
  assert.equal(await exists(out), false);
});

test('existing outputs are preserved even if source inputs are invalid', async t => {
  const root = await temporary(t), out = path.join(root, 'out');
  await fs.mkdir(out); await fs.writeFile(path.join(out, 'keep'), 'original');
  await assert.rejects(stagePerformanceProfile({profile: 'task-preload', sdkDist: 'missing',
    image: 'missing', out}), /already exists/);
  assert.equal(await fs.readFile(path.join(out, 'keep'), 'utf8'), 'original');
});

test('wrong image/source version and SDK bytes cannot create a profile tree', async t => {
  const root = await temporary(t), sdkDist = path.join(root, 'dist'), image = path.join(root, 'image');
  await fs.mkdir(sdkDist); await fs.writeFile(path.join(sdkDist, 'web.mjs'), 'not the pinned SDK');
  await fs.writeFile(image, 'small');
  const out = path.join(root, 'out');
  await assert.rejects(stagePerformanceProfile({profile: 'task-preload', sdkDist, image, out}), /image byte size/);
  const handle = await fs.open(image, 'r+'); await handle.truncate(213225472); await handle.close();
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({name: 'unkernel', version: 'wrong'}));
  await assert.rejects(stagePerformanceProfile({profile: 'task-preload', sdkDist, image, out}), /package version/);
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({name: 'unkernel', version: '0.3.0-261211-8c60aa6'}));
  await assert.rejects(stagePerformanceProfile({profile: 'task-preload', sdkDist, image, out}), /pinned inventory/);
  assert.equal(await exists(out), false);
  assert.equal(await fs.readFile(path.join(sdkDist, 'web.mjs'), 'utf8'), 'not the pinned SDK');
  assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith('.performance-stage-')), []);
});

const sdkDist = process.env.UNKERNEL_PERFORMANCE_SDK_DIST;
const image = process.env.UNKERNEL_PERFORMANCE_IMAGE;
const cacheDir = process.env.UNKERNEL_PERFORMANCE_CACHE_DIR;
const artifactSkip = sdkDist && image ? false : 'Set explicit pinned SDK/image paths to run offline artifact staging.';

test('real pinned plain profile is reproducible and contains only public relative provenance',
  {skip: artifactSkip}, async t => {
    const root = await temporary(t), out = path.join(root, 'plain');
    const result = await stagePerformanceProfile({profile: 'task-preload', sdkDist, image, out});
    assert.equal(result.sdkEntry, 'sdk/web.mjs'); assert.equal(result.config.performance.profile, 'task-preload');
    const web = await fs.readFile(path.join(out, 'sdk/web.mjs'));
    assert.equal(digest(web), '00bedb609d5fa205e45524287d4b33ddaa031acf81fa93353d2a4637980d7d4b');
    const manifest = JSON.parse(await fs.readFile(path.join(out, 'performance-manifest.json')));
    assert.deepEqual(manifest, result.manifest);
    assert.equal(manifest.browserOrGuestLaunches, 0); assert.equal(manifest.preload.cacheTurns, true);
    assert(!JSON.stringify(manifest).includes(sdkDist)); assert(!JSON.stringify(manifest).includes(root));
    assert(!JSON.stringify(manifest).includes(image));
    assert(Object.keys(manifest.files).every(name => !path.isAbsolute(name) && !name.includes('..')));
    verifyPerformanceSdkInventory(manifest.files);
    const modified = structuredClone(manifest.files);
    modified['sdk/unkernel.wasm'].sha256 = '0'.repeat(64);
    assert.throws(() => verifyPerformanceSdkInventory(modified), /fixed release/);
    assert.throws(() => verifyPerformanceSdkInventory({...manifest.files,
      'sdk/unexpected.mjs': {bytes: 1, sha256: '0'.repeat(64)}}), /extra assets/);
    assert.equal(await exists(path.join(out, 'chromium.erofs')), false);
    assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith('.performance-stage-')), []);
  });

test('real staging preserves a concurrently created output and removes its private temporary tree',
  {skip: artifactSkip}, async t => {
    const root = await temporary(t), out = path.join(root, 'raced-output');
    let operation;
    const watcher = watch(root, (_, name) => {
      if (!String(name).startsWith('.performance-stage-') || operation) return;
      operation = fs.mkdir(out).then(() => fs.writeFile(path.join(out, 'keep'), 'concurrent owner'));
    });
    t.after(() => watcher.close());
    await assert.rejects(stagePerformanceProfile({profile: 'task-preload', sdkDist, image, out}), /appeared while staging/);
    await operation;
    assert.equal(await fs.readFile(path.join(out, 'keep'), 'utf8'), 'concurrent owner');
    assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith('.performance-stage-')), []);
  });

test('real combined profile copies exactly six pinned assets and public notices, excluding raw journals',
  {skip: artifactSkip || (!cacheDir && 'Set explicit cache input path for combined staging.')}, async t => {
    const root = await temporary(t), flat = path.join(root, 'cache-input'), out = path.join(root, 'combined');
    await fs.mkdir(flat);
    const descriptorBytes = await fs.readFile(path.join(cacheDir, 'descriptor.json'));
    const descriptor = JSON.parse(descriptorBytes);
    await fs.writeFile(path.join(flat, 'descriptor.json'), descriptorBytes);
    const nested = await exists(path.join(cacheDir, 'cache-assets'));
    for (const pin of descriptor.files)
      await fs.copyFile(path.join(cacheDir, ...(nested ? ['cache-assets'] : []), pin.name), path.join(flat, pin.name));
    await fs.writeFile(path.join(flat, 'private-raw-journal.json'), 'PRIVATE CANARY - never publish');
    const result = await stagePerformanceProfile({profile: 'task-preload-cache', sdkDist, image, out, cacheDir: flat});
    assert.equal(result.config.performance.profile, 'task-preload-cache');
    assert.deepEqual((await fs.readdir(path.join(out, 'sdk/cache-assets'))).sort(), descriptor.files.map(pin => pin.name).sort());
    for (const pin of descriptor.files) {
      const bytes = await fs.readFile(path.join(out, 'sdk/cache-assets', pin.name));
      assert.equal(bytes.length, pin.bytes); assert.equal(digest(bytes), pin.sha256);
    }
    assert.equal(digest(await fs.readFile(path.join(out, 'sdk/descriptor.json'))),
      '9904931fffc1f34ef6c78aed16733977961faa84e273de9c85efae71ed8c9210');
    assert.equal(digest(await fs.readFile(path.join(out, 'sdk/preload/web.mjs'))),
      '00bedb609d5fa205e45524287d4b33ddaa031acf81fa93353d2a4637980d7d4b');
    const entry = await fs.readFile(path.join(out, 'sdk/web.mjs'), 'utf8');
    assert(entry.includes("from './preload/web.mjs'")); assert(entry.includes("'./cache-assets/'"));
    assert.equal(await exists(path.join(out, 'private-raw-journal.json')), false);
    assert.equal(await exists(path.join(out, 'sdk/cache-assets/private-raw-journal.json')), false);
    assert(!JSON.stringify(result.manifest).includes('PRIVATE CANARY'));
    for (const name of ['CACHE-ASSETS.md', 'LICENSE-PLAYWRIGHT', 'NOTICE-PLAYWRIGHT', 'LICENSE-TRY-PLAYWRIGHT'])
      assert((await fs.readFile(path.join(out, name))).length > 0);
    assert(!Object.keys(result.manifest.files).some(name => name.includes('stage-receipt') || name.includes('generation-receipt')));
  });
