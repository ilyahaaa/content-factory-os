begin;

create table public.private_media_uploads (
  tenant_id uuid not null, project_id uuid not null, id uuid not null,
  uploader uuid not null, name text not null, tags text not null, rights text not null, mime text not null,
  bytes integer not null check (bytes between 16 and 48000000),
  state text not null check (state in ('reserved','queued','ready','failed','deleting')),
  created_at timestamptz not null default now(), grant_until timestamptz not null,
  primary key (tenant_id,project_id,id),
  foreign key (tenant_id,project_id) references public.projects
);
create table public.private_media_jobs (
  tenant_id uuid not null, project_id uuid not null, id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('prepare','render','delete')), asset uuid not null,
  publication uuid, board_version integer, scene_index integer,
  state text not null default 'queued' check (state in ('queued','running','ready','failed')),
  attempts integer not null default 0, available_at timestamptz not null default now(), lease_until timestamptz,
  lease_token uuid, detail text, created_at timestamptz not null default now(),
  primary key (tenant_id,project_id,id),
  foreign key (tenant_id,project_id,publication,board_version) references public.multimedia_boards
);
create unique index private_media_asset_job on public.private_media_jobs(tenant_id,project_id,kind,asset)
  where kind in ('prepare','delete') and state in ('queued','running');
create unique index private_media_render_version on public.private_media_jobs(tenant_id,project_id,publication,board_version,scene_index)
  where kind='render';
create index private_media_claimable on public.private_media_jobs(tenant_id,project_id,available_at) where state in ('queued','running');
create table cfos_private.private_media_specs (
  tenant_id uuid not null, project_id uuid not null, job_id uuid not null, plan jsonb not null, overlay text not null,
  primary key(tenant_id,project_id,job_id),
  foreign key (tenant_id,project_id,job_id) references public.private_media_jobs on delete cascade
);
alter table public.private_media_uploads enable row level security;
alter table public.private_media_jobs enable row level security;
alter table cfos_private.private_media_specs enable row level security;
revoke all on public.private_media_uploads,public.private_media_jobs,cfos_private.private_media_specs
  from public,anon,authenticated,service_role,cfos_telegram_worker,cfos_content_runner;
grant select on public.private_media_uploads,public.private_media_jobs to authenticated;
create policy private_media_uploads_read on public.private_media_uploads for select to authenticated
  using (cfos_private.is_member(tenant_id));
create policy private_media_jobs_read on public.private_media_jobs for select to authenticated
  using (cfos_private.is_member(tenant_id));

-- Isolated PostgreSQL tests may omit the Supabase Storage schema. Stage fails closed on reservation there.
do $$
begin
  if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
    insert into storage.buckets(id,name,public,file_size_limit)
      values ('cfos-private-media','cfos-private-media',false,48000000)
      on conflict (id) do nothing;
    if exists (select 1 from storage.buckets where id='cfos-private-media' and public) then
      raise exception 'Refusing a public cfos-private-media bucket';
    end if;
    execute $policy$ create policy cfos_private_media_upload on storage.objects for insert to authenticated
      with check (bucket_id='cfos-private-media' and exists (
        select 1 from public.private_media_uploads u
        where objects.name=concat_ws('/',u.tenant_id,u.project_id,u.id,'source')
          and u.uploader=auth.uid() and u.state='reserved' and u.grant_until>now()
      )) $policy$;
    execute $policy$ create policy cfos_private_media_download on storage.objects for select to authenticated
      using (bucket_id='cfos-private-media' and (
        exists (select 1 from public.private_media_uploads u
          join public.memberships m on (m.tenant_id,m.user_id)=(u.tenant_id,auth.uid())
          left join public.multimedia_assets a on (a.tenant_id,a.project_id,a.id)=(u.tenant_id,u.project_id,u.id)
          where (
            (objects.name=concat_ws('/',u.tenant_id,u.project_id,u.id,'source') and u.state in ('reserved','queued','ready','failed') and m.role in ('owner','editor'))
            or (objects.name=concat_ws('/',u.tenant_id,u.project_id,u.id,'preview') and u.state='ready' and (a.cleared or m.role in ('owner','editor')))
          ))
        or exists (select 1 from public.private_media_jobs j where j.state='ready' and j.kind='render'
          and cfos_private.is_member(j.tenant_id) and objects.name=concat_ws('/',j.tenant_id,j.project_id,j.id,'render.mp4'))
      )) $policy$;
  end if;
end $$;

create function cfos_private.assert_media_capacity(p_tenant uuid,p_project uuid,p_added bigint)
returns void language plpgsql security definer set search_path='' as $$
declare team bigint; project bigint;
begin
  perform 1 from public.tenants where id=p_tenant for update;
  if not found then raise exception 'Tenant unavailable' using errcode='42501'; end if;
  select coalesce(sum(bytes),0),coalesce(sum(bytes) filter(where project_id=p_project),0) into team,project
  from (
    select project_id, (case when state in ('reserved','deleting') then 48000000 else bytes end)::bigint + 8000000 as bytes from public.private_media_uploads where tenant_id=p_tenant
    union all
    select project_id, 12000000::bigint from public.private_media_jobs where tenant_id=p_tenant and kind='render'
  ) tally;
  if team+p_added > 512000000 or project+p_added > 256000000 then
    raise exception 'Private media quota exceeded' using errcode='23514';
  end if;
end $$;

create function public.cfos_media_reserve(p_tenant uuid,p_project uuid,p_asset uuid,p_name text,p_tags text,p_rights text,p_mime text,p_bytes integer)
returns text language plpgsql security definer set search_path='' as $$
declare actor uuid := cfos_private.require_role(p_tenant,array['owner','editor']); item public.private_media_uploads%rowtype;
begin
  if not exists (select 1 from public.projects where (tenant_id,id)=(p_tenant,p_project)) then
    raise exception 'Project unavailable' using errcode='42501';
  end if;
  if to_regclass('storage.buckets') is null or not exists (select 1 from storage.buckets where id='cfos-private-media' and not public) then
    raise exception 'Private Storage unavailable' using errcode='23514';
  end if;
  if p_mime is null or p_mime not in ('image/jpeg','image/png','image/heic','image/heif','video/mp4','video/quicktime')
    or p_asset is null or p_bytes is null or p_bytes not between 16 and 48000000
    or coalesce(length(btrim(p_name)),0) not between 1 and 120 or coalesce(length(btrim(p_rights)),0) not between 1 and 500
    or coalesce(length(p_tags),250)>240 then raise exception 'Invalid source' using errcode='22023'; end if;
  perform cfos_private.assert_media_capacity(p_tenant,p_project,0);
  select * into item from public.private_media_uploads where (tenant_id,project_id,id)=(p_tenant,p_project,p_asset) for update;
  if found then
    if item.uploader<>actor or item.state<>'reserved' or item.bytes<>p_bytes or item.mime<>p_mime or item.name<>btrim(p_name) then
      raise exception 'Upload reservation changed' using errcode='40001';
    end if;
    update public.private_media_uploads set grant_until=now()+interval '25 hours'
      where (tenant_id,project_id,id)=(p_tenant,p_project,p_asset);
  else
    perform cfos_private.assert_media_capacity(p_tenant,p_project,56000000);
    insert into public.private_media_uploads(tenant_id,project_id,id,uploader,name,tags,rights,mime,bytes,state,grant_until)
      values(p_tenant,p_project,p_asset,actor,btrim(p_name),p_tags,btrim(p_rights),p_mime,p_bytes,'reserved',now()+interval '25 hours');
  end if;
  return concat_ws('/',p_tenant,p_project,p_asset,'source');
end $$;

create function public.cfos_media_uploaded(p_tenant uuid,p_project uuid,p_asset uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=cfos_private.require_role(p_tenant,array['owner','editor']); item public.private_media_uploads%rowtype;
begin
  select * into item from public.private_media_uploads where (tenant_id,project_id,id)=(p_tenant,p_project,p_asset) for update;
  if not found or item.uploader<>actor then raise exception 'Reservation unavailable' using errcode='42501'; end if;
  if item.state in ('queued','ready') then return true; end if;
  if item.state<>'reserved' or not exists(select 1 from storage.objects where bucket_id='cfos-private-media'
    and objects.name=concat_ws('/',p_tenant,p_project,p_asset,'source') and metadata->>'size'=item.bytes::text) then
    raise exception 'Source upload incomplete' using errcode='23514';
  end if;
  update public.private_media_uploads set state='queued' where (tenant_id,project_id,id)=(p_tenant,p_project,p_asset);
  insert into public.private_media_jobs(tenant_id,project_id,kind,asset) values(p_tenant,p_project,'prepare',p_asset);
  return true;
end $$;

create function public.cfos_media_delete(p_tenant uuid,p_project uuid,p_asset uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare item public.private_media_uploads%rowtype;
begin
  perform cfos_private.require_role(p_tenant,array['owner']);
  select * into item from public.private_media_uploads where (tenant_id,project_id,id)=(p_tenant,p_project,p_asset) for update;
  if not found then return false; end if;
  if item.state='deleting' then
    update public.private_media_jobs set state='queued',attempts=0
      where (tenant_id,project_id,kind,asset,state)=(p_tenant,p_project,'delete',p_asset,'failed');
    return true;
  end if;
  if exists (select 1 from public.multimedia_boards b where (b.tenant_id,b.project_id)=(p_tenant,p_project)
      and b.board->'scenes' @> jsonb_build_array(jsonb_build_object('asset',p_asset::text)))
    or exists (select 1 from public.private_media_jobs j where (j.tenant_id,j.project_id,j.asset)=(p_tenant,p_project,p_asset)
      and j.state in ('queued','running')) then raise exception 'Source is in use' using errcode='23514'; end if;
  update public.private_media_uploads set state='deleting' where (tenant_id,project_id,id)=(p_tenant,p_project,p_asset);
  insert into public.private_media_jobs(tenant_id,project_id,kind,asset,available_at)
    values(p_tenant,p_project,'delete',p_asset,greatest(now(),item.grant_until));
  return true;
end $$;

create function cfos_private.lock_board_sources()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.private_media_uploads u where (u.tenant_id,u.project_id)=(new.tenant_id,new.project_id)
    and new.board->'scenes' @> jsonb_build_array(jsonb_build_object('asset',u.id::text)) for share;
  if exists(select 1 from public.private_media_uploads u where (u.tenant_id,u.project_id)=(new.tenant_id,new.project_id)
    and new.board->'scenes' @> jsonb_build_array(jsonb_build_object('asset',u.id::text)) and u.state<>'ready') then
    raise exception 'Referenced source is unavailable' using errcode='23514';
  end if;
  return new;
end $$;
create trigger lock_board_sources before insert on public.multimedia_boards
 for each row execute function cfos_private.lock_board_sources();

create function public.cfos_media_render(p_tenant uuid,p_project uuid,p_publication uuid,p_version integer,p_scene integer,p_plan jsonb,p_overlay text)
returns uuid language plpgsql security definer set search_path='' as $$
declare piece jsonb; asset_id uuid; result uuid;
begin
  perform cfos_private.require_role(p_tenant,array['owner','editor']);
  perform cfos_private.assert_media_capacity(p_tenant,p_project,0);
  if p_scene is null or p_scene not between 0 and 9 or coalesce(length(p_overlay),0) not between 24 and 600000
    or left(p_overlay,11)<>'iVBORw0KGgo' or jsonb_typeof(p_plan) is distinct from 'object' or octet_length(p_plan::text)>4096 then
    raise exception 'Invalid render files' using errcode='22023';
  end if;
  select board->'scenes'->p_scene into piece from public.multimedia_boards
    where (tenant_id,project_id,publication_id,version)=(p_tenant,p_project,p_publication,p_version);
  if piece is null then raise exception 'Board unavailable' using errcode='42501'; end if;
  select id into asset_id from public.multimedia_assets
    where (tenant_id,project_id,id::text)=(p_tenant,p_project,piece->>'asset') and cleared and mime='video/mp4';
  if asset_id is null then raise exception 'Source is unavailable' using errcode='23514'; end if;
  select id into result from public.private_media_jobs
    where (tenant_id,project_id,kind,publication,board_version,scene_index)=(p_tenant,p_project,'render',p_publication,p_version,p_scene);
  if result is not null then
    update public.private_media_jobs set state='queued',attempts=0,available_at=now(),detail=null
      where (tenant_id,project_id,id,state)=(p_tenant,p_project,result,'failed');
    return result;
  end if;
  perform cfos_private.assert_media_capacity(p_tenant,p_project,12000000);
  if (select count(*) from public.private_media_jobs
      where (tenant_id,project_id)=(p_tenant,p_project) and state in ('queued','running') and kind='render')>=10 then
    raise exception 'Render queue is full' using errcode='23514';
  end if;
  insert into public.private_media_jobs(tenant_id,project_id,kind,asset,publication,board_version,scene_index)
    values(p_tenant,p_project,'render',asset_id,p_publication,p_version,p_scene) returning id into result;
  insert into cfos_private.private_media_specs values(p_tenant,p_project,result,p_plan,p_overlay);
  return result;
end $$;

create function public.cfos_media_claim(p_tenant uuid,p_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job public.private_media_jobs%rowtype; item public.private_media_uploads%rowtype; spec cfos_private.private_media_specs%rowtype; legacy text;
begin
  perform 1 from public.projects where (tenant_id,id)=(p_tenant,p_project) for update;
  if not found then return null; end if;
  with exhausted as (
    update public.private_media_jobs set state='failed',lease_token=null,lease_until=null,detail='timeout'
    where (tenant_id,project_id)=(p_tenant,p_project) and state='running' and lease_until<now() and attempts>=3
    returning kind,asset
  ) update public.private_media_uploads u set state='failed'
    from exhausted e where (u.tenant_id,u.project_id,u.id)=(p_tenant,p_project,e.asset) and e.kind='prepare';
  if exists(select 1 from public.private_media_jobs where (tenant_id,project_id)=(p_tenant,p_project) and state='running' and lease_until>=now()) then
    return null;
  end if;
  select * into job from public.private_media_jobs where (tenant_id,project_id)=(p_tenant,p_project) and attempts<3
    and ((state='queued' and available_at<=now()) or (state='running' and lease_until<now()))
    order by available_at,id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.private_media_jobs set state='running',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '3 minutes'
    where (tenant_id,project_id,id)=(p_tenant,p_project,job.id) returning * into job;
  select * into item from public.private_media_uploads where (tenant_id,project_id,id)=(p_tenant,p_project,job.asset);
  select * into spec from cfos_private.private_media_specs where (tenant_id,project_id,job_id)=(p_tenant,p_project,job.id);
  if job.kind='render' and item.id is null then
    select encode(payload,'base64') into legacy from cfos_private.multimedia_bytes
      where (tenant_id,project_id,id)=(p_tenant,p_project,job.asset);
  end if;
  return jsonb_build_object('id',job.id,'kind',job.kind,'asset',job.asset,'token',job.lease_token,
    'bytes',item.bytes,'mime',item.mime,'plan',spec.plan,'overlay',spec.overlay,'legacy',legacy);
end $$;

create function public.cfos_media_finish(p_tenant uuid,p_project uuid,p_job uuid,p_token uuid,p_error text,
  p_width integer default null,p_height integer default null,p_seconds numeric default null,p_mime text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare job public.private_media_jobs%rowtype;
begin
  select * into job from public.private_media_jobs where (tenant_id,project_id,id,lease_token)=(p_tenant,p_project,p_job,p_token)
    and state='running' and lease_until>=now() for update;
  if not found then return false; end if;
  if p_error is not null then
    update public.private_media_jobs set state=case when attempts<3 and p_error in ('timeout','transport') then 'queued' else 'failed' end,
      available_at=now()+interval '20 seconds',lease_token=null,lease_until=null,
      detail=case when p_error in ('timeout','transport','invalid') then p_error else 'invalid' end
      where (tenant_id,project_id,id)=(p_tenant,p_project,p_job) returning * into job;
    if job.state='failed' and job.kind='prepare' then
      update public.private_media_uploads set state='failed' where (tenant_id,project_id,id)=(p_tenant,p_project,job.asset);
    end if;
    return true;
  end if;
  if job.kind='prepare' then
    insert into public.multimedia_assets(tenant_id,project_id,id,name,tags,rights,mime,width,height,seconds)
      select tenant_id,project_id,id,name,tags,rights,p_mime,p_width,p_height,p_seconds
      from public.private_media_uploads where (tenant_id,project_id,id,state)=(p_tenant,p_project,job.asset,'queued');
    if not found then return false; end if;
    update public.private_media_uploads set state='ready' where (tenant_id,project_id,id)=(p_tenant,p_project,job.asset);
  elsif job.kind='delete' then
    delete from public.multimedia_assets where (tenant_id,project_id,id)=(p_tenant,p_project,job.asset);
    delete from public.private_media_uploads where (tenant_id,project_id,id,state)=(p_tenant,p_project,job.asset,'deleting');
  end if;
  update public.private_media_jobs set state='ready',lease_token=null,lease_until=null,detail=null
    where (tenant_id,project_id,id)=(p_tenant,p_project,p_job);
  return true;
end $$;

revoke all on function cfos_private.assert_media_capacity(uuid,uuid,bigint),cfos_private.lock_board_sources(),
 public.cfos_media_reserve(uuid,uuid,uuid,text,text,text,text,integer),public.cfos_media_uploaded(uuid,uuid,uuid),
 public.cfos_media_delete(uuid,uuid,uuid),public.cfos_media_render(uuid,uuid,uuid,integer,integer,jsonb,text),
 public.cfos_media_claim(uuid,uuid),public.cfos_media_finish(uuid,uuid,uuid,uuid,text,integer,integer,numeric,text)
 from public,anon,authenticated,service_role,cfos_content_runner,cfos_telegram_worker;
grant execute on function public.cfos_media_reserve(uuid,uuid,uuid,text,text,text,text,integer),public.cfos_media_uploaded(uuid,uuid,uuid),
 public.cfos_media_delete(uuid,uuid,uuid),public.cfos_media_render(uuid,uuid,uuid,integer,integer,jsonb,text) to authenticated;
grant execute on function public.cfos_media_claim(uuid,uuid),
 public.cfos_media_finish(uuid,uuid,uuid,uuid,text,integer,integer,numeric,text) to service_role;
commit;
