-- Run only against the intended Supabase project. Output contains no credentials.
select id, public, file_size_limit
from storage.buckets where id='cfos-private-media';

select schemaname,tablename,policyname,cmd
from pg_policies where policyname in
  ('cfos_private_media_upload','cfos_private_media_download','private_media_uploads_read','private_media_jobs_read')
order by schemaname,tablename,policyname;

select c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where (n.nspname,c.relname) in (
  ('storage','objects'),('public','private_media_uploads'),('public','private_media_jobs'),('cfos_private','private_media_specs')
) order by c.relname;

select has_function_privilege('authenticated','public.cfos_media_claim(uuid,uuid)','execute') as user_can_claim,
       has_function_privilege('authenticated','public.cfos_media_finish(uuid,uuid,uuid,uuid,text,integer,integer,numeric,text)','execute') as user_can_finish,
       has_function_privilege('service_role','public.cfos_media_claim(uuid,uuid)','execute') as worker_can_claim;
