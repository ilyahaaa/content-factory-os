export function editorialWeek(timeZone: string, now = new Date(), weeks: 1 | 4 = 1) {
  const date = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(now).map(({ type, value }) => [type, Number(value)]));
  const start = new Date(Date.UTC(date.year, date.month - 1, date.day));
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + weeks * 7);
  return { from: start.toISOString().slice(0, 10), until: end.toISOString().slice(0, 10) };
}
