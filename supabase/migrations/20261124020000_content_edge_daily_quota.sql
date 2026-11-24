begin;

create table cfos_private.content_edge_quota (
  runner_login name,
  utc_day date,
  reserved integer not null check (reserved between 1 and 300),
  primary key (runner_login, utc_day)
);

alter table cfos_private.content_edge_quota enable row level security;
revoke all on cfos_private.content_edge_quota
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;

create function public.cfos_content_edge_reserve() returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  today date := (statement_timestamp() at time zone 'UTC')::date;
begin
  if not exists (select 1 from cfos_private.content_runner_projects where login = session_user) then return false; end if;

  -- Reserve the complete batch before processing. No refunds on idle or ambiguous outcomes.
  insert into cfos_private.content_edge_quota as quota (runner_login, utc_day, reserved)
    values (session_user, today, 3)
    on conflict (runner_login, utc_day) do update set reserved = quota.reserved + 3
    where quota.reserved <= 297;
  return found;
end;
$$;
revoke all on function public.cfos_content_edge_reserve()
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_content_edge_reserve() to cfos_content_runner;

commit;
