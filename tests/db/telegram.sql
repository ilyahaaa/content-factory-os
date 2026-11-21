begin;
create function pg_temp.check_that(p_ok boolean, p_message text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception '%', p_message; end if;
end;
$$;
create function pg_temp.reject_sql(p_sql text, p_code text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Expected SQLSTATE %, statement succeeded', p_code;
exception when others then
  if sqlstate <> p_code then raise; end if;
end;
$$;

\set a 'aaaaaaaa-0000-0000-0000-000000000001'
\set b 'bbbbbbbb-0000-0000-0000-000000000002'
\set owner_a '10000000-0000-0000-0000-000000000001'
\set owner_b '10000000-0000-0000-0000-000000000002'
\set editor_a '10000000-0000-0000-0000-000000000003'
\set reviewer_a '10000000-0000-0000-0000-000000000004'
\set outsider '10000000-0000-0000-0000-000000000005'
insert into auth.users values (:'owner_a'), (:'owner_b'), (:'editor_a'), (:'reviewer_a'), (:'outsider');
insert into public.tenants (id, name) values (:'a', 'Organization A'), (:'b', 'Organization B');
insert into public.memberships (tenant_id, user_id, role) values
  (:'a', :'owner_a', 'owner'), (:'a', :'editor_a', 'editor'), (:'a', :'reviewer_a', 'reviewer'), (:'b', :'owner_b', 'owner');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a')::text, true);
select public.cfos_create_project(:'a', 'Project A', 'Audience A', 'Voice A') as project_a \gset
select public.cfos_telegram_request_link(:'a', :'project_a', 99, 11, 21) as code_a \gset
select public.cfos_telegram_request_link(:'a', :'project_a', 99, 15, 25) as expired_code \gset
select pg_temp.reject_sql('select pairing_hash from public.telegram_connections', '42501');
select pg_temp.reject_sql('select lease from public.telegram_deliveries', '42501');
select pg_temp.reject_sql('insert into public.incoming_ideas default values', '42501');
select pg_temp.reject_sql('select public.cfos_telegram_receive(99, 1, 11, 21, 1, now(), ''text'', ''Copy'')', '42501');

select set_config('request.jwt.claims', json_build_object('sub', :'owner_b')::text, true);
select public.cfos_create_project(:'b', 'Project B', 'Audience B', 'Voice B') as project_b \gset
select public.cfos_telegram_request_link(:'b', :'project_b', 99, 12, 22) as code_b \gset
select public.cfos_telegram_request_link(:'b', :'project_b', 99, 11, 21) as conflicting_code \gset
select pg_temp.reject_sql(format('select public.cfos_telegram_request_link(%L, %L, 99, 12, 22)', :'b', :'project_a'), '42501');

reset role;
update public.telegram_connections set pairing_expires_at = now() - interval '1 second' where telegram_user_id = 15;
set local role cfos_telegram_worker;
select pg_temp.reject_sql('select * from public.incoming_ideas', '42501');
select pg_temp.reject_sql('select public.cfos_create_project(gen_random_uuid(), ''No'', ''No'', ''No'')', '42501');
select pg_temp.check_that(public.cfos_telegram_receive(99, 1, 11, 21, 1, now(), 'text', 'Before pairing') is null, 'Pending links must not accept ideas');
select pg_temp.check_that(public.cfos_telegram_receive(99, 2, 12, 21, 1, now(), 'pair', :'code_a') is null, 'Wrong user must not pair');
select pg_temp.check_that(public.cfos_telegram_receive(99, 3, 11, 22, 1, now(), 'pair', :'code_a') is null, 'Wrong chat must not pair');
select pg_temp.check_that(public.cfos_telegram_receive(99, 4, 11, 21, 1, now(), 'pair', repeat('0', 32)) is null, 'Wrong code paired');
select pg_temp.check_that(public.cfos_telegram_receive(99, 5, 15, 25, 1, now(), 'pair', :'expired_code') is null, 'Expired code paired');
select public.cfos_telegram_receive(99, 6, 11, 21, 1, now(), 'pair', :'code_a')->>'lease' as lease \gset
select pg_temp.check_that(public.cfos_telegram_finish(99, 6, :'lease', 'sent', 0) = 'sent', 'Pair confirmation not recorded');
select pg_temp.check_that(public.cfos_telegram_receive(99, 7, 11, 21, 1, now(), 'pair', :'conflicting_code') is null, 'Existing identity can never pair across tenants concurrently');
select public.cfos_telegram_receive(99, 8, 12, 22, 1, now(), 'pair', :'code_b')->>'lease' as lease \gset
select public.cfos_telegram_finish(99, 8, :'lease', 'sent', 0);
select pg_temp.check_that(public.cfos_telegram_receive(98, 9, 11, 21, 1, now(), 'text', 'Wrong bot') is null, 'Bot ID must be scoped');
select pg_temp.check_that(public.cfos_telegram_receive(99, 9, 11, 22, 1, now(), 'text', 'Wrong chat') is null, 'Chat ID must be scoped');
select pg_temp.check_that(public.cfos_telegram_receive(99, 9, 19, 21, 1, now(), 'text', 'Unknown user') is null, 'Unknown user must not receive a claim');
select pg_temp.check_that(public.cfos_telegram_receive(99, 9, 11, 21, 1, now() - interval '25 hours', 'text', 'Old') is null, 'Stale message must be ignored');
select pg_temp.check_that(public.cfos_telegram_receive(99, 9, 11, 21, 1, now(), 'text', repeat('x', 4001)) is null, 'DB content limit must apply');
select public.cfos_telegram_receive(99, 10, 11, 21, 10, now(), 'text', 'Private idea A')->>'lease' as lease \gset
select pg_temp.check_that((public.cfos_telegram_receive(99, 10, 11, 21, 10, now(), 'text', 'Duplicate') ->> 'wait') = 'true', 'Only one sender can claim an update');
select pg_temp.check_that(public.cfos_telegram_finish(99, 10, gen_random_uuid(), 'sent', 0) is null, 'Wrong lease cannot complete an acknowledgement');
select pg_temp.check_that(public.cfos_telegram_finish(99, 10, :'lease', 'retry', 1) = 'retry', 'Known failure must not be recorded as sent');
select pg_temp.check_that((public.cfos_telegram_receive(99, 10, 11, 21, 10, now(), 'text', 'Duplicate') ->> 'wait') = 'true', 'Backoff should hold retry');

reset role;
update public.telegram_deliveries set retry_at = now() - interval '1 second' where update_id = 10;
set local role cfos_telegram_worker;
select public.cfos_telegram_receive(99, 10, 11, 21, 10, now(), 'text', 'Duplicate')->>'lease' as lease \gset
select pg_temp.check_that(public.cfos_telegram_finish(99, 10, :'lease', 'sent', 0) = 'sent', 'Known failure is retryable');
select pg_temp.check_that(public.cfos_telegram_receive(99, 10, 11, 21, 10, now(), 'text', 'Duplicate') is null, 'Replay must not create a duplicate');
select pg_temp.check_that(public.cfos_telegram_receive(99, 10, 12, 22, 10, now(), 'text', 'Replay across links') is null, 'Existing update identity must be immutable');
select public.cfos_telegram_receive(99, 11, 12, 22, 11, now(), 'text', 'Private idea B')->>'lease' as lease \gset
select pg_temp.check_that(public.cfos_telegram_finish(99, 11, :'lease', 'uncertain', 0) = 'uncertain', 'Ambiguous result must be recorded');
select pg_temp.check_that(public.cfos_telegram_receive(99, 11, 12, 22, 11, now(), 'text', 'Duplicate') is null, 'Unverified send must not be repeated');
select public.cfos_telegram_receive(99, 12, 11, 21, 12, now(), 'media', null)->>'lease' as lease \gset
select public.cfos_telegram_finish(99, 12, :'lease', 'sent', 0);
select public.cfos_telegram_receive(99, 13, 11, 21, 13, now(), 'too_long', null);
reset role;
update public.telegram_deliveries set retry_at = now() - interval '1 second' where update_id = 13;
set local role cfos_telegram_worker;
select pg_temp.check_that(public.cfos_telegram_receive(99, 13, 11, 21, 13, now(), 'too_long', null) is null, 'Abandoned outbound send must never be repeated');
select public.cfos_telegram_receive(99, i, 11, 21, i, now(), 'media', null) from generate_series(14, 19) i;
select pg_temp.check_that(public.cfos_telegram_receive(99, 20, 11, 21, 20, now(), 'text', 'Flood') is null, 'Per-link rate limit failed');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_b')::text, true);
select pg_temp.check_that((select count(*) = 1 and bool_and(body = 'Private idea B') from public.incoming_ideas), 'Wrong tenant saw inbox data');
select pg_temp.check_that((select count(id) = 2 and bool_and(tenant_id = :'b') from public.telegram_connections), 'Tenant A connection leaked');
select pg_temp.check_that((select count(update_id) = 2 and bool_and(tenant_id = :'b') from public.telegram_deliveries), 'Tenant A delivery leaked');
select pg_temp.check_that((select bool_and(tenant_id = :'b') from public.telegram_audit_events), 'Tenant A audit leaked');
select id as idea_b from public.incoming_ideas \gset
select public.cfos_telegram_triage(:'b', :'project_b', :'idea_b', 'dismiss');
select public.cfos_telegram_triage(:'b', :'project_b', :'idea_b', 'dismiss');

select set_config('request.jwt.claims', json_build_object('sub', :'editor_a')::text, true);
select pg_temp.check_that((select count(*) = 1 and bool_and(body = 'Private idea A') from public.incoming_ideas), 'Wrong, duplicate or oversized data entered A inbox');
select pg_temp.check_that((select count(id) = 0 from public.telegram_connections), 'Editor must not read private IDs');
select pg_temp.check_that((select status = 'uncertain' from public.telegram_deliveries where update_id = 13), 'Expired lease was not marked uncertain');
select pg_temp.check_that((select count(*) = 1 from public.telegram_audit_events where action = 'received'), 'Duplicate update created audit event');
select pg_temp.reject_sql(format('select public.cfos_telegram_request_link(%L, %L, 99, 11, 21)', :'a', :'project_a'), '42501');
select pg_temp.reject_sql(format('select public.cfos_telegram_triage(%L, %L, %L, %L)', :'a', :'project_a', :'idea_b', 'dismiss'), '42501');
select id as idea_a from public.incoming_ideas \gset
select pg_temp.reject_sql(format('select public.cfos_telegram_triage(%L, %L, %L, %L, %L)', :'a', :'project_a', :'idea_a', 'convert', 'Unknown format'), '22023');
select public.cfos_telegram_triage(:'a', :'project_a', :'idea_a', 'convert', 'Threads text') as publication \gset
select pg_temp.check_that(public.cfos_telegram_triage(:'a', :'project_a', :'idea_a', 'convert', 'Threads text') = :'publication', 'Convert must be idempotent');
select pg_temp.check_that((select count(*) = 1 and bool_and(status = 'draft' and body = 'Private idea A') from public.publications), 'Conversion must create exactly one draft');
select pg_temp.check_that((select status = 'converted' and publication_id = :'publication' and message_id = 10 from public.incoming_ideas), 'Conversion must preserve provenance');

select set_config('request.jwt.claims', json_build_object('sub', :'reviewer_a')::text, true);
select pg_temp.check_that(not exists (select from public.incoming_ideas), 'Reviewer can see Inbox');
select pg_temp.reject_sql(format('select public.cfos_telegram_triage(%L, %L, %L, %L)', :'a', :'project_a', :'idea_a', 'dismiss'), '42501');
select set_config('request.jwt.claims', json_build_object('sub', :'outsider')::text, true);
select pg_temp.check_that(not exists (select from public.incoming_ideas) and not exists (select id from public.telegram_connections)
  and not exists (select update_id from public.telegram_deliveries) and not exists (select from public.telegram_audit_events), 'Nonmember can see Telegram data');
set local role anon;
select pg_temp.reject_sql('select * from public.incoming_ideas', '42501');

reset role;
delete from public.memberships where tenant_id = :'a' and user_id = :'owner_a';
insert into public.memberships (tenant_id, user_id, role) values (:'a', :'owner_a', 'owner');
select pg_temp.check_that((select count(*) = 2 and bool_and(revoked_at is not null) from public.telegram_connections where tenant_id = :'a'), 'Revoked membership left eligible links');
set local role cfos_telegram_worker;
select pg_temp.check_that(public.cfos_telegram_receive(99, 99, 11, 21, 1, now(), 'text', 'Revoked owner') is null, 'Regrant must not restore revoked links');
rollback;
\echo 'Telegram PostgreSQL role permissions, enrollment, retries, tenant isolation and triage passed.'
