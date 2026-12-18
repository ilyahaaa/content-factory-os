export type StoryKind = 'series' | 'goal' | 'report';
export type StoryContent = Record<string, unknown>;
export type StoryVersion = {
  tenant_id: string; project_id: string; kind: StoryKind; stream: string; revision: number;
  strategy_version: number; currency_version:number|null; content: StoryContent; created_by: string; created_at: string;
  approved_by: string | null; approved_at: string | null;
};
export type PublicReport = { version: number; start: string; end: string;
  metrics: { code: string; currency: string; amount: string; mode: 'exact' | 'rounded' | 'percentage' }[];
};

export const storyLabels = { series: 'Сериалы', goal: 'Цели', report: 'Отчёты' } as const;

export const storyTemplates = {
  series: { title: '', description: '', audience: '', objective: '', cadence: '', seasons: [
    { title: '', episodes: [{ title: '', date: '', chronology: '', material: '', continuation: '' }] },
  ] },
  goal: { title: '', series: '', direction: 'increase', unit: '', start: '', deadline: '',
    initial: '', target: '', actual: [{ date: '', value: '' }],
    plan: [{ date: '', value: '' }], forecast: [{ date: '', value: '', scenario: '' }] },
  report: { period: 'month', start: '', end: '', sources: [], metrics: [
    { code: 'debt', currency: 'RUB', amount: '', mode: 'private' },
  ] },
};

export function roundRatio(numerator: bigint, denominator: bigint) {
  if (denominator <= BigInt(0)) throw new Error('Знаменатель должен быть положительным.');
  const absolute = numerator < BigInt(0) ? -numerator : numerator;
  const rounded = (absolute + denominator / BigInt(2)) / denominator;
  return numerator < BigInt(0) ? -rounded : rounded;
}

export function debtPayment(balance: bigint, annualBasisPoints: bigint, payment: bigint, extra: bigint) {
  if ([balance, annualBasisPoints, payment, extra].some(value => value < BigInt(0))) throw new Error('Укажите неотрицательные значения.');
  if (balance === BigInt(0)) return { interest: BigInt(0), principal: BigInt(0), remaining: BigInt(0), paid: BigInt(0) };
  const interest = roundRatio(balance * annualBasisPoints, BigInt(120000));
  const paid = payment + extra < balance + interest ? payment + extra : balance + interest;
  const principal = paid - interest;
  return { interest, principal, remaining: balance - principal, paid };
}

export function payoffMonths(balance: bigint, annualBasisPoints: bigint, payment: bigint, extra: bigint) {
  if (balance === BigInt(0)) return 0;
  for (let month = 1; month <= 1200; month++) {
    const next = debtPayment(balance, annualBasisPoints, payment, extra).remaining;
    if (next === BigInt(0)) return month;
    if (next >= balance) return null;
    balance = next;
  }
  return null;
}

export function cashResult(revenue: bigint, expenses: bigint, fees: bigint, taxes: bigint) {
  return revenue - expenses - fees - taxes;
}

export function investmentResult(start: bigint, end: bigint, contributions: bigint, withdrawals: bigint) {
  return end - start - contributions + withdrawals;
}

export function goalProgress(goal: StoryContent) {
  if (!Array.isArray(goal.actual)) return null;
  const latest = goal.actual.at(-1);
  if (!latest || typeof latest !== 'object' || typeof latest.value !== 'string') return null;
  const values = [goal.initial, goal.target, latest.value];
  if (!values.every(value => typeof value === 'string' && /^-?\d{1,12}(\.\d{1,4})?$/.test(value))) return null;
  const [start, target, actual] = values.map(Number);
  return { actual, percent: target === start ? null : Math.round(100 * (actual - start) / (target - start)) };
}

export function parseMetricsCsv(input: string) {
  const columns = ['code', 'currency', 'amount', 'mode', 'rounding', 'baseline'];
  const [header, ...lines] = input.trim().split(/\r?\n/);
  if (input.length > 16000 || header !== columns.join(',') || lines.length < 1 || lines.length > 30) {
    throw new Error('CSV должен содержать заголовок code,currency,amount,mode,rounding,baseline и от 1 до 30 строк.');
  }
  return lines.map(line => {
    const cells = line.split(',').map(cell => cell.trim());
    if (cells.length !== columns.length || cells.some(cell => !/^[A-Za-z_0-9-]*$/.test(cell))) {
      throw new Error('В CSV разрешены только коды и целые суммы, без кавычек.');
    }
    return Object.fromEntries(columns.flatMap((key, index) => cells[index] ? [[key, cells[index]]] : []));
  });
}

export function parsePublicLayout(input: string, revision: number): number[] {
  const data = JSON.parse(input);
  if (!data || typeof data !== 'object' || Object.keys(data).length !== 3 ||
    data.version !== 1 || data.reportRevision !== revision || !Array.isArray(data.order) ||
    data.order.length < 1 || data.order.length > 30 ||
    !data.order.every((position: unknown) => Number.isInteger(position)) ||
    [...data.order].sort((left, right) => left - right).some((position, index) => position !== index + 1)) {
    throw new Error('Импорт должен содержать только версию схемы, версию отчёта и порядок карточек.');
  }
  return data.order;
}

export function minorText(amount: string) {
  if (!/^-?\d+$/.test(amount)) return '';
  const negative=amount[0]==='-';
  const digits=(negative?amount.slice(1):amount).padStart(3,'0');
  return (negative?'-':'')+digits.slice(0,-2)+'.'+digits.slice(-2);
}
