begin;
create function pg_temp.check_that(p_ok boolean, p_message text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception '%', p_message; end if;
end;
$$;
create function pg_temp.reject_sql(p_sql text, p_code text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Expected SQLSTATE % for %', p_code, p_sql;
exception when others then
  if sqlstate <> p_code then raise; end if;
end;
$$;

\set tenant_a 'aaaaaaaa-0000-0000-0000-000000000001'
\set tenant_b 'bbbbbbbb-0000-0000-0000-000000000002'
\set owner_a '10000000-0000-0000-0000-000000000001'
\set owner_b '10000000-0000-0000-0000-000000000002'
\set editor_a '10000000-0000-0000-0000-000000000003'
\set reviewer_a '10000000-0000-0000-0000-000000000004'
\set outsider '10000000-0000-0000-0000-000000000005'
\set editor_b '10000000-0000-0000-0000-000000000006'

insert into auth.users values (:'owner_a'), (:'owner_b'), (:'editor_a'), (:'reviewer_a'), (:'outsider'), (:'editor_b');
insert into public.tenants (id, name) values (:'tenant_a', 'Organization A'), (:'tenant_b', 'Organization B');
insert into public.memberships (tenant_id, user_id, role) values
  (:'tenant_a', :'owner_a', 'owner'), (:'tenant_a', :'editor_a', 'editor'),
  (:'tenant_a', :'reviewer_a', 'reviewer'), (:'tenant_b', :'owner_b', 'owner'),
  (:'tenant_b', :'editor_b', 'editor'), (:'tenant_b', :'owner_a', 'editor');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a')::text, true);
select public.cfos_create_project(:'tenant_a', 'Project A', 'Audience A', 'Voice A') as project_a \gset

select set_config('request.jwt.claims', json_build_object('sub', :'owner_b')::text, true);
select public.cfos_create_project(:'tenant_b', 'Project B', 'Audience B', 'Voice B') as project_b \gset
select public.cfos_apply_publication(:'tenant_b', :'project_b', 'create',
  p_title => 'Draft B', p_format => 'Carousel', p_initial_status => 'draft') as pub_b \gset
select public.cfos_apply_publication(:'tenant_b', :'project_b', 'edit', :'pub_b', 1, 'Draft B', 'Copy B', 'Carousel');
select public.cfos_apply_publication(:'tenant_b', :'project_b', 'submit', :'pub_b', 2);
select public.cfos_apply_publication(:'tenant_b', :'project_b', 'approve', :'pub_b', 3);

select set_config('request.jwt.claims', json_build_object('sub', :'editor_a')::text, true);
select pg_temp.check_that((select count(*) = 1 and bool_and(id = :'tenant_a') from public.tenants), 'Editor A must see only tenant A');
select pg_temp.check_that((select count(*) = 1 and bool_and(user_id = :'editor_a') from public.memberships), 'Editor A must see only their own membership');
select pg_temp.check_that((select count(*) = 1 and bool_and(id = :'project_a') from public.projects), 'Editor A must see only project A');
select pg_temp.check_that((select count(*) = 1 and bool_and(audience = 'Audience A') from public.brand_configurations), 'Brand config leaked');
select pg_temp.check_that((select count(*) = 0 from public.publications), 'Tenant B publication leaked');
select pg_temp.check_that((select count(*) = 0 from public.approvals), 'Tenant B approval leaked');
select pg_temp.check_that((select count(*) = 1 and bool_and(actor_id = :'owner_a') from public.audit_events), 'Tenant B audit leaked');

select pg_temp.reject_sql(format('select public.cfos_create_project(%L, %L, %L, %L)', :'tenant_a', 'No', 'A', 'V'), '42501');
select pg_temp.reject_sql(format('select public.cfos_create_project(%L, %L, %L, %L)', :'tenant_b', 'No', 'A', 'V'), '42501');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 4)', :'tenant_b', :'project_b', 'revise', :'pub_b'), '42501');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, p_title => %L, p_format => %L, p_initial_status => %L)',
  :'tenant_a', :'project_b', 'create', 'No', 'Carousel', 'draft'), '42501');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 4)', :'tenant_a', :'project_a', 'revise', :'pub_b'), '42501');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, p_title => %L, p_format => %L, p_initial_status => %L)',
  :'tenant_a', :'project_a', 'create', E'\t', 'Carousel', 'draft'), '22023');
select pg_temp.reject_sql('update public.publications set status = ''published''', '42501');
select pg_temp.reject_sql('insert into public.approvals default values', '42501');
select pg_temp.reject_sql('delete from public.audit_events', '42501');
select pg_temp.reject_sql('update public.memberships set role = ''owner''', '42501');
select pg_temp.reject_sql('update public.brand_configurations set audience = ''Changed''', '42501');

select public.cfos_apply_publication(:'tenant_a', :'project_a', 'create',
  p_title => 'Idea A', p_format => 'Threads text', p_initial_status => 'idea') as pub_a \gset
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'start', :'pub_a', 1);
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 2)', :'tenant_a', :'project_a', 'submit', :'pub_a'), '22023');
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'edit', :'pub_a', 2, 'Draft A', 'Copy A', 'Threads text');
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'submit', :'pub_a', 3);
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 4)', :'tenant_a', :'project_a', 'publish', :'pub_a'), '22023');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 4, p_date => %L)',
  :'tenant_a', :'project_a', 'schedule', :'pub_a', '2026-12-04'), '22023');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 4)', :'tenant_a', :'project_a', 'approve', :'pub_a'), '42501');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 4)', :'tenant_a', :'project_a', 'delete', :'pub_a'), '22023');

select set_config('request.jwt.claims', json_build_object('sub', :'reviewer_a')::text, true);
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 3)', :'tenant_a', :'project_a', 'approve', :'pub_a'), '40001');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 4, p_note => %L)', :'tenant_a', :'project_a', 'reject', :'pub_a', E'\t'), '22023');
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'reject', :'pub_a', 4, p_note => 'Cite a source.');
select pg_temp.check_that((select count(*) = 1 and bool_and(note = 'Cite a source.' and decision = 'rejected' and actor_id = :'reviewer_a')
  from public.approvals), 'Rejection must record note and reviewer');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 5, %L, %L, %L)',
  :'tenant_a', :'project_a', 'edit', :'pub_a', 'No', 'Body', 'Carousel'), '42501');
select set_config('request.jwt.claims', json_build_object('sub', :'editor_a')::text, true);
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'edit', :'pub_a', 5, 'Draft A v2', 'Copy A v2', 'Carousel');
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'submit', :'pub_a', 6);
select set_config('request.jwt.claims', json_build_object('sub', :'reviewer_a')::text, true);
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'approve', :'pub_a', 7);
select set_config('request.jwt.claims', json_build_object('sub', :'editor_a')::text, true);
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 8, p_date => %L)',
  :'tenant_a', :'project_a', 'schedule', :'pub_a', 'infinity'), '22023');
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'schedule', :'pub_a', 8, p_date => '2026-12-04');
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'revise', :'pub_a', 9);
select pg_temp.check_that((select scheduled_on is null and review_revision is null from public.publications where id = :'pub_a'), 'Revision must invalidate the previous approval and date');
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'submit', :'pub_a', 10);
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 11, p_date => %L)',
  :'tenant_a', :'project_a', 'schedule', :'pub_a', '2026-12-04'), '22023');
select set_config('request.jwt.claims', json_build_object('sub', :'reviewer_a')::text, true);
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'approve', :'pub_a', 11);
select set_config('request.jwt.claims', json_build_object('sub', :'editor_a')::text, true);
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'schedule', :'pub_a', 12, p_date => '2026-12-04');
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'publish', :'pub_a', 13);
select pg_temp.check_that((select status = 'published' and review_revision = 11 and revision = 14 from public.publications where id = :'pub_a'), 'Expected published revision');
select pg_temp.check_that((select count(*) = 14 from public.audit_events where publication_id = :'pub_a'), 'Every successful write needs one audit event');
select pg_temp.check_that((select count(*) = 1 from public.audit_events where publication_id = :'pub_a'
  and action = 'publish' and actor_id = :'editor_a' and from_status = 'scheduled' and to_status = 'published'), 'Publish audit must record actor and statuses');
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'create',
  p_title => 'Deleted draft', p_format => 'Carousel', p_initial_status => 'draft') as deleted_pub \gset
select public.cfos_apply_publication(:'tenant_a', :'project_a', 'delete', :'deleted_pub', 1);
select pg_temp.check_that((select deleted_at is not null from public.publications where id = :'deleted_pub'), 'Expected soft delete');
select pg_temp.check_that((select count(*) = 2 from public.audit_events where publication_id = :'deleted_pub'), 'Delete must retain history');

select set_config('request.jwt.claims', json_build_object('sub', :'editor_b')::text, true);
select pg_temp.check_that((select count(*) = 1 and bool_and(id = :'tenant_b') from public.tenants), 'Tenant A leaked to B');
select pg_temp.check_that((select count(*) = 1 and bool_and(id = :'project_b') from public.projects), 'Project A leaked to B');
select pg_temp.check_that((select count(*) = 1 and bool_and(tenant_id = :'tenant_b') from public.brand_configurations), 'Brand A leaked to B');
select pg_temp.check_that((select count(*) = 1 and bool_and(id = :'pub_b') from public.publications), 'Publication A leaked to B');
select pg_temp.check_that((select count(*) = 1 and bool_and(publication_id = :'pub_b') from public.approvals), 'Approval A leaked to B');
select pg_temp.check_that((select count(*) = 5 and bool_and(tenant_id = :'tenant_b') from public.audit_events), 'Events from A leaked to B');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 14)', :'tenant_a', :'project_a', 'revise', :'pub_a'), '42501');

select set_config('request.jwt.claims', json_build_object('sub', :'owner_a')::text, true);
select pg_temp.check_that((select count(*) = 2 from public.tenants), 'Multiple memberships should expose both authorized tenants');
select pg_temp.reject_sql(format('select public.cfos_create_project(%L, %L, %L, %L)', :'tenant_b', 'No', 'A', 'V'), '42501');

select set_config('request.jwt.claims', json_build_object('sub', :'outsider')::text, true);
select pg_temp.check_that(not exists (select from public.tenants) and not exists (select from public.memberships)
  and not exists (select from public.projects) and not exists (select from public.brand_configurations)
  and not exists (select from public.publications) and not exists (select from public.approvals)
  and not exists (select from public.audit_events), 'Non-member must see no organization data');
select pg_temp.reject_sql(format('select public.cfos_create_project(%L, %L, %L, %L)', :'tenant_a', 'No', 'A', 'V'), '42501');

set local role anon;
select pg_temp.reject_sql('select * from public.tenants', '42501');
select pg_temp.reject_sql(format('select public.cfos_create_project(%L, %L, %L, %L)', :'tenant_a', 'No', 'A', 'V'), '42501');

reset role;
select pg_temp.reject_sql(format('insert into public.brand_configurations values (%L, %L, %L, %L)',
  :'tenant_a', :'project_b', 'Mismatch', 'Mismatch'), '23503');
-- Simulate a privileged restore containing an approved status but no approval decision.
insert into public.publications (tenant_id, project_id, title, format, status, revision, review_revision, created_by)
  values (:'tenant_a', :'project_a', 'Unverified restore', 'Carousel', 'approved', 2, 1, :'owner_a')
  returning id as unverified_pub \gset
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'editor_a')::text, true);
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 2, p_date => %L)',
  :'tenant_a', :'project_a', 'schedule', :'unverified_pub', '2026-12-04'), '22023');
reset role;
delete from public.memberships where tenant_id = :'tenant_a' and user_id = :'editor_a';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'editor_a')::text, true);
select pg_temp.check_that(not exists (select from public.publications), 'Revoked user still has access');
select pg_temp.reject_sql(format('select public.cfos_apply_publication(%L, %L, %L, %L, 14)', :'tenant_a', :'project_a', 'revise', :'pub_a'), '42501');

rollback;
\echo 'PostgreSQL RLS, scoped keys, workflow, role checks and audit assertions passed.'
