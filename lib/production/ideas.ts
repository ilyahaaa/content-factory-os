import type { EditorialProfile } from '../stage/database.ts';

export function editorialIdeas(profile: EditorialProfile) {
  const seeds = [...new Set([profile.topic, ...profile.pillars.split(/\r?\n/u)].map(seed => seed.trim()).filter(Boolean))]
    .slice(0, 4);
  return seeds.map((seed, index) => {
    const platform = profile.platforms[index % profile.platforms.length];
    const format = platform === 'threads' ? 'Threads' : index % 3 === 2 ? 'Reels' : 'Carousel';
    const title = profile.language === 'ru'
      ? 'Что известно о теме «' + seed + '» и где проверить цифры?'
      : 'What do we know about ' + seed + ', and where can readers verify the figures?';
    return { format, title };
  });
}
