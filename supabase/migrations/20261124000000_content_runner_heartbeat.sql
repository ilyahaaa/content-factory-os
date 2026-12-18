begin;

create function public.cfos_content_heartbeat(p_tenant uuid, p_project uuid, p_job uuid, p_lease uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  job public.content_jobs%rowtype;
  checked_at timestamptz;
  extension_until timestamptz;
begin
  perform 1 from cfos_private.content_runner_projects
    where login = session_user and (tenant_id, project_id) = (p_tenant, p_project) for share;
  if not found then return false; end if;

  select * into job from public.content_jobs where (tenant_id, project_id, id) = (p_tenant, p_project, p_job)
    and status = 'running' and lease = p_lease for update;
  checked_at := clock_timestamp();
  if not found or job.lease_expires_at <= checked_at then return false; end if;

  -- The first heartbeat can extend beyond the original expiry by at most 30 seconds.
  extension_until := least(job.lease_expires_at, checked_at + interval '2 minutes') + interval '30 seconds';
  if job.heartbeat_used then return true; end if;

  update public.content_jobs set lease_expires_at = extension_until,
    retry_at = extension_until + (job.retry_at - job.lease_expires_at), heartbeat_used = true
    where (tenant_id, project_id, id) = (p_tenant, p_project, p_job);
  return true;
end;
$$;

alter table public.content_jobs add column heartbeat_used boolean not null default false;

-- Reset the extension budget on a new fenced claim.
create function cfos_private.reset_content_heartbeat() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.heartbeat_used := false;
  return new;
end;
$$;
revoke all on function cfos_private.reset_content_heartbeat() from public, anon, authenticated, service_role, cfos_content_runner;
create trigger reset_content_heartbeat before update of lease on public.content_jobs
  for each row when (old.lease is distinct from new.lease)
  execute function cfos_private.reset_content_heartbeat();

revoke all on function public.cfos_content_heartbeat(uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_content_heartbeat(uuid, uuid, uuid, uuid) to cfos_content_runner;

commit;
