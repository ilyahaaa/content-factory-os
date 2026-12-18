begin;

create table cfos_private.mock_publications (
  tenant_id uuid, project_id uuid, publication_id uuid, review_revision integer,
  channel text not null check (channel in ('threads', 'instagram')),
  scheduled_on date not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, project_id, publication_id, review_revision),
  foreign key (tenant_id, project_id, publication_id, review_revision)
    references public.publication_review_versions on delete restrict
);
alter table cfos_private.mock_publications enable row level security;
revoke all on cfos_private.mock_publications
  from public, anon, authenticated, service_role, cfos_content_runner, cfos_telegram_worker;

create function public.cfos_mock_publish(p_tenant uuid, p_project uuid, p_publication uuid, p_revision integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  item public.publications%rowtype;
  export jsonb;
  attempt cfos_private.mock_publications%rowtype;
begin
  perform cfos_private.require_role(p_tenant, array['owner', 'editor']);
  select * into item from public.publications
    where (tenant_id, project_id, id, revision) = (p_tenant, p_project, p_publication, p_revision)
      and status = 'scheduled' and deleted_at is null for update;
  if not found then
    raise exception 'A current scheduled revision is required.' using errcode = '40001';
  end if;
  export := public.cfos_approved_export(p_tenant, p_project, p_publication, p_revision);
  if export is null then
    raise exception 'The exact approved copy is unavailable.' using errcode = '42501';
  end if;
  insert into cfos_private.mock_publications (tenant_id, project_id, publication_id, review_revision, channel, scheduled_on)
    values (p_tenant, p_project, p_publication, item.review_revision,
      case when item.format = 'Threads text' then 'threads' else 'instagram' end, item.scheduled_on)
    on conflict (tenant_id, project_id, publication_id, review_revision) do nothing;
  select * into strict attempt from cfos_private.mock_publications m
    where (m.tenant_id, m.project_id, m.publication_id, m.review_revision) =
      (p_tenant, p_project, p_publication, item.review_revision);
  return jsonb_build_object('status', 'simulated', 'channel', attempt.channel, 'scheduledOn', attempt.scheduled_on,
    'idempotencyKey', export->>'idempotencyKey', 'recordedAt', attempt.created_at);
end;
$$;
revoke all on function public.cfos_mock_publish(uuid, uuid, uuid, integer)
  from public, anon, authenticated, service_role, cfos_content_runner, cfos_telegram_worker;
grant execute on function public.cfos_mock_publish(uuid, uuid, uuid, integer) to authenticated;

commit;
