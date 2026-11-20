-- Destructive. Use only on a disposable database or as part of an approved restore.
begin;
drop function public.cfos_apply_publication(uuid, uuid, text, uuid, integer, text, text, text, text, text, date);
drop function public.cfos_create_project(uuid, text, text, text);
drop table public.audit_events, public.approvals, public.publications, public.brand_configurations,
  public.projects, public.memberships, public.tenants;
drop function cfos_private.require_role(uuid, text[]);
drop function cfos_private.is_member(uuid);
drop schema cfos_private;
commit;
