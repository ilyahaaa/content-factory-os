import type { Story } from './reel-pack.ts';
import { shootingList } from './reel.ts';

// Authored choices for the Russian starter series. No private copy or media in browser storage.
export const styles = ['Бумага', 'Ночь', 'Коралл'] as const;
export const decisions = ['На потом', 'Уже было', 'Не моя тема', 'Нет кадров', 'Не мой тон'] as const;
type Feature = {
  id: string; series: string; alternatives: [string, string]; idea: string; verify: string;
  motif: 'bread' | 'coffee' | 'bag' | 'film' | 'ticket' | 'letter';
};
const features: Record<string,Feature> = {
  'Я же только за хлебом': {
    id:'bread', series:'Деньги решают', motif:'bread',
    alternatives:['Кто добавил кофе в мой список?', 'За хлебом я отправился не один.'],
    idea:'Маленький детектив у кухонного стола. Подозреваемый появляется в последнем кадре.',
    verify:'Покажите свой список или разыграйте сценку без сумм и чеков.'
  },
  'За что кофейня платит автору': {
    id:'cafe', series:'Почему за это платят?', motif:'coffee',
    alternatives:['Кофейне нужны мои подписчики?', 'Что я могу продать кофейне?'],
    idea:'Предложите кофейне короткий ролик для её страницы. Покажите пробную съёмку.',
    verify:'Пока нет заказа, говорите о предложении. Спросите разрешение перед съёмкой в заведении.'
  },
  'Доставка, которая просит добавки': {
    id:'basket', series:'Так устроены деньги', motif:'bag',
    alternatives:['Сколько стоит бесплатная доставка?', 'Корзина просит ещё одну покупку.'],
    idea:'Два варианта заказа рядом. Дайте зрителю угадать, за какой придётся заплатить больше.',
    verify:'Сверьте обе итоговые суммы у одного продавца. Уберите адрес и номер заказа.'
  },
  'Как проверить идею до покупки техники': {
    id:'gear', series:'Батя платит', motif:'film',
    alternatives:['Мой первый штатив стоит на полке.', 'Сниму ролик без нового штатива?'],
    idea:'Снимите один и тот же кадр с рук и с опорой из книг. Сравнение видно сразу.',
    verify:'Снимайте на устойчивой поверхности. Не приписывайте ролику несуществующий заказ.'
  },
  'Где прячется цена упаковки': {
    id:'size', series:'Так устроены деньги', motif:'bag',
    alternatives:['А если сравнить цену за грамм?', 'Большая пачка точно выгоднее?'],
    idea:'Дайте зрителю выбрать между двумя пачками. Потом откройте вес и пересчитайте цену.',
    verify:'Проверьте массу нетто и стоимость на одну дату. Сравнивайте одинаковые единицы.'
  },
  'Во сколько обходится один дубль': {
    id:'take', series:'Батя платит', motif:'film',
    alternatives:['А кто посчитает неудачные дубли?', 'Включу таймер до первого дубля.'],
    idea:'Вместо догадок о времени на блог покажите таймер от первого дубля до монтажа.',
    verify:'Используйте фактический замер. Отметьте паузы и не показывайте личные уведомления.'
  },
  'Скидка на то, за чем не пришёл': {
    id:'sale', series:'Дорогие ошибки', motif:'ticket',
    alternatives:['У меня скидка. А зачем мне это?', 'У кассы список стал длиннее.'],
    idea:'Список покупок встречается с ценником. Оставьте развязку до кассы.',
    verify:'Обойдитесь без вымышленных цен. Если показываете скидку, проверьте условия.'
  },
  'Можно ли считать обещание доходом': {
    id:'paid', series:'Почему за это платят?', motif:'letter',
    alternatives:['Мне ответили. Где мои деньги?', 'Сколько денег в слове «обсудим»?'],
    idea:'Разложите на столе три конверта. Зритель увидит разницу между интересом, заказом и оплатой.',
    verify:'Прямо назовите пример условным. Реальные доходы считайте только по поступлениям.'
  }
};
export function featureFor(title:string):Feature|undefined {
  return Object.hasOwn(features,title) ? features[title] : undefined;
}
export type Picked = {hook:number; style:number; reason?:typeof decisions[number]};
export type Choices = Partial<Record<string,Picked>>;
export const initial:Picked = {hook:0,style:0};
export function choiceKey(viewer:string,tenant:string,project:string) {
  return ['astra.edition.v1',viewer,tenant,project].join('/');
}
export function readChoices(raw:string|null): Choices {
  if (!raw || raw.length>4096) return {};
  const out:Choices={};
  try {
    const data=JSON.parse(raw);
    for(const {id} of Object.values(features)) {
      const row=data?.[id];
      if(!row || ![0,1,2].includes(row.hook) || ![0,1,2].includes(row.style)) continue;
      out[id]={hook:row.hook,style:row.style,reason:decisions.includes(row.reason)?row.reason:undefined};
    }
  } catch {return {};}
  return out;
}

export function prepareStory(story:Story,choice:Picked):Story {
  const meta=featureFor(story.title);
  if (!meta) return story;
  const [action,first,length]=story.shots[0];
  const hook=[first,...meta.alternatives][choice.hook];
  // The visual choice travels with the versioned shooting note, never the public captions.
  return {title:story.title,shots:[[action+' Обложка «'+styles[choice.style]+'».',hook,length],...story.shots.slice(1)]};
}

export type Cover = {title:string; hook:string; style:number};
export function savedCover(item:{title:string;format:string;body:string}):Cover|null {
  if(item.format!=='Reels storyboard'||!featureFor(item.title)) return null;
  const shot=shootingList(item.body)[0];
  if(!shot || !shot.caption || [...shot.caption].length>42) return null;
  const style=styles.findIndex(name=>shot.direction.endsWith(' Обложка «'+name+'».'));
  return style<0 ? null : {title:item.title,hook:shot.caption,style};
}
