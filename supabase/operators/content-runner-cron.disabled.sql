-- Preparation only. The statements below remain inside a comment.
-- After explicit approval, provision Vault entries individually using the dashboard:
-- cfos_content_runner_url for the function HTTPS endpoint
-- cfos_content_runner_trigger for the separate bearer secret
/*
select cron.schedule(
  'cfos-content-runner',
  '0,15,30,45 * * * *',
  $schedule$
    select net.http_post(
      url := cfg.url,
      body := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || cfg.token
      ),
      timeout_milliseconds := 12000
    )
    from (
      select
        (select decrypted_secret from vault.decrypted_secrets where name = 'cfos_content_runner_url') as url,
        (select decrypted_secret from vault.decrypted_secrets where name = 'cfos_content_runner_trigger') as token
    ) as cfg
    where cfg.url ~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/content-runner$'
      and cfg.token ~ '^[A-Za-z0-9_-]{43,128}$';
  $schedule$
);
*/
-- Separate stop operation after operator review:
-- select cron.unschedule('cfos-content-runner');
