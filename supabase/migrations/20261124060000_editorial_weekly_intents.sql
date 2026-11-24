begin;

alter table public.publications add column planned_on date;
create index publications_project_plan on public.publications (tenant_id, project_id, planned_on, id)
  where deleted_at is null and planned_on is not null;

create function public.cfos_set_editorial_intent(
  p_tenant uuid, p_project uuid, p_publication uuid, p_revision integer, p_day date
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner', 'editor']);
  item public.publications%rowtype;
begin
  if p_day is not null and p_day not between date '0001-01-01' and date '9999-12-31' then
    raise exception 'Choose a valid calendar date.' using errcode = '22023';
  end if;
  select * into item from public.publications
    where (tenant_id, project_id, id) = (p_tenant, p_project, p_publication) and deleted_at is null for update;
  if not found then raise exception 'Publication unavailable.' using errcode = '42501'; end if;
  if item.revision is distinct from p_revision then
    raise exception 'This publication changed.' using errcode = '40001';
  end if;
  if item.status not in ('idea', 'draft') then
    raise exception 'Only ideas and drafts can change editorial plan dates.' using errcode = '22023';
  end if;
  if item.planned_on is not distinct from p_day then return item.revision; end if;

  update public.publications set planned_on = p_day, revision = revision + 1, updated_at = now()
    where (tenant_id, project_id, id) = (p_tenant, p_project, p_publication) returning * into item;
  insert into public.audit_events (tenant_id, project_id, publication_id, publication_revision, actor_id, action,
    from_status, to_status, note)
    values (p_tenant, p_project, item.id, item.revision, actor, 'edit', item.status, item.status,
      case when p_day is null then 'Editorial plan date cleared.' else 'Editorial plan date: ' || p_day::text end);
  return item.revision;
end;
$$;
revoke all on function public.cfos_set_editorial_intent(uuid, uuid, uuid, integer, date)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_set_editorial_intent(uuid, uuid, uuid, integer, date) to authenticated;

commit;
