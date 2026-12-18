begin;

alter table public.publication_metrics
  add column reach integer check (reach between 0 and 1000000000),
  add column saves integer check (saves between 0 and 1000000000),
  add column clicks integer check (clicks between 0 and 1000000000),
  add column follows integer check (follows between 0 and 1000000000),
  add check (num_nonnulls(reach, saves, clicks, follows) in (0, 4));
grant select (reach, saves, clicks, follows) on public.publication_metrics to authenticated;

create function public.cfos_import_extended_metrics(
  p_tenant uuid, p_project uuid, p_publication uuid, p_day date, p_views integer,
  p_reactions integer, p_comments integer, p_shares integer, p_reach integer, p_saves integer,
  p_clicks integer, p_follows integer
) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.cfos_import_publication_metrics(p_tenant, p_project, p_publication, p_day, p_views,
    p_reactions, p_comments, p_shares);
  if num_nonnulls(p_reach, p_saves, p_clicks, p_follows) = 0 then return true; end if;
  if num_nonnulls(p_reach, p_saves, p_clicks, p_follows) <> 4 then
    raise exception 'Supply the four extended metrics together.' using errcode = '22023';
  end if;
  update public.publication_metrics set reach = p_reach, saves = p_saves, clicks = p_clicks, follows = p_follows
    where (tenant_id, project_id, publication_id, measured_on) = (p_tenant, p_project, p_publication, p_day)
      and reach is null;
  if found or exists (select from public.publication_metrics where
    (tenant_id, project_id, publication_id, measured_on, reach, saves, clicks, follows) =
    (p_tenant, p_project, p_publication, p_day, p_reach, p_saves, p_clicks, p_follows)) then return true; end if;
  raise exception 'Different extended metrics already exist for this publication and date.' using errcode = '40001';
end;
$$;
revoke all on function public.cfos_import_extended_metrics(uuid, uuid, uuid, date, integer, integer, integer, integer, integer, integer, integer, integer)
  from public, anon, authenticated, service_role, cfos_content_runner, cfos_telegram_worker;
grant execute on function public.cfos_import_extended_metrics(uuid, uuid, uuid, date, integer, integer, integer, integer, integer, integer, integer, integer)
  to authenticated;
commit;
