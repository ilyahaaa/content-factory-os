begin;
-- Retain the private bucket and its objects. Export metadata and objects before rollback.
do $$begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists cfos_private_media_download on storage.objects';
    execute 'drop policy if exists cfos_private_media_upload on storage.objects';
  end if;
end $$;
drop trigger if exists lock_board_sources on public.multimedia_boards;
drop function if exists cfos_private.lock_board_sources();
drop function if exists public.cfos_media_reserve(uuid,uuid,uuid,text,text,text,text,integer);
drop function if exists public.cfos_media_uploaded(uuid,uuid,uuid);
drop function if exists public.cfos_media_delete(uuid,uuid,uuid);
drop function if exists public.cfos_media_render(uuid,uuid,uuid,integer,integer,jsonb,text);
drop function if exists public.cfos_media_claim(uuid,uuid);
drop function if exists public.cfos_media_finish(uuid,uuid,uuid,uuid,text,integer,integer,numeric,text);
drop function if exists cfos_private.assert_media_capacity(uuid,uuid,bigint);
drop table if exists cfos_private.private_media_specs;
drop table if exists public.private_media_jobs;
drop table if exists public.private_media_uploads;
commit;
