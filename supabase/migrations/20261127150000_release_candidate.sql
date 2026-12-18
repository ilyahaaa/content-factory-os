begin;

create table public.project_currency_versions (
  tenant_id uuid not null, project_id uuid not null, version integer not null check(version>0),
  base_currency text not null check(base_currency in ('RUB','USD')),
  reporting_currency text not null check(reporting_currency in ('RUB','USD','RUB/USD')),
  public_currency text not null check(public_currency in ('RUB','USD')),
  source text not null check(source in ('cbr','manual')), rate_date date not null,
  rub_per_usd text not null check(case when rub_per_usd ~ '^(0|[1-9][0-9]{0,3})([.][0-9]{1,8})?$'
    then rub_per_usd::numeric > 0 else false end),
  source_url text not null check(length(source_url)<=350 and source_url ~ '^https://[^/@[:space:]]+([/?]|$)' and position('#' in source_url)=0),
  public_step integer not null check(public_step between 100 and 100000000),
  created_at timestamptz not null default now(), created_by uuid not null,
  primary key(tenant_id,project_id,version),
  foreign key(tenant_id,project_id) references public.projects
);

create table public.owner_editorial_time (
  tenant_id uuid not null, project_id uuid not null, owner_id uuid not null, day date not null,
  minutes integer not null check(minutes between 0 and 1440),
  operations integer not null check(operations between 0 and 300), updated_at timestamptz not null default now(),
  primary key(tenant_id,project_id,owner_id,day),
  foreign key(tenant_id,project_id) references public.projects
);

alter table public.project_currency_versions enable row level security;
alter table public.owner_editorial_time enable row level security;
revoke all on public.project_currency_versions,public.owner_editorial_time
  from public,anon,authenticated,service_role,cfos_content_runner,cfos_telegram_worker;
grant select on public.project_currency_versions,public.owner_editorial_time to authenticated;
create policy currency_config_read on public.project_currency_versions for select to authenticated using (
  exists (select 1 from public.memberships m where m.tenant_id=project_currency_versions.tenant_id and m.user_id=auth.uid()
    and m.role in ('owner','editor')));
create policy owner_time_read on public.owner_editorial_time for select to authenticated using (
  owner_id=auth.uid() and exists (select 1 from public.memberships m where m.tenant_id=owner_editorial_time.tenant_id
    and m.user_id=auth.uid() and m.role='owner'));

create function public.cfos_currency_save(p_tenant uuid,p_project uuid,p_version integer,p_base text,p_reporting text,p_public text,
  p_source text,p_date date,p_rate text,p_url text,p_step integer)
returns integer language plpgsql security definer set search_path='' as $$
declare
  actor uuid := cfos_private.require_role(p_tenant,array['owner']);
  previous public.project_currency_versions%rowtype;
  latest integer;
begin
  perform 1 from public.projects where (tenant_id,id)=(p_tenant,p_project) for update;
  if not found then raise exception 'Project unavailable.' using errcode='42501'; end if;
  select * into previous from public.project_currency_versions where (tenant_id,project_id)=(p_tenant,p_project)
    order by version desc limit 1;
  latest := coalesce(previous.version,0);
  if p_version is distinct from latest then raise exception 'Stale currency settings.' using errcode='40001'; end if;
  if p_date is null or p_date not between date '1998-01-01' and current_date
    or (p_source='cbr' and p_url is distinct from
        'https://www.cbr.ru/scripts/XML_daily.asp?date_req='||to_char(p_date,'DD/MM/YYYY')) then
    raise exception 'Invalid exchange-rate provenance.' using errcode='22023';
  end if;
  if latest>0 and
    (previous.base_currency,previous.reporting_currency,previous.public_currency,previous.source,previous.rate_date,
      previous.rub_per_usd,previous.source_url,previous.public_step)
    is not distinct from (p_base,p_reporting,p_public,p_source,p_date,p_rate,p_url,p_step) then return latest; end if;
  insert into public.project_currency_versions(tenant_id,project_id,version,base_currency,reporting_currency,public_currency,
    source,rate_date,rub_per_usd,source_url,public_step,created_by)
    values(p_tenant,p_project,latest+1,p_base,p_reporting,p_public,p_source,p_date,p_rate,p_url,p_step,actor);
  return latest+1;
end;
$$;

create function public.cfos_owner_time_save(p_tenant uuid,p_project uuid,p_day date,p_minutes integer,p_operations integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid := cfos_private.require_role(p_tenant,array['owner']); local_day date;
begin
  select (now() at time zone editorial_timezone)::date into local_day
  from public.projects where (tenant_id,id)=(p_tenant,p_project);
  if not found then raise exception 'Project unavailable.' using errcode='42501'; end if;
  if p_day is null or p_day not between date '2000-01-01' and local_day then
    raise exception 'Invalid tracking day.' using errcode='22023'; end if;
  insert into public.owner_editorial_time(tenant_id,project_id,owner_id,day,minutes,operations)
    values(p_tenant,p_project,actor,p_day,p_minutes,p_operations)
  on conflict(tenant_id,project_id,owner_id,day) do update
    set minutes=excluded.minutes,operations=excluded.operations,updated_at=now();
  return true;
end;
$$;

alter table public.storytelling_versions add column currency_version integer,
  add constraint story_currency_version foreign key(tenant_id,project_id,currency_version)
  references public.project_currency_versions;

-- Preserve the original routines for a rollback on an untouched copy and for legacy projections.
alter function public.cfos_storytelling_save(uuid,uuid,text,uuid,integer,jsonb) rename to cfos_storytelling_save_before_rc;
alter function public.cfos_story_public_report(uuid,uuid,uuid,integer) rename to cfos_story_public_report_before_rc;
alter function public.cfos_story_produce(uuid,uuid,uuid,integer,text,integer[]) rename to cfos_story_produce_before_rc;
alter function cfos_private.valid_story_report(jsonb) rename to valid_story_report_before_rc;
revoke all on function public.cfos_storytelling_save_before_rc(uuid,uuid,text,uuid,integer,jsonb),
  public.cfos_story_public_report_before_rc(uuid,uuid,uuid,integer),
  public.cfos_story_produce_before_rc(uuid,uuid,uuid,integer,text,integer[]) from authenticated;

create function cfos_private.valid_story_report(p jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare metric jsonb;
begin
  if coalesce(p->>'period','') not in ('week','month','quarter','year')
    or coalesce(p->>'start','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(p->>'end','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (p->>'start')::date > (p->>'end')::date
    or jsonb_typeof(p->'metrics') is distinct from 'array' then return false; end if;
  if jsonb_array_length(p->'metrics') not between 1 and 30 then return false; end if;
  for metric in select value from jsonb_array_elements(p->'metrics') loop
    if coalesce(metric->>'code','') not in ('debt','debt_change','savings','contributions','investment_result','fx_revaluation',
      'revenue','expense','profit','interest','principal','payment')
      or coalesce(metric->>'mode','') not in ('private','exact','rounded','percentage','excluded')
      or coalesce(metric->>'currency','') not in ('RUB','USD','EUR','GBP','JPY','KZT')
      or coalesce(metric->>'amount','') !~ '^-?[0-9]{1,15}$' then return false; end if;
    if metric->>'mode'='percentage' and coalesce(metric->>'baseline','') !~ '^[1-9][0-9]{0,14}$' then return false; end if;
    if metric->>'mode'='rounded' and coalesce(metric->>'rounding','') !~ '^[1-9][0-9]{0,8}$' then return false; end if;
  end loop;
  return not exists (select 1 from jsonb_array_elements(p->'metrics') tt(m)
    group by m->>'code',m->>'currency' having count(*)>1);
end;
$$;

create function public.cfos_storytelling_save(p_tenant uuid,p_project uuid,p_kind text,p_stream uuid,
  p_revision integer,p_content jsonb,p_currency_version integer default null)
returns integer language plpgsql security definer set search_path='' as $$
declare
  actor uuid := cfos_private.require_role(p_tenant,array['owner','editor']);
  active_version integer;
  previous public.storytelling_versions%rowtype;
  fx public.project_currency_versions%rowtype;
  latest integer;
begin
  if p_kind is distinct from 'report' then
    return public.cfos_storytelling_save_before_rc(p_tenant,p_project,p_kind,p_stream,p_revision,p_content);
  end if;
  perform 1 from public.projects where (tenant_id,id)=(p_tenant,p_project) for update;
  if not found then raise exception 'Project unavailable.' using errcode='42501'; end if;
  select version into active_version from public.strategy_center_versions
    where (tenant_id,project_id,kind,status)=(p_tenant,p_project,'strategy','approved');
  if active_version is null then raise exception 'An approved strategy is required.' using errcode='23514'; end if;
  if p_stream is null or jsonb_typeof(p_content) is distinct from 'object' or octet_length(p_content::text)>48000
    or not cfos_private.valid_story_report(p_content) then raise exception 'Invalid report.' using errcode='22023'; end if;
  select * into fx from public.project_currency_versions where (tenant_id,project_id)=(p_tenant,p_project)
    and (p_currency_version is null or version=p_currency_version) order by version desc limit 1;
  if p_currency_version is not null and fx.version is null then
    raise exception 'Currency version unavailable.' using errcode='22023'; end if;
  if fx.version is not null then
    if exists (select 1 from jsonb_array_elements(p_content->'metrics') input(m)
      where jsonb_typeof(m->'amount') is distinct from 'string' or (
        m->>'mode' in ('exact','rounded') and (m->>'currency' not in ('RUB','USD')
        or (m->>'currency'<>fx.public_currency and fx.rate_date>(p_content->>'end')::date))))
      or exists (select 1 from jsonb_array_elements(p_content->'metrics') input(m)
        where m->>'mode' in ('exact','rounded','percentage') group by m->>'code' having count(*)>1) then
      raise exception 'Check reporting currency, effective date, and unique public metric codes.' using errcode='22023';
    end if;
  end if;
  select * into previous from public.storytelling_versions
    where (tenant_id,project_id,kind,stream)=(p_tenant,p_project,p_kind,p_stream) order by revision desc limit 1;
  latest := coalesce(previous.revision,0);
  if p_revision is distinct from latest then raise exception 'Stale document.' using errcode='40001'; end if;
  if previous.content=p_content and previous.currency_version is not distinct from fx.version
    and previous.strategy_version=active_version then return latest; end if;
  insert into public.storytelling_versions(tenant_id,project_id,kind,stream,revision,strategy_version,content,created_by,currency_version)
    values(p_tenant,p_project,p_kind,p_stream,latest+1,active_version,p_content,actor,fx.version);
  return latest+1;
end;
$$;

create function cfos_private.public_currency_amount(metric jsonb, target text, rub_per_usd numeric, target_step integer)
returns text language plpgsql immutable set search_path='' as $$
declare
  amount numeric := (metric->>'amount')::numeric;
  mode text := metric->>'mode';
  source text := metric->>'currency';
  source_step numeric;
begin
  if mode='percentage' then return round(100*(amount-(metric->>'baseline')::numeric)/(metric->>'baseline')::numeric,1)::text; end if;
  if mode='rounded' then
    source_step := (metric->>'rounding')::numeric;
    amount := sign(amount)*div(2*abs(amount)+source_step,2*source_step)*source_step;
  end if;
  if source<>target then
    -- Round once in the target minor units and avoid numeric division close to a half-step.
    if source='RUB' then return (sign(amount)*div(2*abs(amount)+rub_per_usd*target_step,2*rub_per_usd*target_step)*target_step)::text; end if;
    return (sign(amount)*div(2*abs(amount)*rub_per_usd+target_step,2*target_step)*target_step)::text;
  end if;
  if mode='rounded' then amount := sign(amount)*div(2*abs(amount)+target_step,2*target_step)*target_step; end if;
  return amount::text;
end;
$$;

create function public.cfos_story_public_report(p_tenant uuid,p_project uuid,p_stream uuid,p_revision integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare report public.storytelling_versions%rowtype; fx public.project_currency_versions%rowtype;
begin
  if not cfos_private.is_member(p_tenant) then return null; end if;
  select * into report from public.storytelling_versions
    where (tenant_id,project_id,kind,stream,revision)=(p_tenant,p_project,'report',p_stream,p_revision) and approved_at is not null;
  if not found then return null; end if;
  if report.currency_version is null then
    return public.cfos_story_public_report_before_rc(p_tenant,p_project,p_stream,p_revision);
  end if;
  select * into strict fx from public.project_currency_versions
    where (tenant_id,project_id,version)=(p_tenant,p_project,report.currency_version);
  return jsonb_build_object('version',report.revision,'start',report.content->>'start','end',report.content->>'end','metrics',
    coalesce((select jsonb_agg(jsonb_build_object('code',m->>'code',
      'currency',case when m->>'mode'='percentage' then '%' else fx.public_currency end,
      'mode',case when m->>'mode'='percentage' then 'percentage'
        when m->>'currency'<>fx.public_currency then 'rounded' else m->>'mode' end,
      'amount',cfos_private.public_currency_amount(m,fx.public_currency,fx.rub_per_usd::numeric,fx.public_step)) order by pos)
      from jsonb_array_elements(report.content->'metrics') with ordinality as inputs(m,pos)
      where m->>'mode' in ('exact','rounded','percentage')), '[]'::jsonb));
end;
$$;

create function public.cfos_story_produce(p_tenant uuid,p_project uuid,p_stream uuid,p_revision integer,p_format text,p_order integer[] default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := cfos_private.require_role(p_tenant,array['owner','editor']);
  report jsonb;
  strategy integer;
  weekly integer;
  publication uuid;
  body text;
  title text;
  language text;
  labels jsonb;
begin
  perform 1 from public.projects where (tenant_id,id)=(p_tenant,p_project) for update;
  if not found then raise exception 'Project unavailable.' using errcode = '42501'; end if;
  select publication_id into publication from public.storytelling_publications
    where (tenant_id,project_id,stream,report_revision,content_format)=(p_tenant,p_project,p_stream,p_revision,p_format);
  if publication is not null then return publication; end if;
  if p_format is null or p_format not in ('Threads text','Carousel','Reels storyboard') then
    raise exception 'Unsupported content format.' using errcode = '22023';
  end if;
  if exists (select 1 from public.project_currency_versions where (tenant_id,project_id)=(p_tenant,p_project))
    and exists (select 1 from public.storytelling_versions r
      where (r.tenant_id,r.project_id,r.kind,r.stream,r.revision)=(p_tenant,p_project,'report',p_stream,p_revision)
        and (r.currency_version is null or exists (select 1 from public.project_currency_versions f
          where (f.tenant_id,f.project_id,f.version)=(p_tenant,p_project,r.currency_version)
          and f.public_currency is distinct from (select v.public_currency from public.project_currency_versions v
            where (v.tenant_id,v.project_id)=(p_tenant,p_project) order by version desc limit 1)))) then
    raise exception 'Save and approve a report with the current public currency.' using errcode='23514';
  end if;
  report := public.cfos_story_public_report(p_tenant,p_project,p_stream,p_revision);
  if report is null or jsonb_array_length(report->'metrics') = 0 then
    raise exception 'An approved report with public metrics is required.' using errcode = '23514';
  end if;
  if p_order is not null and (
    cardinality(p_order) <> jsonb_array_length(report->'metrics') or
    array(select i from unnest(p_order) as items(i) order by i) <>
      array(select generate_series(1,jsonb_array_length(report->'metrics')))
  ) then raise exception 'Invalid public metric order.' using errcode = '22023'; end if;
  select strategy_version into strategy from public.storytelling_versions
    where (tenant_id,project_id,kind,stream,revision)=(p_tenant,p_project,'report',p_stream,p_revision);
  if not exists (select 1 from public.strategy_center_versions
    where (tenant_id,project_id,kind,version,status)=(p_tenant,p_project,'strategy',strategy,'approved')) then
    raise exception 'Report strategy is no longer current.' using errcode = '40001';
  end if;
  select version into weekly from public.strategy_center_versions
    where (tenant_id,project_id,kind,status)=(p_tenant,p_project,'week','approved')
      and content->>'strategy_version'=strategy::text
      and ((report->>'end')::date between (content->>'week_start')::date and (content->>'week_start')::date + 6)
    order by version desc limit 1;
  if weekly is null then raise exception 'The report end requires an approved weekly plan.' using errcode = '23514'; end if;
  select editorial_profile->>'language' into language from public.brand_configurations
    where (tenant_id,project_id)=(p_tenant,p_project);
  if language = 'ru' then
    title := 'Финансовый отчёт';
    labels := '{"debt":"Остаток долга","debt_change":"Фактическое изменение долга","fx_revaluation":"Валютная переоценка","savings":"Накопления","contributions":"Взносы","investment_result":"Результат инвестиций","revenue":"Доходы","expense":"Расходы","profit":"Прибыль","interest":"Проценты","principal":"Основной долг","payment":"Платежи"}';
  else
    title := 'Financial report';
    labels := '{"debt":"Outstanding debt","debt_change":"Actual change in debt","fx_revaluation":"Currency revaluation","savings":"Savings","contributions":"Contributions","investment_result":"Investment result","revenue":"Revenue","expense":"Expenses","profit":"Profit","interest":"Interest","principal":"Principal","payment":"Payments"}';
  end if;
  select string_agg((labels->>(metric->>'code')) || ' - ' ||
    case when metric->>'currency' in ('%', 'JPY') then metric->>'amount'
      else round((metric->>'amount')::numeric / 100, 2)::text end || ' ' || (metric->>'currency'),
    case when p_format='Threads text' then E'\n' else E'\n\n' end order by coalesce(array_position(p_order,pos::integer),pos::integer))
    into body from jsonb_array_elements(report->'metrics') with ordinality as metrics(metric,pos);
  if p_format='Threads text' and char_length(body) > 500 then
    raise exception 'The public figures exceed the Threads limit.' using errcode = '22023';
  end if;
  publication := cfos_private.apply_publication_as(actor,p_tenant,p_project,'create',
    p_title=>title,p_format=>p_format,p_initial_status=>'draft');
  perform cfos_private.apply_publication_as(actor,p_tenant,p_project,'edit',publication,1,title,body,p_format);
  insert into public.storytelling_publications(tenant_id,project_id,publication_id,stream,report_revision,week_version,content_format)
    values(p_tenant,p_project,publication,p_stream,p_revision,weekly,p_format);
  return publication;
end;
$$;

-- For manually written material, catch common foreign price markers at the same transitions used by Stage and Telegram.
-- Arbitrary wording and prices inside author-owned media still require editorial review.
create function cfos_private.non_usd_price(value text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(value,'') ~* (
    '[₽€£¥₸]|[[:digit:]][[:space:] ]*(руб([.]|лей|ля|ль)?|rub|eur|gbp|jpy|kzt|r(o)?ubles?|euros?|pounds?|yen|tenge)\M' ||
    '|\m(rub|eur|gbp|jpy|kzt)[[:space:] ]*[[:digit:]]'
  );
$$;

-- Guard a scheduled item that was already approved before USD was configured.
alter function public.cfos_strategy_launch_export(uuid,uuid,uuid,integer) rename to cfos_strategy_launch_export_before_rc;
revoke all on function public.cfos_strategy_launch_export_before_rc(uuid,uuid,uuid,integer) from authenticated;

create function public.cfos_strategy_launch_export(p_tenant uuid,p_project uuid,p_publication uuid,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare output jsonb;
begin
  output:=public.cfos_strategy_launch_export_before_rc(p_tenant,p_project,p_publication,p_revision);
  if output is not null and cfos_private.non_usd_price(concat_ws(' ',output->>'title',output->>'body'))
    and (select public_currency from public.project_currency_versions where (tenant_id,project_id)=(p_tenant,p_project)
      order by version desc limit 1)='USD' then return null; end if;
  return output;
end;
$$;

create function cfos_private.cfos_guard_currency_copy()
returns trigger language plpgsql security definer set search_path='' as $$
declare target text;
begin
  if (tg_table_name='publications' and new.status in ('in_review','approved','scheduled','published'))
    or (tg_table_name='multimedia_boards' and new.status in ('awaiting','approved')) then
    select public_currency into target from public.project_currency_versions
      where (tenant_id,project_id)=(new.tenant_id,new.project_id) order by version desc limit 1;
    if target='USD' then
      if tg_table_name='publications' then
        if cfos_private.non_usd_price(concat_ws(' ',new.title,new.body)) then
          raise exception 'Public price must use USD.' using errcode='23514';
        end if;
      elsif exists (select 1 from jsonb_array_elements(new.board->'scenes') scenes(scene)
        where cfos_private.non_usd_price(concat_ws(' ',scene->>'title',scene->>'body',scene->>'caption',scene->>'emphasis'))) then
        raise exception 'Public caption must use USD.' using errcode='23514';
      end if;
    end if;
  end if;
  return new;
end;
$$;
create trigger cfos_guard_currency_copy before update of status on public.publications
  for each row when (old.status is distinct from new.status) execute function cfos_private.cfos_guard_currency_copy();
create trigger cfos_guard_currency_visual before update of status on public.multimedia_boards
  for each row when (old.status is distinct from new.status) execute function cfos_private.cfos_guard_currency_copy();

revoke all on function public.cfos_currency_save(uuid,uuid,integer,text,text,text,text,date,text,text,integer),
  public.cfos_owner_time_save(uuid,uuid,date,integer,integer),cfos_private.valid_story_report(jsonb),
  public.cfos_storytelling_save(uuid,uuid,text,uuid,integer,jsonb,integer),
  public.cfos_story_public_report(uuid,uuid,uuid,integer),public.cfos_story_produce(uuid,uuid,uuid,integer,text,integer[]),
  public.cfos_strategy_launch_export(uuid,uuid,uuid,integer),cfos_private.public_currency_amount(jsonb,text,numeric,integer),cfos_private.non_usd_price(text),cfos_private.cfos_guard_currency_copy()
  from public,anon,authenticated,service_role,cfos_content_runner,cfos_telegram_worker;
grant execute on function public.cfos_currency_save(uuid,uuid,integer,text,text,text,text,date,text,text,integer),
  public.cfos_owner_time_save(uuid,uuid,date,integer,integer),
  public.cfos_storytelling_save(uuid,uuid,text,uuid,integer,jsonb,integer),
  public.cfos_story_public_report(uuid,uuid,uuid,integer),public.cfos_story_produce(uuid,uuid,uuid,integer,text,integer[]),
  public.cfos_strategy_launch_export(uuid,uuid,uuid,integer) to authenticated;
commit;
