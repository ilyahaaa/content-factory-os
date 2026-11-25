import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const [portFile, fixtureUrl, output] = process.argv.slice(2);
async function waitFor(stage, probe) {
  for (let attempt = 0; attempt < 175; attempt++) {
    const value = await probe().catch(() => null);
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Synthetic dashboard timed out waiting for ${stage}.`);
}
const port = await waitFor('the DevTools port file', async () => (await readFile(portFile, 'utf8')).split('\n')[0]);
assert.match(port, /^\d+$/);
const target = await waitFor('a DevTools page target', async () =>
  (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(tab => tab.type === 'page'));
const socket = new WebSocket(target.webSocketDebuggerUrl);
const pending = new Map();
let serial = 0;
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  const call = pending.get(message.id);
  if (!call) return;
  pending.delete(message.id);
  if (message.error) call.reject(new Error(message.error.message));
  else call.resolve(message.result);
});
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++serial;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});
try {
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const navigation = await send('Page.navigate', { url: fixtureUrl });
  assert.equal(navigation.errorText, undefined, 'Synthetic dashboard navigation failed');
  await waitFor('the rendered jobs dashboard', async () => (await send('Runtime.evaluate', {
    expression: 'document.readyState === "complete" && document.body.innerText.includes("Recent jobs")',
    returnByValue: true,
  })).result.value);
  for (const [name, width, height, mobile] of [['desktop', 1280, 900, false], ['mobile', 390, 844, true]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const bytes = Buffer.from(screenshot.data, 'base64');
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height]);
    await writeFile(output + '/dashboard-' + name + '.png', bytes);
  }
} finally {
  socket.close();
}
