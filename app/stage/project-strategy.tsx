import type { Scope } from '../../lib/stage/database';
import type { stageRepository } from '../../lib/stage/repository';
import { updateProjectStrategy } from './actions';
import { StrategyForm } from './forms';
import { ProjectCalendar } from './project-overview';

const pilotName = 'Russia: The Real Cost';

const pilotPlan = [
  {
    theme: 'Обычный месяц',
    ideas: [
      ['Куда уходит зарплата за месяц в одном городе?', 'Собрать расходы одного домохозяйства на жильё, продукты, транспорт и связь. Указать город, месяц и состав семьи.'],
      ['Сколько стоит одинаковая продуктовая корзина в двух магазинах?', 'Собрать два чека за одну неделю. Свести упаковки к одинаковому весу и показать скидки.'],
    ],
  },
  {
    theme: 'Жильё',
    ideas: [
      ['Что добавляется к цене аренды?', 'Разобрать одно предложение. Показать отдельно ежемесячный платёж, коммунальные расходы и сумму на въезд.'],
      ['Сколько стоит снять похожую квартиру в двух городах?', 'Сравнить объявления за один месяц. Указать районы, площадь и разброс цен.'],
    ],
  },
  {
    theme: 'Дорога и зарплата',
    ideas: [
      ['Сколько я потрачу на дорогу до работы за месяц?', 'Взять тарифы городского транспорта и число поездок. Показать, когда окупается проездной.'],
      ['Сколько часов работы стоит продуктовая корзина?', 'Взять ту же корзину и явно указать чистый доход и количество рабочих часов в примере.'],
    ],
  },
  {
    theme: 'Сравнение городов',
    ideas: [
      ['В каком городе остаётся больше денег после базовых расходов?', 'Свести жильё, корзину и транспорт за один период. Показать расчёт при одинаковом доходе.'],
      ['Что в сравнениях цен оказалось важнее, чем я думал?', 'Выбрать один вывод из собранных данных и попросить читателей прислать чеки из следующего города.'],
    ],
  },
];

type Repository = ReturnType<typeof stageRepository>;
type Workspace = Awaited<ReturnType<Repository['workspace']>>;

export function ProjectStrategyPanel({ repo, scope, workspace }: {
  repo: Repository; scope: Scope; workspace: Workspace;
}) {
  const { brand, role } = workspace;
  const profile = brand.editorial_profile;
  const isPilot = workspace.project.name.trim().toLowerCase() === pilotName.toLowerCase();
  return <>
    {isPilot && <section className="panel detail-panel stage-project" aria-labelledby="pilot-plan-heading">
      <h2 id="pilot-plan-heading">Первый месяц · {pilotName}</h2>
      <p>Сколько стоит обычная жизнь в разных городах России и что остаётся от зарплаты после базовых расходов.</p>
      <dl>
        <dt>Для кого</dt>
        <dd>Для англоязычных читателей, которым интересно, как люди в России живут на свои деньги.</dd>
        <dt>Как писать</dt>
        <dd>Два поста в неделю в Threads. Начинайте с человека, покупки или ситуации. Показывайте расчёт простыми словами.
          Готовьте русский перевод каждого английского текста перед согласованием.</dd>
        <dt>Что проверять</dt>
        <dd>Указывайте город, дату, единицы и источник каждой цифры. Для чеков закрывайте данные покупателя.
          Сравнивайте одинаковый объём покупок за один период.</dd>
      </dl>
      <ol className="audit stage-events">
        {pilotPlan.map(({ theme, ideas }, index) => <li key={theme}>
          <h3>Неделя {index + 1} · {theme}</h3>
          {ideas.map(([title, task]) => <div key={title}>
            <h4>{title}</h4>
            <p>{task}</p>
          </div>)}
        </li>)}
      </ol>
    </section>}
    <section className="panel detail-panel stage-project" aria-labelledby="stage-project-strategy">
      <h2 id="stage-project-strategy">Стратегия проекта</h2>
      <dl>
        {profile.topic && <><dt>Тематика</dt><dd>{profile.topic}</dd></>}
        <dt>Аудитория</dt><dd>{brand.audience}</dd>
        <dt>Голос</dt><dd>{brand.voice}</dd>
        {profile.pillars.trim() && <><dt>Рубрики</dt><dd><ul>
          {profile.pillars.trim().split(/\r?\n/u).map((pillar, index) => <li key={index}>{pillar}</li>)}
        </ul></dd></>}
        {brand.hook && <><dt>Начало текста</dt><dd>{brand.hook}</dd></>}
        {brand.cta && <><dt>Действие читателя</dt><dd>{brand.cta}</dd></>}
        {brand.evidence_notes && <><dt>Проверка данных</dt><dd>{brand.evidence_notes}</dd></>}
        {brand.reviewed_source_url && <><dt>Проверенный источник</dt><dd>{brand.reviewed_source_url}
          {brand.reviewed_source_at && <> · <time dateTime={brand.reviewed_source_at}>{brand.reviewed_source_at.slice(0, 10)}</time></>}
        </dd></>}
      </dl>
      {role === 'owner' && <>
        <details className="audit">
          <summary>Изменить стратегию · версия {brand.strategy_revision}</summary>
          <StrategyForm key={brand.strategy_revision} action={updateProjectStrategy.bind(null, scope, brand.strategy_revision)} strategy={brand} />
        </details>
        <a className="button secondary" href={'/stage/project-template?' + new URLSearchParams(scope)} download>Скачать шаблон проекта</a>
      </>}
    </section>
    <ProjectCalendar repo={repo} scope={scope} weeks={4} />
  </>;
}
