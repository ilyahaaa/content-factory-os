begin;

-- Save exactly the reviewed selection, atomically. Existing publication RPCs own auditing,
-- revision increments and edit/approval rules. This does not schedule or approve anything.
create function public.cfos_plan_drafts(p_tenant uuid, p_project uuid, p_revision integer, p_start date, p_items jsonb)
returns uuid[] language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner','editor']);
  project_zone text;
  brand public.brand_configurations%rowtype;
  item jsonb;
  plan_day date;
  seen date[] := '{}';
  ids uuid[] := '{}';
  draft uuid;
  title_text text;
  hook_text text;
  kind text;
begin
  select editorial_timezone into project_zone from public.projects
    where (tenant_id,id)=(p_tenant,p_project) for update;
  if not found then raise exception 'Project unavailable' using errcode='42501'; end if;
  select * into brand from public.brand_configurations
    where (tenant_id,project_id)=(p_tenant,p_project) for share;
  if not found or brand.strategy_revision is distinct from p_revision
    or p_start is distinct from (statement_timestamp() at time zone project_zone)::date then
    raise exception 'Reload project settings and calendar' using errcode='40001';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or octet_length(p_items::text)>40000 then
    raise exception 'Invalid selection' using errcode='22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 12 then
    raise exception 'Invalid number of drafts' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) <> 'object' or
       exists (select from unnest(array['day','title','hook','format']) k where jsonb_typeof(item->k) is distinct from 'string')
       or item - array['day','title','hook','format'] <> '{}'::jsonb
       or item->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Invalid fields' using errcode='22023';
    end if;
    plan_day := (item->>'day')::date;
    title_text := btrim(item->>'title');
    hook_text := btrim(item->>'hook');
    kind := item->>'format';
    if plan_day not between p_start and p_start+27 or plan_day=any(seen)
      or char_length(title_text) not between 1 and 160 or char_length(hook_text) not between 1 and 300
      or title_text ~ '[[:cntrl:]]' or hook_text ~ '[[:cntrl:]]'
      or kind not in ('Threads text','Reels storyboard','Carousel')
      or not (brand.editorial_profile->'platforms' ? (case when kind='Threads text' then 'threads' else 'instagram' end)) then
      raise exception 'Invalid calendar entry' using errcode='22023';
    end if;
    seen := array_append(seen,plan_day);
    select id into draft from public.publications
      where (tenant_id,project_id,planned_on,title,format,body)=(p_tenant,p_project,plan_day,title_text,kind,hook_text)
        and deleted_at is null and status='draft' order by id limit 1 for share;
    if not found then
      if exists(select from public.publications where (tenant_id,project_id)=(p_tenant,p_project)
        and deleted_at is null and coalesce(scheduled_on,planned_on)=plan_day) then
        raise exception 'Occupied date' using errcode='40001';
      end if;
      draft := cfos_private.apply_publication_as(actor,p_tenant,p_project,'create',
        p_title=>title_text,p_format=>kind,p_initial_status=>'draft');
      perform cfos_private.apply_publication_as(actor,p_tenant,p_project,'edit',draft,1,title_text,hook_text,kind);
      perform public.cfos_set_editorial_intent(p_tenant,p_project,draft,2,plan_day);
    end if;
    ids := array_append(ids,draft);
  end loop;
  return ids;
end;
$$;
revoke all on function public.cfos_plan_drafts(uuid,uuid,integer,date,jsonb)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_plan_drafts(uuid,uuid,integer,date,jsonb) to authenticated;

commit;
