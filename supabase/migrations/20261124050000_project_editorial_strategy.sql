begin;

alter table public.brand_configurations
  add column strategy_revision integer not null default 1 check (strategy_revision > 0),
  add column hook text not null default '' check (char_length(hook) <= 250),
  add column cta text not null default '' check (char_length(cta) <= 250),
  add column evidence_notes text not null default '' check (char_length(evidence_notes) <= 500),
  add column reviewed_source_url text not null default '' check (char_length(reviewed_source_url) <= 500),
  add column reviewed_source_at timestamptz,
  add column reviewed_source_by uuid references auth.users on delete restrict,
  add check ((reviewed_source_url = '') = (reviewed_source_at is null and reviewed_source_by is null)),
  add check (reviewed_source_url = '' or (reviewed_source_at is not null and reviewed_source_by is not null
    and reviewed_source_url ~ '^https://[a-zA-Z0-9.-]+(/[^[:space:]?#@]*)?$'));

create function public.cfos_update_project_strategy(
  p_tenant uuid, p_project uuid, p_revision integer, p_audience text, p_voice text, p_hook text, p_cta text,
  p_evidence_notes text, p_reviewed_source_url text
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := cfos_private.require_role(p_tenant, array['owner']);
  current_revision integer;
begin
  update public.brand_configurations set
    audience = btrim(p_audience), voice = btrim(p_voice), hook = btrim(p_hook), cta = btrim(p_cta),
    evidence_notes = btrim(p_evidence_notes), reviewed_source_url = btrim(p_reviewed_source_url),
    reviewed_source_at = case when btrim(p_reviewed_source_url) <> '' then clock_timestamp() end,
    reviewed_source_by = case when btrim(p_reviewed_source_url) <> '' then actor end,
    strategy_revision = strategy_revision + 1
    where (tenant_id, project_id, strategy_revision) = (p_tenant, p_project, p_revision)
    returning strategy_revision into current_revision;
  if not found then
    raise exception 'This strategy changed or is unavailable.' using errcode = '40001';
  end if;
  return current_revision;
end;
$$;
revoke all on function public.cfos_update_project_strategy(uuid, uuid, integer, text, text, text, text, text, text)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_update_project_strategy(uuid, uuid, integer, text, text, text, text, text, text) to authenticated;

create function cfos_private.snapshot_job_strategy() returns trigger
language plpgsql set search_path = ''
as $$
declare
  config public.brand_configurations%rowtype;
begin
  select * into config from public.brand_configurations
    where (tenant_id, project_id) = (new.tenant_id, new.project_id);
  if found then
    new.config := new.config || jsonb_build_object('audience', config.audience, 'voice', config.voice,
      'hook', config.hook, 'cta', config.cta, 'evidenceNotes', config.evidence_notes,
      'source', config.reviewed_source_url, 'strategyRevision', config.strategy_revision);
  end if;
  return new;
end;
$$;
revoke all on function cfos_private.snapshot_job_strategy()
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
create trigger snapshot_job_strategy before insert on public.content_jobs
  for each row execute function cfos_private.snapshot_job_strategy();

commit;
