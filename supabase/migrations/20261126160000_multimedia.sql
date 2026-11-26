begin;

create table public.multimedia_assets (
  tenant_id uuid not null, project_id uuid not null, id uuid not null default gen_random_uuid(),
  name text not null, tags text not null, rights text not null,
  mime text not null check (mime in ('image/jpeg','image/png','video/mp4')),
  width integer not null check (width between 1 and 4096), height integer not null check (height between 1 and 4096),
  seconds numeric not null check (seconds between 0 and 40),
  cleared boolean not null default false, created_at timestamptz not null default now(),
  primary key (tenant_id,project_id,id), foreign key (tenant_id,project_id) references public.projects
);
create table cfos_private.multimedia_bytes (
  tenant_id uuid not null, project_id uuid not null, id uuid not null,
  payload bytea not null check (octet_length(payload) between 16 and 780000),
  primary key (tenant_id,project_id,id), foreign key (tenant_id,project_id,id) references public.multimedia_assets
);
create table public.multimedia_boards (
  tenant_id uuid not null, project_id uuid not null, publication_id uuid not null,
  version integer not null, strategy_version integer not null,
  strategy_kind text generated always as ('strategy'::text) stored,
  copy_fingerprint text not null, board jsonb not null,
  status text not null check (status in ('draft','awaiting','approved')),
  approved_by uuid, approved_at timestamptz, created_by uuid not null, created_at timestamptz not null default now(),
  primary key (tenant_id,project_id,publication_id,version),
  foreign key (tenant_id,project_id,publication_id) references public.publications,
  foreign key (tenant_id,project_id,strategy_kind,strategy_version) references public.strategy_center_versions
);
alter table public.multimedia_assets enable row level security;
alter table cfos_private.multimedia_bytes enable row level security;
alter table public.multimedia_boards enable row level security;
revoke all on public.multimedia_assets,cfos_private.multimedia_bytes,public.multimedia_boards
  from public,anon,authenticated,service_role,cfos_telegram_worker,cfos_content_runner;
grant select on public.multimedia_assets,public.multimedia_boards to authenticated;
create policy multimedia_asset_read on public.multimedia_assets for select to authenticated using (cfos_private.is_member(tenant_id));
create policy multimedia_board_read on public.multimedia_boards for select to authenticated using (cfos_private.is_member(tenant_id));

create function public.cfos_media_upload(p_tenant uuid,p_project uuid,p_name text,p_tags text,p_rights text,p_mime text,
  p_width integer,p_height integer,p_seconds numeric,p_payload text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  result uuid;
  bytes bytea;
  header text;
begin
  perform cfos_private.require_role(p_tenant,array['owner','editor']);
  perform 1 from public.projects where (tenant_id,id)=(p_tenant,p_project) for update;
  if not found then raise exception 'Project unavailable' using errcode='42501'; end if;
  if coalesce(length(btrim(p_name)),0) not between 1 and 120 or coalesce(length(btrim(p_rights)),0) not between 1 and 500
    or coalesce(length(p_tags),250) > 240 or coalesce(length(p_payload),0) not between 24 and 1040000
    or p_mime not in ('image/jpeg','image/png','video/mp4') then
    raise exception 'Invalid asset metadata' using errcode='22023';
  end if;
  bytes := decode(p_payload,'base64');
  header := encode(substring(bytes from 1 for 12),'hex');
  if not ((p_mime='image/jpeg' and header like 'ffd8ff%')
    or (p_mime='image/png' and header like '89504e470d0a1a0a%')
    or (p_mime='video/mp4' and substring(header from 9 for 8)='66747970'))
    or (p_mime='video/mp4' and p_seconds <= 0)
    or (p_mime<>'video/mp4' and p_seconds <> 0) then
    raise exception 'Unexpected file type' using errcode='22023';
  end if;
  if (select coalesce(sum(octet_length(payload)),0) from cfos_private.multimedia_bytes
      where (tenant_id,project_id)=(p_tenant,p_project)) + octet_length(bytes) > 20000000 then
    raise exception 'Project media quota reached' using errcode='23514';
  end if;
  insert into public.multimedia_assets(tenant_id,project_id,name,tags,rights,mime,width,height,seconds)
    values(p_tenant,p_project,btrim(p_name),p_tags,btrim(p_rights),p_mime,p_width,p_height,p_seconds) returning id into result;
  insert into cfos_private.multimedia_bytes values(p_tenant,p_project,result,bytes);
  return result;
end;
$$;

create function public.cfos_media_clear(p_tenant uuid,p_project uuid,p_asset uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform cfos_private.require_role(p_tenant,array['owner']);
  update public.multimedia_assets set cleared=true where (tenant_id,project_id,id)=(p_tenant,p_project,p_asset);
  return found;
end;
$$;

create function public.cfos_media_read(p_tenant uuid,p_project uuid,p_asset uuid)
returns text language sql stable security definer set search_path='' as $$
  select encode(b.payload,'base64') from cfos_private.multimedia_bytes b join public.multimedia_assets a using(tenant_id,project_id,id)
  where (b.tenant_id,b.project_id,b.id)=(p_tenant,p_project,p_asset)
    and exists (select 1 from public.memberships m where m.tenant_id=b.tenant_id and m.user_id=auth.uid()
      and (a.cleared or m.role in ('owner','editor')));
$$;

create function public.cfos_multimedia_write(p_tenant uuid,p_project uuid,p_publication uuid,p_version integer,
  p_action text,p_board jsonb default null)
returns integer language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  item public.publications%rowtype;
  current_board public.multimedia_boards%rowtype;
  scene jsonb;
  strategy integer;
  fingerprint text;
  next_version integer;
  funding jsonb;
begin
  actor := cfos_private.require_role(p_tenant,case when p_action='approve' then array['owner'] else array['owner','editor'] end);
  select * into item from public.publications where (tenant_id,project_id,id)=(p_tenant,p_project,p_publication)
    and format='Carousel' and deleted_at is null for update;
  if not found then raise exception 'Publication unavailable' using errcode='42501'; end if;
  fingerprint := md5(jsonb_build_array(item.title,item.body,item.format)::text);
  select * into current_board from public.multimedia_boards where (tenant_id,project_id,publication_id)=(p_tenant,p_project,p_publication)
    order by version desc limit 1;
  next_version := coalesce(current_board.version,0);
  if next_version is distinct from p_version then raise exception 'Stale board' using errcode='40001'; end if;
  if p_action='save' then
    if item.status not in ('idea','draft') or jsonb_typeof(p_board->'scenes') is distinct from 'array'
      or p_board->>'version' is distinct from '1' or octet_length(p_board::text) > 40000 then
      raise exception 'Expected a draft carousel and a valid board' using errcode='22023';
    end if;
    if jsonb_array_length(p_board->'scenes') not between 1 and 10 then raise exception 'Invalid scenes' using errcode='22023'; end if;
    select version into strategy from public.strategy_center_versions
      where (tenant_id,project_id,kind,status)=(p_tenant,p_project,'strategy','approved');
    if strategy is null then raise exception 'Approved strategy required' using errcode='23514'; end if;
    if coalesce(p_board->>'series','') <> '' and not exists (select 1 from public.storytelling_versions
      where (tenant_id,project_id,kind,stream::text)=(p_tenant,p_project,'series',p_board->>'series')) then
      raise exception 'Series unavailable' using errcode='42501';
    end if;
    next_version := next_version+1;
    insert into public.multimedia_boards(tenant_id,project_id,publication_id,version,strategy_version,copy_fingerprint,board,status,created_by)
      values(p_tenant,p_project,p_publication,next_version,strategy,fingerprint,p_board,'draft',actor);
    return next_version;
  end if;
  if item.status not in ('draft','in_review','approved') or current_board.copy_fingerprint is distinct from fingerprint
    or not ((p_action='submit' and current_board.status='draft') or (p_action='approve' and current_board.status='awaiting')) then
    raise exception 'Invalid visual transition' using errcode='22023';
  end if;
  if jsonb_array_length(current_board.board->'scenes') < 6 then raise exception 'Six scenes required' using errcode='23514'; end if;
  select public.cfos_story_public_report(p_tenant,p_project,p.stream,p.report_revision) into funding
    from public.storytelling_publications p where (p.tenant_id,p.project_id,p.publication_id)=(p_tenant,p_project,p_publication);
  for scene in select value from jsonb_array_elements(current_board.board->'scenes') loop
    if coalesce(length(btrim(scene->>'title')),0) not between 1 and 84 or
      coalesce(length(scene->>'body'),201)>200 or coalesce(length(scene->>'caption'),91)>90 or
      coalesce(scene->>'layout','') not in ('portrait-hook','fullscreen','editorial-light','editorial-dark','video-first','data-story','reflection','closing') or
      not exists (select 1 from public.multimedia_assets a where (a.tenant_id,a.project_id,a.id::text)=(p_tenant,p_project,scene->>'asset')
        and a.cleared and (a.mime<>'video/mp4' or (scene->>'start')::numeric+(scene->>'duration')::numeric<=a.seconds+.01)) then
      raise exception 'Visual asset or copy unavailable' using errcode='23514';
    end if;
    if funding is not null and concat(scene->>'title',scene->>'body',scene->>'caption',scene->>'emphasis') ~ '[[:digit:]]' then
      raise exception 'Report numbers must use public metrics' using errcode='23514';
    end if;
    if scene->>'metric' is not null and (funding is null or scene->>'metric' !~ '^[1-9][0-9]?$'
      or (scene->>'metric')::integer > jsonb_array_length(funding->'metrics')) then
      raise exception 'Invalid public metric' using errcode='23514';
    end if;
  end loop;
  update public.multimedia_boards set status=case when p_action='approve' then 'approved' else 'awaiting' end,
    approved_by=case when p_action='approve' then actor end,approved_at=case when p_action='approve' then now() end
    where (tenant_id,project_id,publication_id,version)=(p_tenant,p_project,p_publication,next_version);
  return next_version;
end;
$$;

create function cfos_private.require_visual_review()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  latest public.multimedia_boards%rowtype;
begin
  select * into latest from public.multimedia_boards
    where (tenant_id,project_id,publication_id)=(new.tenant_id,new.project_id,new.id) order by version desc limit 1;
  if found and (latest.status<>'approved' or latest.copy_fingerprint<>md5(jsonb_build_array(new.title,new.body,new.format)::text)) then
    raise exception 'Awaiting Visual Approval' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger require_visual_review before update of status on public.publications
  for each row when (old.status is distinct from new.status and new.status in ('scheduled','published'))
  execute function cfos_private.require_visual_review();

revoke all on function public.cfos_media_upload(uuid,uuid,text,text,text,text,integer,integer,numeric,text),
 public.cfos_media_read(uuid,uuid,uuid),public.cfos_media_clear(uuid,uuid,uuid),
 public.cfos_multimedia_write(uuid,uuid,uuid,integer,text,jsonb),cfos_private.require_visual_review()
 from public,anon,authenticated,service_role,cfos_telegram_worker,cfos_content_runner;
grant execute on function public.cfos_media_upload(uuid,uuid,text,text,text,text,integer,integer,numeric,text),
 public.cfos_media_read(uuid,uuid,uuid),public.cfos_media_clear(uuid,uuid,uuid),
 public.cfos_multimedia_write(uuid,uuid,uuid,integer,text,jsonb) to authenticated;
commit;
