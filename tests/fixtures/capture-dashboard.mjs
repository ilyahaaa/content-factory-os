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
  const projectUrl = new URL((await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })).result.value);
  projectUrl.searchParams.delete('view');
  await send('Page.navigate', { url: projectUrl.href });
  await waitFor('today on mobile', async () => (await send('Runtime.evaluate', {
    expression: 'document.readyState === "complete" && document.querySelector(".today-lead")?.innerText.includes("Два маршрута домой")',
    returnByValue: true,
  })).result.value);
  const today = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(output + '/today-mobile.png', Buffer.from(today.data, 'base64'));
  await send('Runtime.evaluate', { expression: 'document.querySelector(".today-lead").click()' });
  await waitFor('the scheduled version', async () => (await send('Runtime.evaluate', {
    expression: 'document.querySelector(".copy-text a[download]") && document.body.innerText.includes("Скопировать текст")',
    returnByValue: true,
  })).result.value);
  const exported = await send('Runtime.evaluate', {
    expression: `(async () => {
      const url = new URL(document.querySelector(".copy-text a[download]").href);
      url.searchParams.delete("release");
      const valid = await fetch(url);
      url.searchParams.set("revision", "4");
      const stale = await fetch(url);
      return [valid.status, await valid.text(), stale.status, document.documentElement.scrollWidth];
    })()`, awaitPromise: true, returnByValue: true,
  });
  assert.deepEqual(exported.result.value, [200, 'Сегодня свернул с проспекта во двор.\n\nА вы часто меняете дорогу домой?', 404, 390]);
  const release = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(output + '/release-mobile.png', Buffer.from(release.data, 'base64'));
} finally {
  socket.close();
}
