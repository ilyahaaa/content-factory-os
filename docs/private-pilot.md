# Приватный пилот Russia: The Real Cost

План на 30 дней с бюджетом $0. Подходит для личного некоммерческого использования, разрешённого условиями Hobby. До одобрения размещения можно выполнить тесты без аккаунтов и оставить Telegram отключённым. Если бесплатные условия или лимиты не подходят, остановитесь на ручном переносе идей в черновики. [Vercel Hobby](https://vercel.com/docs/plans/hobby) · [Supabase Free](https://supabase.com/pricing)

## Защита редактора и webhook

Используйте существующий Supabase **`content-factory-os-pilo` (`eu-west-1`)**, существующий Vercel **`content-factory-os`** для редактора и существующего Telegram-бота. Для живого webhook понадобится отдельный ingress: один проект Vercel использует один режим приложения на production-домене. Используйте только уже выделенный ingress. Если его нет, остановите живой тест на этом шаге. Сохраните приватный редактор и действующий webhook. Для текущего цикла доступны локальная проверка с mock-транспортом и ручной ввод идеи. Режим `staging` обслуживает редактор за Vercel Authentication **All Deployments**, входом Supabase и RLS. Режим `telegram-ingress` обслуживает endpoint `/api/telegram/webhook`. Dashboard, демо и вход в Supabase на этом домене отвечают `404`. Telegram должен видеть только endpoint на стабильном HTTPS-домене. Полностью закрытая от интернета установка возможна с mock-транспортом или ручным переносом идей. [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection) · [Telegram setWebhook](https://core.telegram.org/bots/api#setwebhook)

Hobby позволяет подключить оба проекта к одному репозиторию личного GitHub-аккаунта. Для редактора может понадобиться второй Vercel-аккаунт ревьюера. Hobby поддерживает одного внешнего пользователя с одобренным доступом. [Лимиты Vercel](https://vercel.com/docs/limits) · [Доступ внешних пользователей](https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication)

## Порядок PR и контроль перед выкладкой

1. Порядок ревью и интеграции после одобрения владельцем: #11 → #17 → PR с этим runbook. #14 меняет только аудит и может проходить ревью параллельно. При переносе стека на main после squash обновите базу и повторите проверки.
2. Перед публикацией веток и выкладкой подтвердите настройки в **Settings → Git**, отсутствие активных Deploy Hooks и workflows, которые вызывают Vercel, и проверьте журнал **Deployments**. Для ручного выпуска отсоедините Git у редактора и существующего ingress. Проверьте прошлый Preview из #14, его защиту и области env. CI проверяет флаг Git-деплоев на проверяемом SHA. Панель Vercel подтверждает фактическое состояние интеграции.
3. #15 переносится отдельным этапом по #16. Пробное объединение #15 с #17 показало конфликты в .env.example, README.md, app/stage/inbox-actions.ts и scripts/test-db.sh. Сохраните production-only ingress, TLS, привязку к tenant и тесты обеих веток. На отдельной базе проверьте миграцию 20261122000000 с уже существующими Telegram-привязками, Inbox и снимком согласования, ACL обоих логинов и повторные callback после отзыва роли. Для первого живого приёма идеи используйте только две миграции этого стека.

## 1. Supabase Dashboard

1. Откройте существующий `content-factory-os-pilo` в `eu-west-1`. Сверьте project ref в **Connect** с URL API и именем пользователя Session pooler. Для непустой базы сначала проверьте резервную копию, зависимости и историю миграций. Пароль администратора оставьте у оператора.
2. Откройте **SQL Editor → New query**. Скопируйте и запустите [проверку схемы](../supabase/operators/pilot-preflight.sql). Она только читает метаданные. Для `empty` выполните сначала [миграцию staging](../supabase/migrations/20261121000000_tenant_workflow.sql), затем [миграцию Telegram](../supabase/migrations/20261121010000_telegram_inbox.sql), отдельными запросами. Для `stage_only` в выделенной пилотной базе сначала проверьте резервную копию и историю миграций, затем выполните только миграцию Telegram. При `ready` миграции пропустите. При `stop_review_schema` остановитесь и передайте результат администратору. После подготовки ожидается `ready|7|4|0`. Этот запрос проверяет структуру на уровне таблиц и политик, поэтому дополнительно сверьте историю и определения RPC при расхождении схемы. Миграция `20261122000000` относится к [следующему этапу](telegram-first.md), который требует отдельного решения о запуске.
3. Откройте **Authentication → Sign In / Providers**. Оставьте вход по email, отключите самостоятельную регистрацию и анонимный вход. В **Authentication → Users → Add user → Create new user** создайте Owner с отдельным паролем. Подтвердите email только для заранее проверенного адреса. Скопируйте UID пользователя. В **SQL Editor → New query** вставьте [настройку Owner](../supabase/operators/pilot-owner.sql), замените `OWNER_UUID` на скопированный UID и нажмите **Run**. Скрипт создаёт организацию **Russia: The Real Cost** и членство Owner. Проект создаётся из интерфейса редактора на шаге 4. [Настройки Auth](https://supabase.com/docs/guides/auth/general-configuration) · [Пользователи Supabase](https://supabase.com/docs/guides/auth/users)
4. В **SQL Editor → New query** запустите [настройку Telegram worker](../supabase/operators/telegram-worker.sql). Новый `cfos_telegram_login` создаётся с запретом входа и наследует только специализированную роль. SQL проверяет отсутствие доступа к таблицам и ожидаемые права на две функции. Установку пароля выполните по инструкции ниже.
5. **Соберите параметры подключения в Supabase.** Все значения берите из существующего проекта, проверенного на шаге 1.

   - **Параметры базы для Telegram.** Нажмите **Connect** вверху Dashboard. На вкладке **Connection String** выберите **Session pooler**. Если есть кнопка **View parameters**, раскройте её. Сохраните **Host**, **Port**, **Database name** и **User**. Для Session pooler хост оканчивается на `.pooler.supabase.com`, порт — `5432`, база обычно — `postgres`, а имя пользователя в шаблоне — `postgres.<project-ref>`. Скопируйте хост целиком. Часть после точки в имени пользователя — ID вашего проекта. Шаблон из Dashboard пригодится для первого входа администратора в `psql`. Строку для Vercel вы соберёте с отдельным логином и паролем worker после настройки ниже. [Supabase Session pooler](https://supabase.com/docs/guides/database/connecting-to-postgres#shared-pooler-session-mode)
   - **Сертификат базы.** Откройте **Database Settings → SSL Configuration → Download Certificate**. Сохраните файл и запомните его путь. Он понадобится в команде `psql` в поле `sslrootcert`. Для Vercel переменная `TELEGRAM_DATABASE_CA_PEM` принимает содержимое сертификата, включая строки `BEGIN CERTIFICATE` и `END CERTIFICATE`, если Node не доверяет цепочке pooler по умолчанию. Переключатель **Enforce SSL on incoming connections** можно включить сразу в новой пустой базе. Для действующей базы согласуйте время, поскольку изменение настройки перезапускает БД. [Supabase SSL Enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement)
   - **URL и ключ для редактора.** В **Connect** найдите **Project URL** в параметрах для API или клиентской библиотеки. Он имеет вид `https://<project-ref>.supabase.co`. Сохраните его для `CFOS_SUPABASE_URL` в проекте Vercel **editor**. Затем откройте **Settings → API Keys**, скопируйте ключ **Publishable** с префиксом `sb_publishable_` и сохраните его для `CFOS_SUPABASE_PUBLISHABLE_KEY` в том же проекте. [Ключи Supabase API](https://supabase.com/docs/guides/getting-started/api-keys)

<details>
<summary>Установить пароль worker и проверить Session pooler</summary>

1. В доверенном терминале запустите команду ниже. Замените значения в угловых скобках на хост из **Session pooler**, ID проекта и полный путь к скачанному файлу. Если в пути есть пробелы, заключите сам путь в одинарные кавычки внутри команды. Когда `psql` запросит пароль, введите пароль администратора базы.

   ```bash
   psql "host=<pooler-host> port=5432 dbname=postgres user=postgres.<project-ref> sslmode=verify-full sslrootcert='<path-to-ca>'" -W
   ```

2. Когда появится приглашение `psql`, выполните команды по очереди. После `\password` дважды введите новый пароль worker и сохраните его в менеджере паролей. Следующая команда разрешит вход для этого логина. Последняя команда закроет `psql`.

   ```text
   \password cfos_telegram_login
   ALTER ROLE cfos_telegram_login LOGIN;
   \q
   ```

3. Повторите команду подключения из пункта 1, заменив `user=postgres.<project-ref>` на `user=cfos_telegram_login.<project-ref>`. Теперь при запросе введите пароль worker. Внутри `psql` выполните `\conninfo`, чтобы проверить SSL. Запрос `SELECT count(*) FROM public.incoming_ideas;` должен вернуть отказ в правах. Это ожидаемый результат для ограниченного логина. Выйдите командой `\q`.
4. Соберите строку для `TELEGRAM_DATABASE_URL` в проекте Vercel **ingress**. Подставьте пароль worker. Если в нём есть специальные символы, закодируйте их для URL. Например, `@` замените на `%40`. В Vercel отметьте переменную как **Sensitive**. Приложение само проверяет сертификат и имя хоста, поэтому параметры после `?` в строку не добавляйте.

   ```text
   postgresql://cfos_telegram_login.<project-ref>:<encoded-worker-password>@<pooler-host>:5432/postgres
   ```

[Подключение через psql](https://supabase.com/docs/guides/database/psql) · [Имена ролей в Session pooler](https://supabase.com/kb/troubleshooting/tenant-or-user-not-found)

</details>

Если база уже ведёт историю Supabase CLI, используйте её обычный способ применения миграций. Ручной запуск из SQL Editor сам по себе не ведёт этот журнал. Не запускайте rollback на рабочей базе для исправления частичного состояния. [Резервное копирование и восстановление](setup.md)

## 2. BotFather и идентификация отправителя

1. Возьмите токен существующего бота из менеджера паролей. Числа до первого двоеточия — публичный ID бота. Сначала выполните `node --env-file=.env.local scripts/telegram-operator.mjs status` с точным URL уже выделенного ingress в `TELEGRAM_WEBHOOK_URL`. При `active: true` и `expectedUrl: false` остановитесь. Если `expectedUrl: true`, используйте ранее проверенную пару ID или отдельно согласуйте паузу перед повторной идентификацией. `identify` использует `getUpdates` при отключённом webhook.
2. В доверенной папке с репозиторием заполните игнорируемый `.env.local` по части «Оператор» из таблицы ниже. Попросите заранее проверенного человека прислать в личный чат с ботом свежую случайную фразу из 32 шестнадцатеричных символов, переданную ему приватно. То же значение запишите как `TELEGRAM_PAIRING_PROOF`. Случайное значение можно создать командой `node -p "require('node:crypto').randomBytes(16).toString('hex')"`.
3. До регистрации webhook выполните `node --env-file=.env.local scripts/telegram-operator.mjs identify`. Скрипт использует официальный `getUpdates` и выводит только `botId`, `userId` и `chatId` для одного совпадения. Сверьте ID бота, сохраните пару ID для шага 4 и удалите использованную фразу из локального env. [Telegram getUpdates](https://core.telegram.org/bots/api#getupdates)

## 3. Vercel Dashboard после одобрения размещения

1. Переиспользуйте редактор `content-factory-os` с origin `https://content-factory-os-amber.vercel.app`. В **Settings → Git** проверьте подключение. Для ручных выпусков отсоедините Git по решению владельца и проверьте отсутствие запускающих деплой Actions и Deploy Hooks. `git.deploymentEnabled: false` в ветке служит дополнительным барьером. До выкладки включите **Vercel Authentication → Require Log In → All Deployments** и проверьте домен из приватного окна. Если доступная защита или условия тарифа не подходят, остановитесь до размещения. Для ingress используйте только уже выделенный проект с ручным выпуском, Node.js 24.x и начальной защитой всех URL. [Vercel Git](https://vercel.com/docs/git/vercel-for-github) · [Deployment Protection](https://vercel.com/docs/deployment-protection)
2. В каждом проекте откройте **Settings → Environment Variables**. Добавьте только значения из его столбца таблицы для среды **Production**, а секреты отметьте как **Sensitive**. В **Settings → Domains** возьмите стабильный адрес проекта `*.vercel.app`. Если точный адрес появился только после первой сборки, исправьте env и повторите сборку, пока оба проекта ещё защищены. После отдельного одобрения соберите вручную выбранный SHA в каждом проекте. Старый deploy нельзя использовать как источник нового SHA. Оставьте системные переменные Vercel включёнными (`VERCEL`, `VERCEL_ENV` и `VERCEL_TARGET_ENV`, если доступна): webhook принимает конфигурацию только в режиме `telegram-ingress` при `VERCEL_ENV=production`. Реальные credentials задаются только в Production ingress. [Vercel Environment Variables](https://vercel.com/docs/environment-variables) · [Ручное развёртывание](https://vercel.com/docs/deployments)
3. У редактора сохраните **All Deployments**. Проверьте в приватном окне, что его стабильный домен сначала требует вход Vercel. Для ingress сначала проверьте, что указан `CFOS_MODE=telegram-ingress` и что вход и демо возвращают `404` при доступе владельца. После отдельного одобрения доступности webhook переведите **только ingress** на **Standard Protection**. Доступность стабильного production-домена подтвердите снаружи: `POST {}` без секрета должен вернуть `403` приложения, а не экран Vercel. Preview и уникальные deployment URL оставьте под защитой. Не добавляйте Vercel bypass token в адрес Telegram. [Область Deployment Protection](https://vercel.com/docs/deployment-protection)
4. В Supabase откройте **Authentication → URL Configuration → Site URL** и укажите origin редактора. Используйте этот один домен для входа. TLS, `Secure`, `HttpOnly`, `SameSite=Lax` и путь `/stage` входят в конфигурацию сессионной cookie. Регистрационные и invite callback-маршруты для пилота не требуются.

### Переменные окружения

| Переменная | Где взять значение | Куда вставить |
| --- | --- | --- |
| `CFOS_MODE` | `staging` для редактора, `telegram-ingress` для webhook | Vercel → оба проекта, каждому своё значение |
| `CFOS_STAGE_ORIGIN` | Стабильный HTTPS-адрес редактора из **Domains**, без `/stage` | Vercel → редактор |
| `CFOS_SUPABASE_URL` | Supabase → **Connect**, HTTPS Project URL | Vercel → редактор |
| `CFOS_SUPABASE_PUBLISHABLE_KEY` | Supabase → **Settings → API Keys**, ключ `sb_publishable_` | Vercel → редактор |
| `TELEGRAM_BOT_ID` | Цифры токена до двоеточия или `botId` из `identify` | Vercel → редактор |
| `TELEGRAM_BOT_TOKEN` | BotFather, полный токен | Vercel → ingress **Sensitive**, у оператора в `.env.local` |
| `TELEGRAM_WEBHOOK_SECRET` | Свежие 32 случайных байта в hex, команда `node -p "require('node:crypto').randomBytes(32).toString('hex')"` | Vercel → ingress **Sensitive**, то же значение у оператора в `.env.local` |
| `TELEGRAM_WEBHOOK_URL` | Стабильный HTTPS-домен ingress + `/api/telegram/webhook`, без параметров и завершающего слеша | Vercel → ingress, оператор в `.env.local` |
| `TELEGRAM_DATABASE_URL` | Supabase **Connect → Session pooler**, DSN с пользователем и паролем worker | Vercel → ingress **Sensitive** |
| `TELEGRAM_DATABASE_CA_PEM` | Корневой сертификат из **Database Settings → SSL Configuration**, включая строки PEM | Vercel → ingress, полный многострочный PEM. Можно оставить пустым, если цепочке pooler доверяет Node |
| `TELEGRAM_PAIRING_PROOF` | Одноразовая случайная фраза из шага 2 | Только оператор в `.env.local`, удалить после идентификации |

Секреты не вводите в GitHub, параметры URL или чат команды. Префикс `NEXT_PUBLIC_` не нужен. Пароль администратора БД и Supabase service-role key в приложение не добавляются. [Шаблон переменных](../.env.example)

## 4. Создать проект, включить webhook и проверить пилот

1. Откройте приватный адрес редактора, войдите сначала в Vercel, затем как Owner в Supabase. Выберите организацию **Russia: The Real Cost → Open organization**, заполните название проекта **Russia: The Real Cost**, аудиторию и голос бренда, нажмите **Create project**.
2. В Idea Inbox откройте **Manage Telegram links**, внесите проверенные `userId` и `chatId`, нажмите **Generate pairing code**. Поделитесь командой `/start <код>` только с этим отправителем. Она действительна 15 минут и привязана к боту, чату и проекту. Сначала активируйте webhook, затем попросите отправить команду в личный чат.
3. Выполните `node --env-file=.env.local scripts/telegram-operator.mjs activate`. Скрипт проверит, что старый webhook не указывает на другой URL, проверит ответы ingress `403` без секрета и `400` с секретом для пустого обновления, затем выполнит `setWebhook` и сверит `getWebhookInfo`. Секрет передаётся в JSON Telegram и в заголовке проверочного запроса. Скрипт не печатает токены и адреса старых webhook. Команда `status` показывает совпадение URL, очередь и наличие ошибки. Команда `pause` отключает только ожидаемый URL и сохраняет очередь. [Telegram Bot API](https://core.telegram.org/bots/api#getwebhookinfo)
4. Дождитесь **Paired**, затем отправьте `Idea: How much does a week in Moscow cost?` один раз. Проверьте один ответ **Idea received.**, одну строку с этим текстом и правильным `project_id` в `public.incoming_ideas`, одну запись в Idea Inbox и пустую очередь после обработки в `status`. При необходимости продолжите **Convert to draft → Request review → Approve copy**. Пользователь без членства не должен видеть данные. Повтор одного `update_id` и попытку маршрутизации в другой tenant проверяет mock-тест. Повторно набранное сообщение в Telegram считается новой идеей.
5. Если растёт очередь, появился новый сбой доставки или идея не видна в правильном проекте, остановите новые сообщения. Владелец выполняет `node --env-file=.env.local scripts/telegram-operator.mjs pause` только для ожидаемого URL. Проверьте `active: false` и сохраните очередь. При необходимости верните ранее одобренный код через Vercel и повторите проверку без секрета. Сохраните строки Inbox и историю миграций для диагностики. Проверка `activate` подтверждает доступность HTTP и секрет. Только сообщение из Telegram подтверждает доставку, доступ к hosted БД и исходящий ответ бота.
6. Запишите SHA ручной выкладки, время UTC, маркер тестового сообщения, количество строк (ожидается 1), совпадение проекта и результат проверки пользователя без членства. Зафиксируйте статус очереди и решение оставить webhook активным или приостановить. Передавайте результаты без токенов, DSN, Telegram ID и скриншотов настроек секретов.

### Что проверено и что зависит от аккаунтов

Код использует Node 24. Функция Telegram запрашивает максимум 30 секунд и принимает до 64 КиБ. Лимиты Vercel Hobby с Fluid Compute составляют до 300 секунд на вызов и 4,5 МБ на HTTP-запрос. Pool имеет одно подключение на экземпляр функции, короткий idle timeout и отдельный SQL-лимит worker. При включении используйте один регион рядом с Supabase и `max_connections=1` в Telegram. Hobby не гарантирует отсутствие исчерпания квот или приостановок Supabase Free. Следите за **Usage** обоих сервисов. [Лимиты функций Vercel](https://vercel.com/docs/functions/limitations) · [Подключения Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits)

Без аккаунтов можно воспроизвести `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:modes`, `npm run test:db` и `bash scripts/test-telegram-tls.sh`. Сквозной тест использует mock Telegram и реальную временную PostgreSQL. TLS-тест использует локальный тестовый сертификат и выделенный логин. Фактический доступ к Vercel, Supabase Session pooler и живому боту проверяется после настройки в Dashboard.
