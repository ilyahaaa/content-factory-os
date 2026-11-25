insert into auth.users (id) values ('60000000-0000-0000-0000-000000000001'),
  ('60000000-0000-0000-0000-000000000002'), ('60000000-0000-0000-0000-000000000003');
insert into public.tenants (id,name) values ('60000000-0000-0000-0000-000000000010','Strategy fixture'),
  ('60000000-0000-0000-0000-000000000011','Other strategy tenant');
insert into public.memberships (tenant_id,user_id,role) values
  ('60000000-0000-0000-0000-000000000010','60000000-0000-0000-0000-000000000001','owner'),
  ('60000000-0000-0000-0000-000000000010','60000000-0000-0000-0000-000000000002','editor'),
  ('60000000-0000-0000-0000-000000000011','60000000-0000-0000-0000-000000000003','owner');
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"60000000-0000-0000-0000-000000000001"}', false);
select public.cfos_create_project('60000000-0000-0000-0000-000000000010','Strategy regression','Synthetic audience','Synthetic voice') as project \gset
select public.cfos_apply_publication('60000000-0000-0000-0000-000000000010', :'project', 'create',
 '60000000-0000-0000-0000-000000000020', p_title => 'Legacy strategy test draft', p_format => 'Threads text',
 p_initial_status => 'draft') as pub \gset
select public.cfos_apply_publication('60000000-0000-0000-0000-000000000010', :'project', 'edit', :'pub', 1,
 'Legacy strategy test draft', 'Original draft body', 'Threads text');
