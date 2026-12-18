begin;

create table cfos_private.project_template_imports (
  tenant_id uuid,
  fingerprint bytea check (octet_length(fingerprint) = 32),
  project_id uuid not null,
  primary key (tenant_id, fingerprint),
  foreign key (tenant_id, project_id) references public.projects on delete restrict
);
alter table cfos_private.project_template_imports enable row level security;
revoke all on cfos_private.project_template_imports
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;

create function public.cfos_export_project_template(p_tenant uuid, p_project uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('version', 1, 'name', p.name, 'strategy', jsonb_build_object(
    'audience', b.audience, 'voice', b.voice, 'hook', b.hook, 'cta', b.cta, 'evidenceNotes', b.evidence_notes))
  from public.projects p join public.brand_configurations b on (p.tenant_id, p.id) = (b.tenant_id, b.project_id)
  where (p.tenant_id, p.id) = (p_tenant, p_project)
    and exists (select from public.memberships m where
      (m.tenant_id, m.user_id, m.role) = (p_tenant, auth.uid(), 'owner'));
$$;

create function public.cfos_import_project_template(p_tenant uuid, p_template jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  strategy jsonb := p_template->'strategy';
  project_name text := btrim(p_template->>'name');
  digest bytea;
  imported uuid;
begin
  perform cfos_private.require_role(p_tenant, array['owner']);
  if jsonb_typeof(p_template) is distinct from 'object' or octet_length(p_template::text) > 16000
    or p_template->'version' is distinct from '1'::jsonb
    or p_template - array['version', 'name', 'strategy'] <> '{}'::jsonb
    or jsonb_typeof(p_template->'name') is distinct from 'string'
    or char_length(project_name) not between 1 and 100
    or jsonb_typeof(strategy) is distinct from 'object'
    or strategy - array['audience', 'voice', 'hook', 'cta', 'evidenceNotes'] <> '{}'::jsonb then
    raise exception 'Invalid project starter template.' using errcode = '22023';
  end if;
  if exists (
    select from (values ('audience', 1, 1000), ('voice', 1, 1000), ('hook', 0, 250),
      ('cta', 0, 250), ('evidenceNotes', 0, 500)) as fields(key, minimum, maximum)
    where jsonb_typeof(strategy->key) is distinct from 'string'
      or char_length(btrim(strategy->>key)) not between minimum and maximum
  ) then raise exception 'Invalid project strategy fields.' using errcode = '22023'; end if;

  strategy := jsonb_build_object('audience', btrim(strategy->>'audience'), 'voice', btrim(strategy->>'voice'),
    'hook', btrim(strategy->>'hook'), 'cta', btrim(strategy->>'cta'), 'evidenceNotes', btrim(strategy->>'evidenceNotes'));
  digest := sha256(convert_to(jsonb_build_object('strategy', strategy, 'name', project_name)::text, 'UTF8'));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'cfos-project-template', p_tenant, encode(digest, 'hex')), 0));
  select project_id into imported from cfos_private.project_template_imports
    where (tenant_id, fingerprint) = (p_tenant, digest);
  if found then return imported; end if;

  imported := public.cfos_create_project(p_tenant, project_name, strategy->>'audience', strategy->>'voice');
  update public.brand_configurations set hook = strategy->>'hook', cta = strategy->>'cta',
    evidence_notes = strategy->>'evidenceNotes' where (tenant_id, project_id) = (p_tenant, imported);
  insert into cfos_private.project_template_imports values (p_tenant, digest, imported);
  return imported;
end;
$$;

revoke all on function public.cfos_export_project_template(uuid, uuid), public.cfos_import_project_template(uuid, jsonb)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_export_project_template(uuid, uuid), public.cfos_import_project_template(uuid, jsonb)
  to authenticated;
commit;
