import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quickReel, shootingList, captionLines, checkSources, cropRect, fps, reelCaptions, replaceCaption, sceneRanges, shotDefaults, timeline, verifyReelRelease } from '../lib/production/reel.ts';

const sample = shotDefaults(6, 1920, 1080);
test('Reels use integer frame offsets across cuts and never reach outside each video', () => {
  const end = { ...sample, start: 120, frames: 24 };
  assert.deepEqual(timeline([sample, end, sample]), {
    cuts: [{offset:0,start:0,frames:72},{offset:72,start:120,frames:24},{offset:96,start:0,frames:72}], total:168,
  });
  assert.equal(shotDefaults(1.02, 3840, 2160).frames, fps);
  assert.throws(() => shotDefaults(1, 4096, 4096));
  assert.throws(() => shotDefaults(Infinity, 720, 1280));
  for (const bad of [{start:-1}, {start:121}, {frames:23}, {frames:24.5}, {zoom:2.1}, {focus:NaN}]) {
    assert.throws(() => timeline([sample, {...end,...bad}]));
  }
  assert.throws(() => timeline([sample]));
  assert.throws(() => timeline(Array(11).fill(end)));
  assert.throws(() => timeline(Array(6).fill({...sample, frames:6*fps})));
  assert.equal(timeline(Array(10).fill(sample)).total, 720);
});

test('Portrait framing clamps to the source even with a landscape input and zoom', () => {
  assert.deepEqual(cropRect(1080,1920,sample), {left:0,top:0,width:1080,height:1920});
  for (const focus of [0,.5,1]) {
    const rect = cropRect(1920,1080,{ ...sample, focus, zoom: 1.5 });
    assert.equal(rect.width,405);
    assert.equal(rect.height,720);
    assert.equal(rect.left,Math.round((1920-405)*focus));
    assert.equal(rect.top,180);
  }
});

test('Reject empty, non-video and oversized sources and bound aggregate size', () => {
  const file={ name: 'movie.mov',type:'video/quicktime',size:48_000_000 };
  checkSources([file, {...file, type:'',name:'SHOT.MP4'}]);
  for(const bad of [{size:0},{size:48_000_001},{type:'image/jpeg'},{type:'text/plain'}]) {
    assert.throws(() => checkSources([{...file,...bad}]));
  }
  assert.throws(() => checkSources(Array(4).fill(file)));
});

test('Storyboard titles and directions stay out of explicit captions, text overflow fails closed', () => {
  const body='Manual import · Verify sources before approval.\r\n\r\n00:01\r\nWalk. Voiceover.\r\nCaption: My street.\n\nВторой кадр\nТитр: Моя улица.';
  assert.deepEqual(reelCaptions(body), ['My street.', 'Моя улица.']);
  assert.deepEqual(reelCaptions('One\n\nTwo'), ['One','Two']);
  const measure=(s:string)=>s.length * 100;
  assert.deepEqual(captionLines('one two three four',measure), ['one two','three','four']);
  assert.throws(() => captionLines('extraordinary', measure));
  assert.throws(() => captionLines('apple apple apple apple', measure));
});

test('Clean video export requires successful exact revision text, without cache or login redirects', async t => {
  const text = 'Approved';
  const fetchMock=t.mock.method(globalThis,'fetch',async () => new Response(text));
  await verifyReelRelease('/stage/export', text);
  const options = fetchMock.mock.calls[0].arguments[1] as RequestInit;
  assert.equal(options.cache,'no-store');
  assert.equal(options.redirect,'error');
  for(const res of [new Response(text,{ status:404 }),new Response('Others'), Response.json(text)]) {
    fetchMock.mock.mockImplementation(async () => res);
    await assert.rejects(verifyReelRelease('/stage/export', text));
  }
});

test('Reel board tracks edits without accumulating rounded seconds', () => {
  const clips = [64,68,59,59,80].map(frames => ({frames}));
  assert.deepEqual(sceneRanges(clips).at(-1),{start:250,end:330});
  clips[2].frames -= fps / 2;
  assert.deepEqual(sceneRanges(clips),[
    {start:0,end:64},{start:64,end:132},{start:132,end:179},{start:179,end:238},{start:238,end:318},
  ]);
  assert.deepEqual(sceneRanges([]),[]);
});
test('Editing one caption keeps shot notes, manual provenance, separators and other copy', () => {
  const marker = 'Manual import · Verify sources before approval.\r\n\r\n';
  const original = marker + 'A walk\r\n\r\nPan right\r\nCaption: Market\r\n\r\nТитр: Финал';
  const change = replaceCaption(original,1,'$1 coffee','en');
  assert.equal(change,original.replace('Market','$1 coffee'));
  assert.equal(replaceCaption(original,2,'Домой','ru'),original.replace('Финал','Домой'));
  assert.equal(replaceCaption(original,0,'Morning','en'),original.replace('A walk','Morning'));
  assert.equal(replaceCaption('Сцена 1\nКрупный план',0,'Утро','ru'),'Сцена 1\nКрупный план\nТитр: Утро');
  assert.equal(replaceCaption(original,0,'One\n\nTwo','en'),null);
  assert.equal(replaceCaption(original,0,marker.trim(),'en'),null);
  assert.equal(replaceCaption(original,10,'Other','en'),null);
  assert.equal(replaceCaption(original,0,'  ','en'),null);
});

test('mobile quick start keeps one caption per line and rejects unusable drafts', () => {
  assert.deepEqual(quickReel(' Мой ролик ', ' Раз \r\n\r\nДва '), {title:'Мой ролик',body:'Раз\n\nДва'});
  for (const lines of ['Раз','Титр: One\nTwo','one\x00\ntwo', 'a'.repeat(43)+'\nx', 'x\n'.repeat(11)]) {
    assert.throws(()=>quickReel('Title',lines));
  }
  assert.throws(()=>quickReel('  ', 'a\nb'));
});

test('manual source warnings survive edits and never count as scenes or on-screen text', () => {
  const script='Manual import · Verify sources before approval.\n\nКофе\nТитр: Утро\n\n[Unverified claim] проверить\n\nДомой\n\n[Unverified reference] https://example.test';
  assert.deepEqual(shootingList(script), [{caption:'Утро',direction:'Кофе'},{caption:'Домой',direction:''}]);
  assert.equal(replaceCaption(script,1,'Вечер','ru'),script.replace('Домой','Вечер'));
  assert.deepEqual(reelCaptions(script),['Утро','Домой']);
});
