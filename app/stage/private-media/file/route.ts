import { stageSession } from '../../../../lib/stage/session';
import { isUuid } from '../../../../lib/stage/validation';
import { mediaKey, privateBucket } from '../../../../lib/production/private-media';

export async function GET(request:Request) {
  const q=new URL(request.url).searchParams;
  const tenant=q.get('tenant'),project=q.get('project'),id=q.get('id'),kind=q.get('kind');
  const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer'};
  if (process.env.CFOS_PRIVATE_MEDIA!=='1'||!isUuid(tenant)||!isUuid(project)||!isUuid(id)||
      (kind!=='preview'&&kind!=='source'&&kind!=='render.mp4')) return new Response(null,{status:404,headers});
  const session=await stageSession();
  if (session.status!=='ready') return new Response(null,{status:404,headers});
  const {data,error}=await session.client.storage.from(privateBucket)
    .createSignedUrl(mediaKey(tenant,project,id,kind),60,kind==='render.mp4'?{download:'carousel.mp4'}:undefined);
  if (!data||error) return new Response(null,{status:404,headers});
  return new Response(null,{status:302,headers:{...headers,location:data.signedUrl}});
}
