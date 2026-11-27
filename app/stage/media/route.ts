import { stageSession } from '../../../lib/stage/session';
import { isUuid } from '../../../lib/stage/validation';

export async function GET(request:Request) {
  const query=new URL(request.url).searchParams;
  const tenant=query.get('tenant'), project=query.get('project'), asset=query.get('asset');
  if (!isUuid(tenant)||!isUuid(project)||!isUuid(asset)) return new Response(null,{status:400});
  const session=await stageSession();
  if (session.status!=='ready') return new Response(null,{status:404});
  if (process.env.CFOS_PRIVATE_MEDIA==='1') {
    const {data}=await session.client.from('private_media_uploads').select('state')
      .eq('tenant_id',tenant).eq('project_id',project).eq('id',asset).maybeSingle();
    if (data?.state==='ready') {
      const query=new URLSearchParams({tenant,project,id:asset,kind:'preview'});
      return new Response(null,{status:302,headers:{location:'/stage/private-media/file?'+query,'cache-control':'private, no-store'}});
    }
    if (data) return new Response(null,{status:404});
  }
  const [record, payload]=await Promise.all([
    session.client.from('multimedia_assets').select('mime').eq('tenant_id',tenant).eq('project_id',project).eq('id',asset).maybeSingle(),
    session.client.rpc('cfos_media_read',{p_tenant:tenant,p_project:project,p_asset:asset}),
  ]);
  if (!record.data||!payload.data) return new Response(null,{status:404});
  const bytes=Buffer.from(payload.data,'base64');
  const headers=new Headers({'content-type':record.data.mime,'cache-control':'private, no-store','x-content-type-options':'nosniff','accept-ranges':'bytes'});
  const requested=request.headers.get('range');
  const range=requested?.match(/^bytes=(\d+)-(\d*)$/u);
  if (!requested) {
    headers.set('content-length',String(bytes.length));
    return new Response(Uint8Array.from(bytes),{headers});
  }
  const start=Number(range?.[1]), end=range?.[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
  if (!range || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start>end) {
    headers.set('content-range','bytes */'+bytes.length);
    return new Response(null,{status:416,headers});
  }
  headers.set('content-range','bytes '+start+'-'+end+'/'+bytes.length);
  headers.set('content-length',String(end-start+1));
  return new Response(Uint8Array.from(bytes.subarray(start,end+1)),{status:206,headers});
}
