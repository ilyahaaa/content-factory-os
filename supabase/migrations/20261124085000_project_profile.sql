begin;

alter table public.brand_configurations add column editorial_profile jsonb not null default
  '{"language":"en","theme":"midnight","topic":"","pillars":"","monetization":"","platforms":["threads","instagram"]}'::jsonb;

create function public.cfos_update_project_profile(
  p_tenant uuid, p_project uuid, p_revision integer, p_audience text, p_voice text, p_hook text, p_cta text,
  p_evidence_notes text, p_reviewed_source_url text, p_profile jsonb
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  next_revision integer;
begin
  perform cfos_private.require_role(p_tenant, array['owner']);
  if jsonb_typeof(p_profile) is distinct from 'object' or octet_length(p_profile::text) > 9000
    or p_profile - array['language', 'theme', 'topic', 'pillars', 'monetization', 'platforms'] <> '{}'::jsonb
    or coalesce(p_profile->>'language', '') not in ('en', 'ru')
    or coalesce(p_profile->>'theme', '') not in ('midnight', 'paper', 'cobalt')
    or jsonb_typeof(p_profile->'platforms') is distinct from 'array'
    or exists (select from (values ('topic', 250), ('pillars', 1500), ('monetization', 1000)) as fields(key, maximum)
      where jsonb_typeof(p_profile->key) is distinct from 'string' or char_length(p_profile->>key) > maximum)
    then raise exception 'Invalid editorial profile.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_profile->'platforms') not between 1 and 2
    or not (p_profile->'platforms' <@ '["threads","instagram"]'::jsonb)
    or jsonb_array_length(p_profile->'platforms') <> (select count(distinct value) from jsonb_array_elements(p_profile->'platforms'))
    then raise exception 'Invalid editorial platforms.' using errcode = '22023';
  end if;
  next_revision := public.cfos_update_project_strategy(p_tenant, p_project, p_revision, p_audience, p_voice, p_hook,
    p_cta, p_evidence_notes, p_reviewed_source_url);
  update public.brand_configurations set editorial_profile = p_profile
    where (tenant_id, project_id) = (p_tenant, p_project);
  return next_revision;
end;
$$;
revoke all on function public.cfos_update_project_profile(uuid, uuid, integer, text, text, text, text, text, text, jsonb)
  from public, anon, authenticated, service_role, cfos_content_runner, cfos_telegram_worker;
grant execute on function public.cfos_update_project_profile(uuid, uuid, integer, text, text, text, text, text, text, jsonb)
  to authenticated;
commit;
