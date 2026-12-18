begin;

alter function cfos_private.telegram_command(public.telegram_connections, bigint, bigint, timestamptz, text)
  rename to telegram_project_command;

create function cfos_private.telegram_command(
  link public.telegram_connections, p_update bigint, p_message bigint, p_message_at timestamptz, p_text text
) returns jsonb language plpgsql set search_path = ''
as $$
declare
  context text;
begin
  if p_text in ('/start', '/help') then
    return jsonb_build_object('text', concat_ws(chr(10), 'Управление редакцией',
      '/new threads|carousel|reels ИДЕЯ — создать задание',
      '/status ID — статус задания', '/updates — завершённые задания',
      '/drafts — черновики и согласование', '/plan — календарь', '/week — текущая неделя',
      '/projects — выбрать подключённый проект', '/settings — настройки текущего проекта'));
  end if;
  if p_text = '/settings' then
    select concat_ws(chr(10), 'Настройки проекта', 'Проект: ' || p.name,
      'Часовой пояс: ' || p.editorial_timezone, 'Роль: ' || case m.role
        when 'owner' then 'владелец' when 'editor' then 'редактор' else 'согласующий' end,
      'Управление: русский. Язык брифа: ' || case b.editorial_profile->>'language' when 'ru' then 'русский' else 'английский' end,
      'Настройки стратегии доступны владельцу в веб-панели.', '/projects — сменить проект')
    into context from public.projects p join public.memberships m on m.tenant_id = p.tenant_id
    join public.brand_configurations b on (b.tenant_id, b.project_id) = (p.tenant_id, p.id)
    where (p.tenant_id, p.id, m.user_id) = (link.tenant_id, link.project_id, link.actor_user_id);
    if found then return jsonb_build_object('text', context); end if;
    return null;
  end if;
  return cfos_private.telegram_project_command(link, p_update, p_message, p_message_at, p_text);
end;
$$;
revoke all on function cfos_private.telegram_command(public.telegram_connections, bigint, bigint, timestamptz, text)
  from public, anon, authenticated, service_role, cfos_telegram_worker, cfos_content_runner;

commit;
