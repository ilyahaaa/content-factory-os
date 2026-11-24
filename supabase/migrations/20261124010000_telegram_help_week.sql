begin;

alter function cfos_private.telegram_command(public.telegram_connections, bigint, bigint, timestamptz, text)
  rename to telegram_editorial_command;

create function cfos_private.telegram_command(
  link public.telegram_connections, p_update bigint, p_message bigint, p_message_at timestamptz, p_text text
) returns jsonb language plpgsql set search_path = ''
as $$
declare
  project_zone text;
  week_start date;
  agenda text;
begin
  if p_text = '/help' then
    return jsonb_build_object('text', concat_ws(chr(10), 'Commands for this linked project',
      '/new [threads|carousel|reels] IDEA', '/status JOB_ID', '/drafts [PUBLICATION_ID]',
      '/plan [YYYY-MM-DD]', '/week — current editorial week', '/help',
      'Open a draft to see the actions available to your role.'));
  end if;
  if p_text = '/week' then
    select editorial_timezone into project_zone from public.projects
      where (tenant_id, id) = (link.tenant_id, link.project_id);
    if not exists (select 1 from pg_catalog.pg_timezone_names where name = project_zone) then
      return jsonb_build_object('text', 'Ask the operator to configure a valid project timezone.');
    end if;
    week_start := date_trunc('week', statement_timestamp() at time zone project_zone)::date;
    select string_agg(scheduled_on::text || ' · ' || status || ' · ' || title, chr(10) order by scheduled_on, id)
      into agenda from (
        select id, scheduled_on, status, title from public.publications
        where (tenant_id, project_id) = (link.tenant_id, link.project_id)
          and deleted_at is null and status in ('scheduled', 'published')
          and scheduled_on >= week_start and scheduled_on < week_start + 7
        order by scheduled_on, id limit 10
      ) agenda_items;
    return jsonb_build_object('text', concat_ws(chr(10),
      'Week of ' || week_start::text || ' (' || project_zone || ', up to 10)',
      coalesce(agenda, 'No scheduled items.')));
  end if;
  return cfos_private.telegram_editorial_command(link, p_update, p_message, p_message_at, p_text);
end;
$$;
revoke all on function cfos_private.telegram_command(public.telegram_connections, bigint, bigint, timestamptz, text)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;

commit;
