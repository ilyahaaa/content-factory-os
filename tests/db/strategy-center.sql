begin;
create function pg_temp.assert_true(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception '%', message; end if;
end; $$;
create function pg_temp.assert_error(command text, expected text) returns void language plpgsql as $$
begin
  execute command;
  raise exception 'Expected SQLSTATE %', expected;
exception when others then
  if sqlstate <> expected then raise; end if;
end; $$;
\set tenant '60000000-0000-0000-0000-000000000010'
\set owner '60000000-0000-0000-0000-000000000001'
\set editor '60000000-0000-0000-0000-000000000002'
\set outsider '60000000-0000-0000-0000-000000000003'
select id as project from public.projects where tenant_id=:'tenant' and name='Strategy regression' \gset
select id as legacy from public.publications where title='Legacy strategy test draft' \gset
select jsonb_object_agg(field, case when field='daily_target' then '3' else 'Synthetic test value' end) ||
  '{
    "market":[{"finding":"Synthetic observation","source":"https://example.test/market","date":"2026-11-25","status":"candidate"}],
    "competitors":[{"name":"Synthetic competitor","accounts":"https://example.test/profile","niche":"Synthetic",
      "positioning":"Synthetic","audience":"Synthetic","platforms":"Threads","pillars":"Synthetic",
      "cadence":"Unknown","engagement":"Unavailable","hooks":"Unknown","strengths":"Unknown","weaknesses":"Unknown",
      "promotion":"Unknown","monetization":"Hypothesis only","date":"2026-11-25","source":"https://example.test/profile"}],
    "segments":[{"name":"Readers","needs":"Synthetic","motivation":"Synthetic","barriers":"Synthetic"}]
  }'::jsonb as strategy from unnest(cfos_private.strategy_center_missing('{}')) as fields(field) \gset
\set week '{"strategy_version":"2","week_start":"2026-11-23","entries":[{"topic":"Synthetic","format":"Threads text","channel":"threads","date":"2026-11-25","hook":"Hook","cta":"CTA","segment":"Readers","goal":"Goal","materials":"None","sources":"https://example.test/market"}]}'
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner')::text, true);
select pg_temp.assert_true((select body='Original draft body' and status='draft' from public.publications where id=:'legacy'), 'Legacy draft changed');
select public.cfos_apply_publication(:'tenant', :'project','submit', :'legacy',2);
select public.cfos_apply_publication(:'tenant', :'project','approve', :'legacy',3);
select public.cfos_apply_publication(:'tenant', :'project','schedule', :'legacy',4,p_date=>'2026-11-25');
select pg_temp.assert_true((public.cfos_mock_publish(:'tenant', :'project', :'legacy', 5)->>'status')='simulated', 'Mock should work with incomplete strategy');
select pg_temp.assert_true(public.cfos_approved_export(:'tenant', :'project', :'legacy', 5) is not null, 'Review export must remain available');
select pg_temp.assert_true(public.cfos_strategy_launch_export(:'tenant', :'project', :'legacy', 5) is null, 'Release export must be blocked');
select pg_temp.assert_error(format('select cfos_apply_publication(%L,%L,%L,%L,5)', :'tenant', :'project','publish', :'legacy'),'23514');

\set report '{"cadence":"weekly","observed_on":"2026-01-05","changes":"Synthetic observations","gaps":"Unknown","patterns":"No comparable outcomes","hypotheses":"Synthetic hypothesis","sources":"https://example.test/market"}'
select public.cfos_strategy_center_write(:'tenant', :'project','monitor',0,'save',:'report');
select pg_temp.assert_true(public.cfos_strategy_center_write(:'tenant', :'project','monitor',1,'save',:'report')=1, 'Equivalent report duplicated');
select pg_temp.assert_error(format('select cfos_strategy_center_write(%L,%L,%L,1,%L,%L)', :'tenant', :'project','monitor','save',
  :'report'::jsonb || '{"changes":"Duplicate period"}'),'40001');
select public.cfos_strategy_center_write(:'tenant', :'project','monitor',1,'save',:'report'::jsonb || '{"cadence":"monthly"}');
select pg_temp.assert_true((select count(*)=2 from public.strategy_center_versions where project_id=:'project' and kind='monitor'),
  'Weekly and monthly monitoring were not independent');

select public.cfos_strategy_center_write(:'tenant', :'project','strategy',0,'save','{"topic":"Partial interview"}');
select pg_temp.assert_error(format('select cfos_strategy_center_write(%L,%L,%L,1,%L)', :'tenant', :'project','strategy','submit'),'22023');
select public.cfos_strategy_center_write(:'tenant', :'project','strategy',1,'save',:'strategy');
select pg_temp.assert_error(format('select cfos_strategy_center_write(%L,%L,%L,1,%L)', :'tenant', :'project','strategy','submit'),'40001');
select public.cfos_strategy_center_write(:'tenant', :'project','strategy',2,'submit');
select set_config('request.jwt.claims', json_build_object('sub', :'editor')::text, true);
select pg_temp.assert_error(format('select cfos_strategy_center_write(%L,%L,%L,2,%L)', :'tenant', :'project','strategy','approve'),'42501');
select pg_temp.assert_error(format('select cfos_strategy_center_write(%L,%L,%L,0,%L,%L)', :'tenant', :'project','accounts','save','{}'),'42501');
select set_config('request.jwt.claims', json_build_object('sub', :'outsider')::text, true);
select pg_temp.assert_true((select count(*)=0 from public.strategy_center_versions where project_id=:'project'), 'Strategy leaked');
select pg_temp.assert_true((select count(*)=0 from public.strategy_center_events where project_id=:'project'), 'Strategy audit leaked');
select pg_temp.assert_error(format('select cfos_strategy_center_write(%L,%L,%L,2,%L)', :'tenant', :'project','strategy','approve'),'42501');

select set_config('request.jwt.claims', json_build_object('sub', :'owner')::text, true);
select public.cfos_strategy_center_write(:'tenant', :'project','strategy',2,'approve');
select public.cfos_strategy_center_write(:'tenant', :'project','week',0,'save',:'week');
select public.cfos_strategy_center_write(:'tenant', :'project','week',1,'submit');
select public.cfos_strategy_center_write(:'tenant', :'project','week',1,'return',p_note=>'Add second synthetic entry');
select public.cfos_strategy_center_write(:'tenant', :'project','week',1,'save',:'week'::jsonb || '{"note":"Synthetic revision"}');
select public.cfos_strategy_center_write(:'tenant', :'project','week',2,'submit');
select public.cfos_strategy_center_write(:'tenant', :'project','week',2,'approve');
select pg_temp.assert_true(public.cfos_strategy_launch_export(:'tenant', :'project', :'legacy',5) is null, 'Account confirmation must be required');
select public.cfos_strategy_center_write(:'tenant', :'project','accounts',0,'save','{"strategy_version":"2","accounts":"Synthetic account ready"}');
select pg_temp.assert_true(public.cfos_strategy_launch_export(:'tenant', :'project', :'legacy',4) is null, 'Stale publication release succeeded');
select pg_temp.assert_true(public.cfos_strategy_launch_export(:'tenant', :'project', :'legacy',5) is not null, 'Launch should be ready');
select public.cfos_strategy_center_write(:'tenant', :'project','strategy',2,'save',:'strategy'::jsonb || '{"topic":"Replacement"}');
select pg_temp.assert_true(public.cfos_strategy_launch_export(:'tenant', :'project', :'legacy',5) is not null, 'Draft replaced approved strategy');
select public.cfos_strategy_center_write(:'tenant', :'project','strategy',3,'submit');
select public.cfos_strategy_center_write(:'tenant', :'project','strategy',3,'approve');
select pg_temp.assert_true(public.cfos_strategy_launch_export(:'tenant', :'project', :'legacy',5) is null, 'Old plan or accounts satisfied new strategy');
select public.cfos_strategy_center_write(:'tenant', :'project','week',2,'save',:'week'::jsonb || '{"strategy_version":"3"}');
select public.cfos_strategy_center_write(:'tenant', :'project','week',3,'submit');
select public.cfos_strategy_center_write(:'tenant', :'project','week',3,'approve');
select public.cfos_strategy_center_write(:'tenant', :'project','accounts',1,'save','{"strategy_version":"3","accounts":"Synthetic account ready"}');
select public.cfos_apply_publication(:'tenant', :'project','publish', :'legacy',5);
select pg_temp.assert_true((select status='published' from public.publications where id=:'legacy'), 'Ready project could not record manual publish');
rollback;
