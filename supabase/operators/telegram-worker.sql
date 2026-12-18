-- Run as the database administrator after both repository migrations.
-- A newly created role cannot log in until its password and LOGIN are set separately.
begin;

do $$
declare
  login_role pg_catalog.pg_roles%rowtype;
  worker oid;
begin
  select oid into worker from pg_catalog.pg_roles where rolname = 'cfos_telegram_worker' and not rolcanlogin
    and not rolsuper and not rolcreaterole and not rolcreatedb and not rolreplication and not rolbypassrls;
  if worker is null
    or to_regprocedure('public.cfos_telegram_receive(bigint,bigint,bigint,bigint,bigint,timestamptz,text,text)') is null
    or to_regprocedure('public.cfos_telegram_finish(bigint,bigint,uuid,text,integer)') is null then
    raise exception 'Telegram migration or restricted worker role is missing.';
  end if;

  select * into login_role from pg_catalog.pg_roles where rolname = 'cfos_telegram_login';
  if not found then
    create role cfos_telegram_login nologin inherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls
      connection limit 4;
    alter role cfos_telegram_login set statement_timeout = '5s';
    select * into login_role from pg_catalog.pg_roles where rolname = 'cfos_telegram_login';
  end if;
  if login_role.rolsuper or login_role.rolcreaterole or login_role.rolcreatedb or login_role.rolreplication
    or login_role.rolbypassrls or not login_role.rolinherit or exists (
      select 1 from pg_catalog.pg_auth_members
      where member = login_role.oid and (roleid <> worker or admin_option)
    ) or exists (
      select 1 from pg_catalog.pg_auth_members where member = worker
    ) then
    raise exception 'Existing Telegram role has unexpected privileges. Review it before continuing.';
  end if;
end;
$$;

grant cfos_telegram_worker to cfos_telegram_login;

-- Abort on missing worker grants, inherited table access or unrelated CFOS commands.
do $$
begin
  if not has_schema_privilege('cfos_telegram_login', 'public', 'USAGE')
    or has_schema_privilege('cfos_telegram_login', 'public', 'CREATE')
    or has_schema_privilege('cfos_telegram_login', 'auth', 'CREATE')
    or not has_function_privilege('cfos_telegram_login',
      'public.cfos_telegram_receive(bigint,bigint,bigint,bigint,bigint,timestamptz,text,text)', 'EXECUTE')
    or not has_function_privilege('cfos_telegram_login', 'public.cfos_telegram_finish(bigint,bigint,uuid,text,integer)', 'EXECUTE')
    or exists (
    select 1 from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace schema on schema.oid = relation.relnamespace
    where schema.nspname in ('public', 'auth') and relation.relkind in ('r', 'p', 'v', 'm', 'f')
      and (has_table_privilege('cfos_telegram_login', relation.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or has_any_column_privilege('cfos_telegram_login', relation.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
  ) or exists (
    select 1 from pg_catalog.pg_proc routine
      join pg_catalog.pg_namespace schema on schema.oid = routine.pronamespace
    where schema.nspname = 'public' and left(routine.proname, 5) = 'cfos_'
      and has_function_privilege('cfos_telegram_login', routine.oid, 'EXECUTE')
      and routine.oid not in (
        to_regprocedure('public.cfos_telegram_receive(bigint,bigint,bigint,bigint,bigint,timestamptz,text,text)'),
        to_regprocedure('public.cfos_telegram_finish(bigint,bigint,uuid,text,integer)')
      )
  ) then
    raise exception 'Telegram login privileges differ from the restricted worker grants. Review ACLs before continuing.';
  end if;
end;
$$;

commit;
