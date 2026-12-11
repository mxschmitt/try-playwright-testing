// Manual, loopback-only viewer for a previously prepared benchmark arm.
import fs from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {startPerformanceServer} from './server.mjs';

const {values} = parseArgs({strict: true, options: {
  config: {type: 'string'}, arm: {type: 'string'}, port: {type: 'string', default: '8123'},
}});
if (!values.config || !values.arm) throw Error('Supply --config CONFIG.json --arm PREPARED_ARM_ID [--port PORT].');
const config = JSON.parse(await fs.readFile(values.config, 'utf8'));
const arm = config.arms.find(entry => entry.id === values.arm);
if (!arm) throw Error('Unknown prepared arm.');
const port = Number(values.port);
const server = await startPerformanceServer({
  distRoot: arm.distRoot ?? config.distRoot, sdks: config.sdks, images: config.images,
  nativeIsolation: arm.nativeIsolation ?? true, port,
});
try {
  if (arm.contentEncoding === 'gzip') await server.prepareCompression();
  const metadata = server.setVariant(arm, {browserClosed: true});
  console.log(JSON.stringify({url: server.url, arm: metadata,
    note: 'Loopback only. Manual inspection is not a timed benchmark. Stop with Ctrl+C.'}, null, 2));
} catch (error) {
  await server.stop();
  throw error;
}
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await server.stop();
  });
