import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const [portFile, fixtureUrl, output] = process.argv.slice(2);
async function waitFor(stage, probe, attempts=175) {
  for (let attempt = 0; attempt < attempts; attempt++) {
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
const evaluate = async expression => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true});
  assert.ok(!exceptionDetails, exceptionDetails?.text);
  return result.value;
};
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
  assert.ok(await evaluate(`(() => {
    const style=getComputedStyle(document.querySelector('.quick-reel summary'));
    return style.color!==style.backgroundColor;
  })()`),'New Reel must be readable');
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
  await captureMonth(new URL(projectUrl));
  await captureStarter(projectUrl);
  if (process.argv[5]) {
    await capturePress(process.argv[5]);
    await captureReel(projectUrl, process.argv[5]);
  }
} finally {
  socket.close();
}

// Use browser-selected local inputs, never a service account or a hosted media bucket.
async function captureReel(projectUrl, scratch) {
  function ffmpeg(...args) {
    return execFileSync('ffmpeg', ['-v', 'error', ...args]);
  }
  const clips = ['red', 'blue'].map(color => scratch + '/' + color + '.mp4');
  for (const [i, file] of clips.entries()) {
    ffmpeg('-f', 'lavfi', '-i', 'color=' + (i ? 'blue:s=360x640' : 'red:s=640x360') + ':r=24',
      ...(!i ? ['-f','lavfi','-i','sine=frequency=450:sample_rate=48000','-c:a','aac'] : []),
      '-t','1.25','-threads','1','-c:v','libx264',file);
  }
  projectUrl.searchParams.set('publication','40000000-0000-0000-0000-000000000003');
  await send('Page.navigate', {url:projectUrl.href});
  await waitFor('reel draft', () => evaluate('document.readyState === "complete" && !!document.querySelector(".reel")'));
  await evaluate('document.querySelector(".reel").open = true');
  const {root} = await send('DOM.getDocument');
  const {nodeId} = await send('DOM.querySelector', {nodeId:root.nodeId,selector:'.reel input[type=file]'});
  await send('DOM.setFileInputFiles', {nodeId,files:clips});
  const ready = await waitFor('two readable clips', () => evaluate(`
    document.querySelector('.reel [role=alert]')?.innerText ||
    document.querySelectorAll('.shot-card').length === 2`));
  assert.equal(ready, true);
  await evaluate(`document.querySelector('.shot-workspace').scrollIntoView()`);
  const board = await send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false });
  await writeFile(output + '/reel-board-mobile.png', Buffer.from(board.data,'base64'));
  await evaluate(`document.querySelector('.shot-card').click()`);
  await waitFor('scene controls', () => evaluate(`document.querySelectorAll('.reel-strip button').length === 2`));
  assert.equal(await evaluate(`document.querySelector('.shot-caption input').value`),'A different view.');
  await waitFor('first scene poster', () => evaluate(`!!document.querySelector('.reel-still:enabled')`));
  await evaluate(`document.querySelector('[aria-label="Сократить на полсекунды"]').click()`);
  await waitFor('minimum scene length', () => evaluate(`document.querySelector('[aria-label="Сократить на полсекунды"]').disabled`));
  assert.ok(await evaluate(`!!document.querySelector('.reel-still:enabled')`),'Trimming the end keeps the current first frame');
  await evaluate(`document.querySelector('[aria-label="Удлинить на полсекунды"]').click()`);
  await waitFor('source duration limit', () => evaluate(`document.querySelector('[aria-label="Удлинить на полсекунды"]').disabled`));
  await evaluate(`
    document.querySelector('.reel [aria-label="Переместить позже"]').click();
    document.querySelector('.reel').scrollIntoView();
  `);
  await waitFor('reordered scenes', () => evaluate(`document.querySelectorAll('.reel-strip button')[1].ariaPressed === "true"`));
  await evaluate(`document.querySelectorAll('.reel-check input').forEach(el => el.click())`);
  await waitFor('thumbnail', () => evaluate(`!document.querySelector(".reel-still small")`));
  const screenshot = await send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false });
  await writeFile(output + '/reel-mobile.png', Buffer.from(screenshot.data,'base64'));
  await evaluate(`document.querySelector('.reel .primary').click()`);
  const result = await waitFor('encoded reel', () => evaluate(`
    document.querySelector('.reel [role=alert]')?.innerText ||
    document.querySelector('.reel video')?.readyState >= 1`));
  assert.equal(result,true);
  assert.deepEqual(await evaluate(`[document.querySelector('.reel video').videoWidth,
    document.querySelector('.reel video').videoHeight,document.documentElement.scrollWidth,
    document.querySelector('.reel .primary').disabled]`), [1080,1920,390,true]);
  const data = await evaluate(`(async () => {
    const blob = await (await fetch(document.querySelector('.reel video').src)).blob();
    return new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(blob);
    });
  })()`);
  const reel = output + '/reel-draft.mp4';
  await writeFile(reel,Buffer.from(data,'base64'));
  const info = JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
    'stream=codec_name,width,height,avg_frame_rate,nb_frames,duration','-of','json',reel],{encoding:'utf8'}));
  await writeFile(output + '/reel-draft.json',JSON.stringify(info,null,2));
  const video = info.streams.find(stream => stream.codec_name === 'h264');
  assert.deepEqual([video.width,video.height,video.avg_frame_rate,Number(video.nb_frames)],[1080,1920,'24/1',60]);
  assert.ok(info.streams.some(stream => stream.codec_name === 'aac' && Math.abs(Number(stream.duration)-2.5)<.1));
  const pixel = time => ffmpeg('-ss',time,'-i',reel,'-vf','crop=4:4:540:960','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-');
  assert.ok(pixel('0.5')[2]>180 && pixel('1.8')[0]>180,'The blue clip must precede the red clip');
  const audio = ffmpeg('-i',reel,'-vn','-ac','1','-ar','8000','-f','s16le','-');
  const peak = second => {
    let value = 0;
    for (let i=second*8000; i<(second+.5)*8000; i++) value = Math.max(value,Math.abs(audio.readInt16LE(i*2)));
    return value;
  };
  assert.ok(peak(.25)<50 && peak(1.5)>400,'Sound must follow the reordered clip');
}

async function captureMonth(url) {
  url.searchParams.set('view','calendar');
  url.searchParams.set('tab','month');
  await send('Page.navigate',{url:url.href});
  await waitFor('the editable monthly plan', () => evaluate(`
    document.querySelector('.month-plan > button.primary')?.click();
    document.querySelectorAll('.month-row').length === 8
  `));
  assert.equal(await evaluate(`document.querySelector('.month-evidence summary').innerText.includes('Карусель')`),true);
  await evaluate('document.querySelector(".month-plan > button.secondary:last-child").click()');
  await waitFor('topic and opening retest',()=>evaluate('document.querySelectorAll(".story-trials button").length>=2'));
  assert.ok(await evaluate('document.querySelector(".story-trials").innerText.includes("Transport")'));
  await evaluate('document.querySelector(".story-trials").scrollIntoView()');
  await writeFile(output+'/insights-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await evaluate('document.querySelector(".story-trials button").click()');
  await waitFor('an editable recommended slot',()=>evaluate('document.querySelector(".month-row h4")?.innerText.includes("Transport")'));
  const selected = await evaluate(`
    document.querySelector('.month-plan').scrollIntoView();
    [...document.querySelectorAll('.month-row')].slice(0,2).map(row => {
      row.querySelector('input[type=checkbox]').click();
      return row.querySelector('h4').innerText;
    })
  `);
  await waitFor('two selected drafts', () => evaluate(`
    JSON.parse(document.querySelector('.month-plan [name=selection]').value).length === 2
  `));
  const shot = await send('Page.captureScreenshot',{format:'png', captureBeyondViewport:false});
  await writeFile(output + '/month-mobile.png',Buffer.from(shot.data,'base64'));
  await evaluate(`document.querySelector('.month-plan form .primary').click()`);
  await waitFor('calendar updates without reloading', () => evaluate(`
    document.querySelectorAll('#month-drafts a').length === 3 && document.querySelectorAll('.month-row').length === 6
  `));
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('#month-drafts a')].slice(0,2).map(a=>a.innerText)`),selected);
  assert.equal(await evaluate('document.documentElement.scrollWidth'),390);
  await evaluate(`document.querySelector('#month-drafts a').click()`);
  await waitFor('the planned draft', () => evaluate(`!!document.querySelector('.draft-composer [name=body]')`));
  assert.match(await evaluate(`document.querySelector('.draft-composer [name=body]').value`),/Transport/);
}

async function captureStarter(projectUrl) {
  await send('Page.navigate',{url:new URL('/stage',projectUrl).href});
  await waitFor('owner project list',()=>evaluate('document.readyState==="complete" && !!document.querySelector(".launch-project input[name=name]")'));
  await writeFile(output+'/start-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await evaluate(`document.querySelector(".launch-project input[name=name]").focus()`);
  await send('Input.insertText',{text:'Тестовая редакция'});
  assert.equal(await evaluate('document.querySelector(".launch-project input[name=name]").value'),'Тестовая редакция');
  await evaluate('document.querySelector(".launch-project button").click()');
  await waitFor('starter reel',()=>evaluate('document.querySelectorAll(".reel[open] .shot-plan li").length===5'));
  assert.deepEqual(await evaluate(`[document.querySelector(".project-switch strong").innerText,
    document.documentElement.scrollWidth,document.querySelectorAll(".reel input[type=file]").length]`),['Тестовая редакция',390,1]);
  await writeFile(output+'/shoot-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await evaluate('document.querySelector(".editorial-nav a").click()');
  await waitFor('reel shortcut',()=>evaluate('!!document.querySelector(".quick-reel")'));
  await evaluate('document.querySelector(".quick-reel summary").click();document.querySelector(".quick-reel [name=title]").focus()');
  await send('Input.insertText',{text:'Два плана'});
  await evaluate('document.querySelector(".quick-reel textarea").focus()');
  await send('Input.insertText',{text:'Утро\nНа улице'});
  await evaluate('document.querySelector(".quick-reel button").click()');
  await waitFor('two-scene draft',()=>evaluate('document.querySelectorAll(".reel[open] .shot-plan li").length===2'));
  assert.equal(await evaluate('document.querySelector(".draft-composer textarea").value'),'Утро\n\nНа улице');

  // The starter fixture simulates an installation without cfos_plan_drafts.
  const month = new URL(await evaluate('location.href'));
  month.searchParams.delete('publication');
  month.searchParams.delete('step');
  month.searchParams.set('view','calendar');
  month.searchParams.set('tab','month');
  await send('Page.navigate',{url:month.href});
  await waitFor('the starter month',()=>evaluate(`
    document.querySelector('.month-plan > button.primary')?.click();
    document.querySelectorAll('.month-row').length===8
  `));
  const selectFirst = () => evaluate('document.querySelector(".month-row input[type=checkbox]").click()');
  const save = async size => {
    await waitFor('draft selection',()=>evaluate(`
      JSON.parse(document.querySelector('.month-plan [name=selection]').value).length===${size}
    `));
    await evaluate('document.querySelector(".month-plan form .primary").click()');
  };
  await selectFirst();
  await evaluate('document.querySelectorAll(".month-row input[type=checkbox]")[1].click()');
  await save(2);
  await waitFor('no partial batch',()=>evaluate(`
    document.querySelector('.month-plan [role=alert]')?.innerText.includes('по одному') &&
      !document.querySelector('#month-drafts a')
  `));
  await selectFirst();
  await save(1);
  await waitFor('one legacy calendar entry',()=>evaluate(`
    document.querySelectorAll('#month-drafts a').length===1 && document.querySelectorAll('.month-row').length===7
  `));
  await evaluate('document.querySelector(".editorial-nav a").click()');
  await waitFor('prepared stories',()=>evaluate('!!document.querySelector(".story-packet summary")'));
  await waitFor('the editorial choices',()=>evaluate('document.querySelectorAll(".edition-hooks button").length===3'));
  await evaluate('document.querySelectorAll(".edition-hooks button")[1].click()');
  await evaluate('document.querySelectorAll(".edition-styles button")[1].click()');
  await waitFor('the chosen cover',()=>evaluate('document.querySelector(".edition canvas")?.ariaLabel?.includes("Ночь · Кто добавил кофе")'));
  await evaluate('document.querySelector(".edition").scrollIntoView()');
  assert.equal(await evaluate('document.documentElement.scrollWidth'),390);
  await writeFile(output+'/edition-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await evaluate('document.querySelector(".edition-tools button").click()');
  await waitFor('a deferred idea',()=>evaluate('document.querySelectorAll(".packet-content ol").length===7'));
  await send('Page.reload');
  await waitFor('local choices survive refresh',()=>evaluate('document.readyState==="complete" && !!document.querySelector(".edition-hidden button")'));
  await evaluate('document.querySelector(".edition-hidden button").click()');
  await waitFor('the restored choice',()=>evaluate('document.querySelector(".edition canvas")?.ariaLabel?.includes("Ночь · Кто добавил кофе")'));
  await evaluate('document.querySelector(".story-packet summary").click()');
  await waitFor('four weeks of scripts',()=>evaluate('document.querySelectorAll(".packet-content ol").length===8'));
  await evaluate('document.querySelector(".story-packet").scrollIntoView()');
  await writeFile(output+'/packet-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await evaluate('document.querySelector(".packet-content button.primary").click()');
  await waitFor('imported storyboard',()=>evaluate('document.querySelectorAll(".reel[open] .shot-plan li").length===4'));
  assert.ok(await evaluate('document.querySelector(".shot-plan li").innerText.includes("батон")'));
  assert.ok(await evaluate('document.querySelector(".shot-plan li").innerText.includes("Кто добавил кофе")'));
  assert.ok(await evaluate('document.querySelector(".cover-download summary").innerText.includes("Ночь")'));
  await evaluate('document.querySelector(".editorial-nav a").click()');
  await waitFor('no duplicates on packet reopen',()=>evaluate('document.querySelector(".story-packet")?.textContent.includes("Все названия уже есть")'));
  await send('Page.navigate',{url:month.href});
  await waitFor('the visual calendar',()=>evaluate('document.querySelectorAll(".calendar-poster canvas").length===8'));
  await evaluate('document.querySelector("#month-drafts").scrollIntoView()');
  await writeFile(output+'/calendar-covers-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
}

// Exercise the whole source-to-draft path with a local feed. No external API or hosted database.
async function capturePress(scratch){
  await evaluate('document.querySelector(".editorial-nav a").click()');
  await waitFor('source cards on Today',()=>evaluate('!!document.querySelector(".press-go")'));
  await evaluate('document.querySelector(".press-desk").open=true;document.querySelector(".press-go").click()');
  await waitFor('local press feed',()=>evaluate('document.querySelector(".press-source") || document.querySelector(".press-desk [role=alert]") ? true : false'));
  const ready=await waitFor('six playable slides',()=>evaluate(`
    document.querySelector(".press-desk [role=alert]")?.innerText ||
    document.querySelector(".press-player video")?.readyState>=1
  `),600);
  assert.equal(ready,true);
  assert.deepEqual(await evaluate(`(() => {
    const video=document.querySelector('.press-player video');
    video.pause();
    document.querySelector('.press-player').scrollIntoView();
    return [video.videoWidth,video.videoHeight,video.duration,document.documentElement.scrollWidth,
      document.querySelector('.press-plan').disabled,document.querySelector('.press-source a').href];
  })()`),[1080,1350,4,390,true,'https://www.cbr.ru/press/synthetic-example']);
  await writeFile(output+'/auto-carousel-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  const data=await evaluate(`(async()=>{
    const blob=await (await fetch(document.querySelector('.press-player a[download]').href)).blob();
    return new Promise(resolve=>{
      const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(blob);
    });
  })()`);
  const zip=Buffer.from(data,'base64');
  const {unzipSync}=await import('fflate');
  const files=unzipSync(zip);
  assert.equal(Object.keys(files).length,13);
  assert.match(new TextDecoder().decode(files['draft.txt']),/учебном примере/);
  for(let i=1;i<=6;i++){
    const name='draft-0'+i;
    const png=Buffer.from(files[name+'.png']);
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1080,1350]);
    const file=scratch+'/'+name+'.mp4';
    await writeFile(file,files[name+'.mp4']);
    const info=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_entries',
      'stream=codec_name,width,height,avg_frame_rate,nb_read_frames,duration','-of','json',file],
      {encoding:'utf8'}));
    const [video]=info.streams;
    assert.deepEqual([video.codec_name,video.width,video.height,video.avg_frame_rate,Number(video.nb_read_frames)],
      ['h264',1080,1350,'24/1',96]);
  }
  await writeFile(output+'/auto-carousel.zip',zip);
  await evaluate('document.querySelector(".press-inner > .press-check input").click()');
  await waitFor('confirmation',()=>evaluate('!!document.querySelector(".press-plan:enabled")'));
  await evaluate('document.querySelector(".press-plan").click()');
  await waitFor('a saved draft',()=>evaluate('!!document.querySelector(".press-open")'));
  await evaluate('document.querySelector(".press-open").click()');
  await waitFor('reopen video plan',()=>evaluate('document.querySelector(".press-desk summary")?.innerText.includes("по источнику")'));
}
