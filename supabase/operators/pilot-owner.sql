-- Replace only OWNER_UUID with the confirmed Auth user UID from this project.
-- Safe to rerun with the same Owner. Stops if the named organization already belongs to someone else.
begin;
do $$
declare
  pilot_owner uuid := 'OWNER_UUID';
  pilot_org uuid;
begin
  if not exists (select 1 from auth.users where id = pilot_owner and email_confirmed_at is not null) then
    raise exception 'Create and confirm the Owner user in Authentication before continuing.';
  end if;

  perform pg_advisory_xact_lock(hashtext('cfos:pilot:Russia: The Real Cost'));
  select id into pilot_org from public.tenants where name = 'Russia: The Real Cost';
  if found then
    if (select count(*) from public.tenants where name = 'Russia: The Real Cost') <> 1 or not exists (
      select 1 from public.memberships where tenant_id = pilot_org and user_id = pilot_owner and role = 'owner'
    ) then
      raise exception 'The pilot organization already exists. Review its membership before continuing.';
    end if;
  else
    insert into public.tenants (name) values ('Russia: The Real Cost') returning id into pilot_org;
    insert into public.memberships (tenant_id, user_id, role) values (pilot_org, pilot_owner, 'owner');
  end if;
end;
$$;
commit;
