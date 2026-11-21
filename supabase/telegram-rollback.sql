-- Destructive. Pause the webhook and take a verified backup before an approved rollback.
begin;
drop trigger telegram_membership_revoked on public.memberships;
drop function cfos_private.telegram_revoke_membership();
drop function public.cfos_telegram_triage(uuid, uuid, uuid, text, text);
drop function public.cfos_telegram_finish(bigint, bigint, uuid, text, integer);
drop function public.cfos_telegram_receive(bigint, bigint, bigint, bigint, bigint, timestamptz, text, text);
drop function public.cfos_telegram_revoke_link(uuid, uuid, uuid);
drop function public.cfos_telegram_request_link(uuid, uuid, bigint, bigint, bigint);
drop table public.telegram_audit_events, public.incoming_ideas, public.telegram_deliveries, public.telegram_connections;
drop function cfos_private.telegram_can_read(uuid, text[]);
commit;
