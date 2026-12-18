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
\if :{?storytelling}
\set report_stream '60000000-0000-0000-0000-000000000030'
\set report '{"period":"week","start":"2026-11-23","end":"2026-11-25","sources":["SECRET internal citation"],"metrics":[{"code":"debt","currency":"RUB","amount":"43123456","mode":"private"},{"code":"revenue","currency":"RUB","amount":"125551","mode":"rounded","rounding":"10000"},{"code":"investment_result","currency":"USD","amount":"900","baseline":"1000","mode":"percentage"},{"code":"expense","currency":"JPY","amount":"1245","mode":"exact"},{"code":"profit","currency":"EUR","amount":"987654","mode":"excluded"}]}'
select public.cfos_storytelling_save(:'tenant', :'project','report', :'report_stream',0,:'report');
select pg_temp.assert_true(public.cfos_story_public_report(:'tenant', :'project', :'report_stream',1) is null, 'Unapproved report leaked');
select set_config('request.jwt.claims', json_build_object('sub', :'editor')::text, true);
select pg_temp.assert_error(format('select cfos_storytelling_approve(%L,%L,%L,1)', :'tenant', :'project', :'report_stream'),'42501');
select set_config('request.jwt.claims', json_build_object('sub', :'owner')::text, true);
select public.cfos_storytelling_approve(:'tenant', :'project', :'report_stream',1);
select public.cfos_story_public_report(:'tenant', :'project', :'report_stream',1) as projection \gset
select pg_temp.assert_true(
  (:'projection'::jsonb->'metrics'->0->>'amount')='130000'
  and (:'projection'::jsonb->'metrics'->1->>'amount')='-10.0'
  and (:'projection'::jsonb->'metrics'->2->>'amount')='1245'
  and jsonb_array_length(:'projection'::jsonb->'metrics')=3
  and :'projection' !~ 'SECRET|43123456|987654|125551|baseline|1000"', 'Public projection contains or miscalculates a figure');
select pg_temp.assert_error(format('select cfos_story_produce(%L,%L,%L,1,%L,array[1,1,3])',
  :'tenant', :'project', :'report_stream','Carousel'),'22023');
select public.cfos_story_produce(:'tenant', :'project', :'report_stream',1,'Carousel',array[3,2,1]) as story_pub \gset
select pg_temp.assert_true(public.cfos_story_produce(:'tenant', :'project', :'report_stream',1,'Carousel')=:'story_pub', 'Duplicate content');
select pg_temp.assert_true((select body ~ '1300.00 RUB' and body ~ '-10.0 %' and body !~ '43123456|987654|SECRET'
  from public.publications where id=:'story_pub'), 'Generated copy leaked a private amount');
select pg_temp.assert_error(format('select cfos_apply_publication(%L,%L,%L,%L,2,p_title=>%L,p_body=>%L,p_format=>%L)',
  :'tenant', :'project','edit', :'story_pub','Financial report','99 RUB','Carousel'),'23514');
\if :{?multimedia}
select public.cfos_media_upload(:'tenant',:'project','PNG fixture','synthetic','Test fixture','image/png',1,1,0,
'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=') as media \gset
select jsonb_build_object('version',1,'series','',
  'scenes',(select jsonb_agg(jsonb_build_object('id', 'f' || n, 'title','Quiet financial progress','body','Recorded in the report',
    'caption','','layout','data-story','asset',:'media','metric',1,'start',0,'duration',3)) from generate_series(1,6) n)) as board \gset
select public.cfos_multimedia_write(:'tenant',:'project',:'story_pub',0,'save',:'board');
select pg_temp.assert_error(format('select cfos_multimedia_write(%L,%L,%L,0,%L,%L)',
  :'tenant',:'project',:'story_pub','save',:'board'),'40001');
select pg_temp.assert_error(format('select cfos_multimedia_write(%L,%L,%L,1,%L)',
  :'tenant',:'project',:'story_pub','submit'),'23514');
select public.cfos_media_clear(:'tenant',:'project',:'media');
select public.cfos_multimedia_write(:'tenant',:'project',:'story_pub',1,'submit');
select set_config('request.jwt.claims', json_build_object('sub', :'editor')::text, true);
select pg_temp.assert_error(format('select cfos_multimedia_write(%L,%L,%L,1,%L)',
  :'tenant',:'project',:'story_pub','approve'),'42501');
select set_config('request.jwt.claims', json_build_object('sub', :'outsider')::text, true);
select pg_temp.assert_true(public.cfos_media_read(:'tenant',:'project',:'media') is null, 'Private bytes crossed tenants');
select pg_temp.assert_true((select count(*)=0 from public.multimedia_boards where project_id=:'project'), 'Storyboard crossed tenants');
select set_config('request.jwt.claims', json_build_object('sub', :'owner')::text, true);
\endif
select public.cfos_apply_publication(:'tenant', :'project','submit', :'story_pub',2);
select public.cfos_apply_publication(:'tenant', :'project','approve', :'story_pub',3);
\if :{?multimedia}
select pg_temp.assert_error(format('select cfos_apply_publication(%L,%L,%L,%L,4,p_date=>%L)',
  :'tenant',:'project','schedule',:'story_pub','2026-11-25'),'23514');
select public.cfos_multimedia_write(:'tenant',:'project',:'story_pub',1,'approve');
\endif
select public.cfos_apply_publication(:'tenant', :'project','schedule', :'story_pub',4,p_date=>'2026-11-25');
select pg_temp.assert_true((public.cfos_mock_publish(:'tenant', :'project', :'story_pub',5)->>'status')='simulated', 'Mock failed');
select set_config('request.jwt.claims', json_build_object('sub', :'outsider')::text, true);
select pg_temp.assert_true((select count(*)=0 from public.storytelling_versions where project_id=:'project'), 'Cross-tenant report leak');
select pg_temp.assert_true(public.cfos_story_public_report(:'tenant', :'project', :'report_stream',1) is null, 'Cross-tenant projection leak');
select set_config('request.jwt.claims', json_build_object('sub', :'owner')::text, true);
select public.cfos_storytelling_save(:'tenant', :'project','report', :'report_stream',1,:'report'::jsonb || '{"sources":["Updated private citation"]}');
select pg_temp.assert_error(format('select cfos_storytelling_approve(%L,%L,%L,1)', :'tenant', :'project', :'report_stream'),'40001');
\endif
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
\if :{?private_media}
\set source '60000000-0000-0000-0000-000000000088'
select public.cfos_media_reserve(:'tenant',:'project',:'source','Fixture.MOV','synthetic','Fixture permission','video/quicktime',9000000) as object_key \gset
select pg_temp.assert_true(public.cfos_media_reserve(:'tenant',:'project',:'source','Fixture.MOV','synthetic','Fixture permission','video/quicktime',9000000)=:'object_key','Reservation is not idempotent');
select pg_temp.assert_error(format('select cfos_media_uploaded(%L,%L,%L)',:'tenant',:'project',:'source'),'23514');
insert into storage.objects values ('cfos-private-media',:'object_key','{"size":9000000}');
select set_config('request.jwt.claims', json_build_object('sub', :'outsider')::text, true);
select pg_temp.assert_true((select count(*)=0 from storage.objects where name=:'object_key'),'Cross-tenant Storage read');
select pg_temp.assert_true((select count(*)=0 from public.private_media_uploads where id=:'source'),'Cross-tenant upload leaked');
select pg_temp.assert_error(format('insert into storage.objects values (%L,%L,%L)', 'cfos-private-media',:'object_key','{"size":16}'),'42501');
select set_config('request.jwt.claims', json_build_object('sub', :'owner')::text, true);
select pg_temp.assert_true((select count(*)=1 from storage.objects where name=:'object_key'),'Owner could not see uploaded source');
select pg_temp.assert_true(public.cfos_media_uploaded(:'tenant',:'project',:'source'),'Source could not enter queue');
select pg_temp.assert_true(public.cfos_media_uploaded(:'tenant',:'project',:'source'),'Completing upload twice failed');
select pg_temp.assert_true((select count(*)=1 from public.private_media_jobs where asset=:'source'),'Upload completion duplicated the job');
select pg_temp.assert_error(format('select cfos_media_claim(%L,%L)',:'tenant',:'project'),'42501');
set local role service_role;
select public.cfos_media_claim(:'tenant',:'project') as claim \gset
select pg_temp.assert_true(:'claim'::jsonb->>'kind'='prepare','Worker did not claim prepare');
select pg_temp.assert_true(public.cfos_media_claim(:'tenant',:'project') is null,'Worker leased two jobs');
select pg_temp.assert_true(not public.cfos_media_finish(:'tenant',:'project',(:'claim'::jsonb->>'id')::uuid,gen_random_uuid(),null),'Stale token accepted');
select pg_temp.assert_true(public.cfos_media_finish(:'tenant',:'project',(:'claim'::jsonb->>'id')::uuid,(:'claim'::jsonb->>'token')::uuid,null,360,640,12,'video/mp4'),'Worker did not finish prepare');
set local role authenticated;
select public.cfos_apply_publication(:'tenant',:'project','create',p_title=>'Media renderer fixture',p_format=>'Carousel',p_initial_status=>'draft') as media_pub \gset
select public.cfos_media_clear(:'tenant',:'project',:'source');
select public.cfos_multimedia_write(:'tenant',:'project',:'media_pub',0,'save',
  jsonb_build_object('version',1,'scenes',jsonb_build_array(jsonb_build_object('asset',:'source','id','test'))));
\set overlay 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII='
select public.cfos_media_render(:'tenant',:'project',:'media_pub',1,0,'{}',:'overlay') as render \gset
select pg_temp.assert_true(public.cfos_media_render(:'tenant',:'project',:'media_pub',1,0,'{}',:'overlay')=:'render','Render was not idempotent');
select pg_temp.assert_error(format('select cfos_media_delete(%L,%L,%L)',:'tenant',:'project',:'source'),'23514');
set local role service_role;
select public.cfos_media_claim(:'tenant',:'project') as render_claim \gset
select pg_temp.assert_true(:'render_claim'::jsonb->>'kind'='render','Render was not leased');
reset role;
update public.private_media_jobs set lease_until=now()-interval '1 second',attempts=3 where id=:'render';
set local role service_role;
select pg_temp.assert_true(public.cfos_media_claim(:'tenant',:'project') is null,'An exhausted job was reclaimed');
set local role authenticated;
select pg_temp.assert_true((select state='failed' and detail='timeout' from public.private_media_jobs where id=:'render'),'Timed-out job did not become failed');
\endif
\if :{?rc}
\set dated '60000000-0000-0000-0000-000000000040'
\set rates1 'https://www.cbr.ru/scripts/XML_daily.asp?date_req=29/12/2024'
\set rates2 'https://www.cbr.ru/scripts/XML_daily.asp?date_req=10/01/2025'
\set report_fx '{"period":"week","start":"2026-11-23","end":"2026-11-25","sources":["PRIVATE SOURCE"],"metrics":[{"code":"debt","currency":"RUB","mode":"private","amount":"91300039"},{"code":"debt_change","currency":"RUB","mode":"exact","amount":"-10000000"},{"code":"contributions","currency":"USD","mode":"rounded","amount":"14400","rounding":"1000"},{"code":"interest","currency":"USD","mode":"exact","amount":"125"},{"code":"investment_result","currency":"RUB","mode":"percentage","amount":"120","baseline":"100"},{"code":"fx_revaluation","currency":"USD","mode":"excluded","amount":"5549713"}]}'
select public.cfos_apply_publication(:'tenant',:'project','create',p_title=>'Pre-FX price fixture',p_format=>'Threads text',p_initial_status=>'draft') as old_price \gset
select public.cfos_apply_publication(:'tenant',:'project','edit',:'old_price',1,'Pre-FX price fixture','It cost 300 RUB','Threads text');
select public.cfos_apply_publication(:'tenant',:'project','submit',:'old_price',2);
select public.cfos_apply_publication(:'tenant',:'project','approve',:'old_price',3);
select public.cfos_apply_publication(:'tenant',:'project','schedule',:'old_price',4,p_date=>'2026-11-25');
select pg_temp.assert_true(public.cfos_strategy_launch_export(:'tenant',:'project',:'old_price',5) is not null,'Pre-FX release lost');
select pg_temp.assert_true(public.cfos_currency_save(:'tenant',:'project',0,'RUB','RUB/USD','USD','cbr','2024-12-29','101.6797',:'rates1',500)=1,'Missing FX version');
select pg_temp.assert_true(public.cfos_strategy_launch_export(:'tenant',:'project',:'old_price',5) is null and
  public.cfos_approved_export(:'tenant',:'project',:'old_price',5)->>'body'='It cost 300 RUB','Old snapshot changed or entered USD release');
select pg_temp.assert_error(format('select cfos_currency_save(%L,%L,0,%L,%L,%L,%L,%L,%L,%L,500)',
  :'tenant',:'project','RUB','RUB/USD','USD','cbr','2024-12-29','101.6797',:'rates1'),'40001');
select pg_temp.assert_true(public.cfos_owner_time_save(:'tenant',:'project','2026-01-02',36,29),'Owner time not saved');
select pg_temp.assert_true(public.cfos_owner_time_save(:'tenant',:'project','2026-01-02',42,31),'Owner time not updated');
select pg_temp.assert_true((select count(*)=1 and max(minutes)=42 and max(operations)=31 from public.owner_editorial_time where project_id=:'project'),'Daily time was duplicated');
select pg_temp.assert_error(format('select cfos_story_produce(%L,%L,%L,1,%L)',:'tenant',:'project',:'report_stream','Reels storyboard'),'23514');
select pg_temp.assert_true(public.cfos_storytelling_save(:'tenant',:'project','report',:'dated',0,:'report_fx')=1,'Initial currency report');
select pg_temp.assert_true(public.cfos_story_public_report(:'tenant',:'project',:'dated',1) is null,'Unapproved currency report read');
select public.cfos_storytelling_approve(:'tenant',:'project',:'dated',1);
select public.cfos_story_public_report(:'tenant',:'project',:'dated',1) as historical \gset
select pg_temp.assert_true((:'historical'::jsonb->'metrics'->0->>'amount')='-98500' and
  (:'historical'::jsonb->'metrics'->0->>'mode')='rounded' and
  (:'historical'::jsonb->'metrics'->1->>'amount')='14000' and
  (:'historical'::jsonb->'metrics'->2->>'amount')='125' and
  (:'historical'::jsonb->'metrics'->3->>'amount')='20.0' and
  jsonb_array_length(:'historical'::jsonb->'metrics')=4 and
  :'historical' !~ 'PRIVATE|91300039|5549713|baseline|rub_per_usd|2024-12-29|RUB', 'Converted public projection leaked or rounded incorrectly');
select public.cfos_story_produce(:'tenant',:'project',:'dated',1,'Threads text') as forex_publication \gset
select pg_temp.assert_true((select body ~ 'Actual change in debt - -985.00 USD' and body ~ 'Interest - 1.25 USD'
  from public.publications where id=:'forex_publication'),'Approved USD did not reach publication copy');
select pg_temp.assert_true(public.cfos_currency_save(:'tenant',:'project',1,'RUB','RUB/USD','USD','manual','2025-01-10','102.2911',:'rates2',500)=2,'Manual rate version not saved');
select pg_temp.assert_true(public.cfos_storytelling_save(:'tenant',:'project','report',:'dated',1,:'report_fx',2)=2,'Change of rate did not create a report revision');
select public.cfos_storytelling_approve(:'tenant',:'project',:'dated',2);
select pg_temp.assert_true(public.cfos_story_public_report(:'tenant',:'project',:'dated',1)=:'historical'::jsonb and
  public.cfos_story_public_report(:'tenant',:'project',:'dated',2)->'metrics'->0->>'amount'='-98000','Historical snapshot changed');
select pg_temp.assert_true((select currency_version=1 from public.storytelling_versions
  where project_id=:'project' and stream=:'dated' and revision=1),'Report lost its original rate version');
select pg_temp.assert_error(format('select cfos_storytelling_save(%L,%L,%L,%L,2,%L,2)',:'tenant',:'project','report',:'dated',
  :'report_fx'::jsonb || '{"start":"2025-01-01","end":"2025-01-09"}'),'22023');
select public.cfos_apply_publication(:'tenant',:'project','create',p_title=>'Price fixture',p_format=>'Threads text',p_initial_status=>'draft') as price \gset
select public.cfos_apply_publication(:'tenant',:'project','edit',:'price',1,'Price fixture','It cost 300 рублей','Threads text');
select pg_temp.assert_error(format('select cfos_apply_publication(%L,%L,%L,%L,2)',:'tenant',:'project','submit',:'price'),'23514');
select set_config('request.jwt.claims', json_build_object('sub', :'editor')::text, true);
select pg_temp.assert_true((select count(*)=0 from public.owner_editorial_time where project_id=:'project'),'Owner time leaked to editor');
select pg_temp.assert_error(format('select cfos_owner_time_save(%L,%L,%L,60,20)',:'tenant',:'project','2026-01-02'),'42501');
select pg_temp.assert_error(format('select cfos_currency_save(%L,%L,2,%L,%L,%L,%L,%L,%L,%L,500)',
  :'tenant',:'project','RUB','RUB/USD','USD','manual','2025-01-10','102.2911',:'rates2'),'42501');
select set_config('request.jwt.claims', json_build_object('sub', :'outsider')::text, true);
select pg_temp.assert_true((select count(*)=0 from public.project_currency_versions where project_id=:'project'),'Historical rate leaked across organizations');
select pg_temp.assert_true(public.cfos_story_public_report(:'tenant',:'project',:'dated',2) is null,'Converted report crossed organizations');
\endif
rollback;
