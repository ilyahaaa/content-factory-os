import { stageSession } from '../../../lib/stage/session';
import { isUuid } from '../../../lib/stage/validation';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const tenant = query.get('tenant');
  const project = query.get('project');
  if (!isUuid(tenant) || !isUuid(project)) return new Response(null, { status: 400 });
  const session = await stageSession();
  if (session.status !== 'ready') return new Response(null, { status: 404 });
  const { data, error } = await session.client.rpc('cfos_export_project_template', { p_tenant: tenant, p_project: project });
  if (error || !data) return new Response(null, { status: 404 });
  return Response.json(data, { headers: { 'cache-control': 'private, no-store',
    'content-disposition': 'attachment; filename="project-starter.json"' } });
}
