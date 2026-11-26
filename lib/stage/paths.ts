export type ProjectView = 'drafts' | 'visual' | 'storytelling' | 'strategy' | 'inbox' | 'queue' | 'calendar' | 'diagnostics';

export function stagePath(tenant?: string, project?: string, publication?: string, view: ProjectView = 'drafts') {
  const params = new URLSearchParams();
  if (tenant) params.set('org', tenant);
  if (project) params.set('project', project);
  if (publication) params.set('publication', publication);
  if (view !== 'drafts') params.set('view', view);
  return params.size ? `/stage?${params}` : '/stage';
}
