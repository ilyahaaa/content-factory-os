begin;
-- Retain the additive migration when rolling back the app. The schema rollback is only safe before any RC data was saved.
do $$ begin
  if exists (select 1 from public.project_currency_versions) or exists (select 1 from public.owner_editorial_time)
    or exists (select 1 from public.strategy_center_versions where content ? 'blueprint_schema') then
    raise exception 'Retain RC history. Roll back the application or restore a verified backup.';
  end if;
end $$;
drop function public.cfos_strategy_launch_export(uuid,uuid,uuid,integer);
alter function public.cfos_strategy_launch_export_before_rc(uuid,uuid,uuid,integer) rename to cfos_strategy_launch_export;
grant execute on function public.cfos_strategy_launch_export(uuid,uuid,uuid,integer) to authenticated;
drop trigger cfos_guard_currency_copy on public.publications;
drop trigger cfos_guard_currency_visual on public.multimedia_boards;
drop function cfos_private.cfos_guard_currency_copy(),cfos_private.non_usd_price(text);
drop function public.cfos_story_produce(uuid,uuid,uuid,integer,text,integer[]);
drop function public.cfos_story_public_report(uuid,uuid,uuid,integer);
drop function cfos_private.public_currency_amount(jsonb,text,numeric,integer);
drop function public.cfos_storytelling_save(uuid,uuid,text,uuid,integer,jsonb,integer);
drop function cfos_private.valid_story_report(jsonb);
alter function public.cfos_storytelling_save_before_rc(uuid,uuid,text,uuid,integer,jsonb) rename to cfos_storytelling_save;
alter function public.cfos_story_public_report_before_rc(uuid,uuid,uuid,integer) rename to cfos_story_public_report;
alter function public.cfos_story_produce_before_rc(uuid,uuid,uuid,integer,text,integer[]) rename to cfos_story_produce;
alter function cfos_private.valid_story_report_before_rc(jsonb) rename to valid_story_report;
grant execute on function public.cfos_storytelling_save(uuid,uuid,text,uuid,integer,jsonb),
  public.cfos_story_public_report(uuid,uuid,uuid,integer),public.cfos_story_produce(uuid,uuid,uuid,integer,text,integer[]) to authenticated;
alter table public.storytelling_versions drop column currency_version;
drop function public.cfos_currency_save(uuid,uuid,integer,text,text,text,text,date,text,text,integer),
  public.cfos_owner_time_save(uuid,uuid,date,integer,integer);
drop table public.owner_editorial_time,public.project_currency_versions;
commit;
