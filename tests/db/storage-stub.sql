-- Model the columns and grants used by the managed Storage policies. HTTP is tested separately.
create schema storage;
create table storage.buckets (id text primary key,name text not null,public boolean not null,file_size_limit bigint);
create table storage.objects (bucket_id text not null,name text not null,metadata jsonb not null,primary key(bucket_id,name));
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated,service_role;
grant select,insert on storage.objects to authenticated;
grant select,insert,update,delete on storage.objects to service_role;
