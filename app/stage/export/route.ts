import { stageSession } from '../../../lib/stage/session';
import { isUuid } from '../../../lib/stage/validation';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const tenant = query.get('tenant');
  const project = query.get('project');
  const publication = query.get('publication');
  const revision = query.get('revision') ?? '';
  if (!isUuid(tenant) || !isUuid(project) || !isUuid(publication) ||
      !/^[1-9]\d{0,9}$/.test(revision) || Number(revision) > 2147483647) return new Response(null, { status: 400 });
  const session = await stageSession();
  if (session.status !== 'ready') return new Response(null, { status: 404 });
  const plain = query.get('as') === 'txt';
  const launch = plain || query.get('release') === '1';
  const { data, error } = await session.client.rpc(launch ? 'cfos_strategy_launch_export' : 'cfos_approved_export', {
    p_tenant: tenant, p_project: project, p_publication: publication, p_revision: Number(revision),
  });
  if (error || !data) return new Response(null, { status: 404 });
  if (plain) {
    if (data.tenant !== tenant || data.project !== project || data.publication !== publication ||
        typeof data.body !== 'string' || !data.body.trim()) return new Response(null, { status: 404 });
    return new Response(data.body, { headers: {
      'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
      'content-disposition': `attachment; filename="publication-${publication}-v${revision}.txt"`,
    } });
  }
  return Response.json(data, { headers: {
    'cache-control': 'private, no-store',
    'content-disposition': 'attachment; filename="approved-publication.json"',
  } });
}
