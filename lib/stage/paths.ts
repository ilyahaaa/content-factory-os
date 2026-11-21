export function stagePath(tenant?: string, project?: string, publication?: string) {
  const params = new URLSearchParams();
  if (tenant) params.set('org', tenant);
  if (project) params.set('project', project);
  if (publication) params.set('publication', publication);
  return params.size ? `/stage?${params}` : '/stage';
}
