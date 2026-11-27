import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { prepareMedia } from './prepare-private-media.mjs';

const tenant = process.env.MEDIA_WORKER_TENANT;
const project = process.env.MEDIA_WORKER_PROJECT;
const endpoint = process.env.MEDIA_WORKER_SUPABASE_URL;
const credential = process.env.MEDIA_WORKER_SERVICE_KEY;
const scratch = process.env.MEDIA_WORKER_TMPDIR || tmpdir();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const renderer = fileURLToPath(new URL('./render-multimedia.mjs', import.meta.url));
const url = endpoint && new URL(endpoint);
if (!uuid.test(tenant ?? '') || !uuid.test(project ?? '') || !credential || !url ||
  (url.protocol !== 'https:' && !(url.protocol==='http:' && ['127.0.0.1','localhost'].includes(url.hostname)))) {
  throw new Error('Configure a scoped private-media worker before starting.');
}
const adapter = createClient(endpoint, credential, { auth: { autoRefreshToken:false, persistSession:false },
  global: { fetch: (input, init) => fetch(input,{...init,signal:AbortSignal.timeout(18000)}) } });
const store = adapter.storage.from('cfos-private-media');
const scope = { p_tenant:tenant,p_project:project };
const storageKey = (id, name) => tenant+'/'+project+'/'+id+'/'+name;
let stopping = false;
process.once('SIGTERM',()=>{stopping=true});
process.once('SIGINT',()=>{stopping=true});

class Transport extends Error {}

async function load(path, max) {
  const { data,error } = await store.download(path);
  if (error || !data) throw new Transport();
  if (data.size > max) throw new Error('Downloaded file exceeds capacity');
  return Buffer.from(await data.arrayBuffer());
}

async function put(path, contents, type) {
  const {error}=await store.upload(path,contents,{contentType:type,upsert:true,cacheControl:'0'});
  if (error) throw new Transport();
}

async function execute(job) {
  if (!uuid.test(job.id) || !uuid.test(job.asset) || !uuid.test(job.token)) throw new Error('Invalid job identity');
  if (job.kind==='delete') {
    const {error}=await store.remove([storageKey(job.asset,'source'),storageKey(job.asset,'preview')]);
    if (error) throw new Transport();
    return {};
  }
  const dir = await mkdtemp(join(scratch,'cfos-media-'));
  try {
    const input=join(dir,'source');
    if (job.kind==='prepare') {
      const bytes=await load(storageKey(job.asset,'source'),48000000);
      if (bytes.length!==job.bytes) throw new Error('Source size changed');
      await writeFile(input,bytes);
      const output=join(dir,job.mime.startsWith('video/')?'preview.mp4':'preview.jpg');
      const info=prepareMedia(input,output,job.mime);
      await put(storageKey(job.asset,'preview'),await readFile(output),info.mime);
      return { p_width:info.width,p_height:info.height,p_seconds:info.seconds,p_mime:info.mime };
    }
    if (job.kind!=='render') throw new Error('Unknown task');
    const original=job.legacy?Buffer.from(job.legacy,'base64'):await load(storageKey(job.asset,'preview'),8000000);
    const overlay=join(dir,'overlay.png'), plan=join(dir,'plan.json'), result=join(dir,'result.mp4');
    await Promise.all([writeFile(input,original),writeFile(overlay,Buffer.from(job.overlay,'base64')),writeFile(plan,JSON.stringify(job.plan))]);
    execFileSync(process.execPath,[renderer,input,overlay,plan,result],{timeout:115000,maxBuffer:65536});
    const bytes=await readFile(result);
    if (bytes.length>12000000) throw new Error('Rendered file exceeds capacity');
    await put(storageKey(job.id,'render.mp4'),bytes,'video/mp4');
    return {};
  } finally { await rm(dir,{ recursive:true,force:true }); }
}

async function finish(job,p_error,extra) {
  const status=await adapter.rpc('cfos_media_finish',{...scope,p_job:job.id,p_token:job.token,p_error,...extra});
  if (status.error || !status.data) throw new Transport();
}

do {
  try {
    const response=await adapter.rpc('cfos_media_claim',scope);
    if (response.error) throw new Transport();
    if (response.data) {
      const job=response.data;
      let output, failure=null;
      try { output=await execute(job); }
      catch (error) {
        failure=error?.code==='ETIMEDOUT'?'timeout':error instanceof Transport?'transport':'invalid';
      }
      await finish(job,failure,output);
      process.stdout.write(job.kind+': '+(failure??'ready')+'\n');
      if (failure && process.argv.includes('--once')) process.exitCode=1;
    }
  } catch {
    process.stderr.write('Private media worker unavailable. Check its scoped connection.\n');
    process.exitCode=1;
  }
  if (stopping || process.argv.includes('--once')) break;
  await sleep(2500);
} while (!stopping);
