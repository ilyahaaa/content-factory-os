begin;

create function public.cfos_approved_export(p_tenant uuid, p_project uuid, p_publication uuid, p_revision integer)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'schemaVersion', 1, 'mode', 'manual',
    'idempotencyKey', concat_ws('/', v.tenant_id, v.project_id, v.publication_id, v.review_revision),
    'tenant', v.tenant_id, 'project', v.project_id, 'publication', v.publication_id,
    'reviewRevision', v.review_revision, 'title', v.title, 'body', v.body, 'format', v.format
  )
  from public.publications p join public.publication_review_versions v
    on (p.tenant_id, p.project_id, p.id, p.review_revision) =
      (v.tenant_id, v.project_id, v.publication_id, v.review_revision)
  where (p.tenant_id, p.project_id, p.id, p.revision) = (p_tenant, p_project, p_publication, p_revision)
    and p.deleted_at is null and p.status in ('approved', 'scheduled')
    and (p.title, p.body, p.format) = (v.title, v.body, v.format)
    and exists (
      select 1 from public.approvals a
      where (a.tenant_id, a.project_id, a.publication_id, a.review_revision) =
        (v.tenant_id, v.project_id, v.publication_id, v.review_revision) and a.decision = 'approved'
    );
$$;
revoke all on function public.cfos_approved_export(uuid, uuid, uuid, integer)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;
grant execute on function public.cfos_approved_export(uuid, uuid, uuid, integer) to authenticated;

commit;
