begin;

create table public.publication_metrics (
  tenant_id uuid, project_id uuid, publication_id uuid, measured_on date,
  views integer not null check (views between 0 and 1000000000),
  reactions integer not null check (reactions between 0 and views),
  comments integer not null check (comments between 0 and views),
  shares integer not null check (shares between 0 and views),
  recorded_by uuid not null references auth.users on delete restrict,
  recorded_at timestamptz not null default now(),
  primary key (tenant_id, project_id, publication_id, measured_on),
  foreign key (tenant_id, project_id, publication_id) references public.publications on delete restrict
);
alter table public.publication_metrics enable row level security;
revoke all on public.publication_metrics
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant select (tenant_id, project_id, publication_id, measured_on, views, reactions, comments, shares)
  on public.publication_metrics to authenticated;
create policy publication_metrics_read on public.publication_metrics
  for select to authenticated using (cfos_private.is_member(tenant_id));

create function public.cfos_import_publication_metrics(
  p_tenant uuid, p_project uuid, p_publication uuid, p_day date, p_views integer,
  p_reactions integer, p_comments integer, p_shares integer
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner', 'editor']);
begin
  if p_day is null or p_day not between date '0001-01-01' and (statement_timestamp() at time zone 'UTC')::date then
    raise exception 'Invalid measurement date.' using errcode = '22023';
  end if;
  perform 1 from public.publications where (tenant_id, project_id, id) = (p_tenant, p_project, p_publication)
    and status = 'published' and deleted_at is null for share;
  if not found then raise exception 'Published item unavailable.' using errcode = '42501'; end if;

  insert into public.publication_metrics
    (tenant_id, project_id, publication_id, measured_on, views, reactions, comments, shares, recorded_by)
    values (p_tenant, p_project, p_publication, p_day, p_views, p_reactions, p_comments, p_shares, actor)
    on conflict (tenant_id, project_id, publication_id, measured_on) do nothing;
  if found or exists (
    select from public.publication_metrics where
      (tenant_id, project_id, publication_id, measured_on, views, reactions, comments, shares) =
      (p_tenant, p_project, p_publication, p_day, p_views, p_reactions, p_comments, p_shares)
  ) then return true; end if;
  raise exception 'Different metrics already exist for this publication and date.' using errcode = '40001';
end;
$$;
revoke all on function public.cfos_import_publication_metrics(uuid, uuid, uuid, date, integer, integer, integer, integer)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_import_publication_metrics(uuid, uuid, uuid, date, integer, integer, integer, integer)
  to authenticated;
commit;
