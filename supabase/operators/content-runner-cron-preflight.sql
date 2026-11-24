-- Read-only. Preparation only. This file does not install anything or schedule a request.
select required.name, installed.extversion
from (values ('pg_cron'), ('pg_net'), ('supabase_vault')) as required(name)
left join pg_catalog.pg_extension installed on installed.extname = required.name
order by required.name;
