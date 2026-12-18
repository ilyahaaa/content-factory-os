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

-- Seed an activated legacy sender and a delivered Inbox idea through the original RPCs.
select cfos_telegram_request_link(:'tenant', :'project', 500, 501, 501) as code \gset
reset role;
set session authorization cfos_telegram_login;
select cfos_telegram_receive(500, 1, 501, 501, 1, now(), 'pair', :'code')->>'lease' as pair_lease \gset
select cfos_telegram_finish(500, 1, :'pair_lease', 'sent', null);
select cfos_telegram_receive(500, 2, 501, 501, 2, now(), 'text', 'Legacy Telegram idea')->>'lease' as idea_lease \gset
select cfos_telegram_finish(500, 2, :'idea_lease', 'sent', null);
reset session authorization;
