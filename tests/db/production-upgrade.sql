-- Used only with the two migrations that predate Telegram-first.
insert into auth.users values ('10000000-0000-0000-0000-000000000500');
insert into public.tenants (id, name) values ('aaaaaaaa-0000-0000-0000-000000000500', 'Upgrade fixture');
insert into public.memberships (tenant_id, user_id, role)
  values ('aaaaaaaa-0000-0000-0000-000000000500', '10000000-0000-0000-0000-000000000500', 'owner');

set role authenticated;
set request.jwt.claims = '{"sub": "10000000-0000-0000-0000-000000000500"}';
\set tenant 'aaaaaaaa-0000-0000-0000-000000000500'
select cfos_create_project(:'tenant', 'Existing project', 'Audience', 'Voice') as project \gset
select cfos_apply_publication(:'tenant', :'project', 'create',
  p_title => 'Existing draft', p_format => 'Threads text', p_initial_status => 'draft') as draft \gset
select cfos_apply_publication(:'tenant', :'project', 'edit', :'draft', 1, 'Existing draft', 'Legacy copy', 'Threads text');
select cfos_apply_publication(:'tenant', :'project', 'submit', :'draft', 2);
select cfos_apply_publication(:'tenant', :'project', 'approve', :'draft', 3);
