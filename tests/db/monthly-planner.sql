begin;
\set tenant '60000000-0000-0000-0000-000000000010'
\set owner '60000000-0000-0000-0000-000000000001'
\set editor '60000000-0000-0000-0000-000000000002'
\set outsider '60000000-0000-0000-0000-000000000003'
\set reviewer '60000000-0000-0000-0000-000000000004'
insert into auth.users(id) values(:'reviewer');
insert into public.memberships(tenant_id,user_id,role) values(:'tenant',:'reviewer','reviewer');
select id as project,(now() at time zone editorial_timezone)::date as today from public.projects
  where tenant_id=:'tenant' and name='Strategy regression' \gset
create function pg_temp.assert_true(ok boolean) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Monthly planner assertion failed'; end if; end;
$$;
create function pg_temp.reject(command text, expected text) returns void language plpgsql as $$
begin execute command; raise exception 'Expected SQLSTATE %',expected;
exception when others then if sqlstate <> expected then raise; end if;
end;
$$;
select jsonb_build_array(
  jsonb_build_object('day',:'today','format','Threads text','title','Two paths','hook','Where would you start?'),
  jsonb_build_object('day',:'today'::date+27,'format','Reels storyboard','title','Second walk','hook','One more step?')
) as items \gset
set local role authenticated;
select set_config('request.jwt.claims',json_build_object('sub',:'editor')::text,true);
select public.cfos_plan_drafts(:'tenant',:'project',1,:'today',:'items') as ids \gset
select pg_temp.assert_true(cardinality(:'ids'::uuid[])=2);
select pg_temp.assert_true((select count(*)=2 from public.publications where id=any(:'ids'::uuid[])
  and revision=3 and status='draft' and scheduled_on is null and planned_on is not null));
select set_config('request.jwt.claims',json_build_object('sub',:'owner')::text,true);
select pg_temp.assert_true(public.cfos_plan_drafts(:'tenant',:'project',1,:'today',:'items')=:'ids'::uuid[]);
select pg_temp.reject(format('select public.cfos_plan_drafts(%L,%L,2,%L,%L)',:'tenant',:'project',:'today',:'items'),'40001');
select pg_temp.reject(format('select public.cfos_plan_drafts(%L,%L,1,%L,%L)',:'tenant',:'project',:'today',
  jsonb_set(:'items'::jsonb,'{0,title}','"Different"')),'40001');
select pg_temp.reject(format('select public.cfos_plan_drafts(%L,%L,1,%L,%L)',:'tenant',:'project',:'today',
  jsonb_set(jsonb_set(:'items'::jsonb,'{0,day}',to_jsonb(:'today'::date+2)),'{1,day}',to_jsonb(:'today'::date+28))),'22023');
select pg_temp.assert_true(not exists(select from public.publications where project_id=:'project' and planned_on=:'today'::date+2));
select pg_temp.assert_true((select body='Original draft body' and status='draft' from public.publications where title='Legacy strategy test draft'));
select set_config('request.jwt.claims',json_build_object('sub',:'reviewer')::text,true);
select pg_temp.reject(format('select public.cfos_plan_drafts(%L,%L,1,%L,%L)',:'tenant',:'project',:'today',:'items'),'42501');
select set_config('request.jwt.claims',json_build_object('sub',:'outsider')::text,true);
select pg_temp.reject(format('select public.cfos_plan_drafts(%L,%L,1,%L,%L)',:'tenant',:'project',:'today',:'items'),'42501');
select pg_temp.assert_true(not exists(select from public.publications where id=any(:'ids'::uuid[])));
rollback;
