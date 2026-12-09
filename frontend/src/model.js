export const sections = [
  { id: 'sleep', label: '睡眠', hint: '记录入睡、醒来和睡眠感受', color: 'lilac' },
  { id: 'food', label: '饮食', hint: '记录今天吃过的东西', color: 'peach' },
  { id: 'reading', label: '阅读', hint: '记录读到的内容和想法', color: 'blue' },
  { id: 'gratitude', label: '感恩', hint: '记录值得感谢的瞬间', color: 'pink' },
  { id: 'life', label: '生活记录', hint: '记录今天发生的事情', color: 'green' },
  { id: 'reflection', label: '灵感与反思', hint: '记录突然想到的想法', color: 'yellow' },
  { id: 'quick_note', label: '随手文字', hint: '随手记下你想留存的文字', color: 'lilac' },
  { id: 'body', label: '身体状态', hint: '记录身体感受', color: 'pink' },
];

export const symptoms = {
  insomnia: '失眠', breast_tenderness: '乳房胀痛', ovulation_pain: '排卵痛',
  abdominal_pain: '腹痛', headache: '头痛', mood_swings: '情绪波动', fatigue: '疲劳',
};
export const sides = { left: '左侧', right: '右侧', both: '双侧', unknown: '未记录' };
export const initialData = { entries: [], cycles: [], observations: [] };
export const journalData = ({ entries, cycles, observations }) => ({ entries, cycles, observations });
export const newId = () => globalThis.crypto?.randomUUID?.() ??
  '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c =>
    (Number(c) ^ crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> Number(c) / 4)).toString(16));

export function dateKey(date = new Date()) {
  const part = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

export const parseDate = iso => new Date(`${iso}T12:00:00`);
export function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function shiftDate(iso, days) {
  const date = parseDate(iso);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}
export function formatDay(iso, options = { month: 'long', day: 'numeric' }, dateFormat = 'localized') {
  if (dateFormat === 'iso' && options.month && options.day && !options.weekday) {
    return options.year ? iso : iso.slice(5);
  }
  return new Intl.DateTimeFormat('zh-CN', options).format(parseDate(iso));
}
export const sectionFor = id => sections.find(section => section.id === id) ?? sections[6];

const average = values => values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;

function estimatedOvulation(periodStart) {
  const ovulationDate = shiftDate(periodStart, -14);
  return { ovulationDate, window: [shiftDate(ovulationDate, -5), shiftDate(ovulationDate, 1)] };
}

export function cycleView(cycles, today = dateKey()) {
  const ordered = [...cycles].sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
  const history = ordered.map(cycle => {
    const complete = validDay(cycle.start) && validDay(cycle.end) && cycle.end >= cycle.start;
    return {
      ...cycle, complete,
      periodLength: complete ? daysBetween(cycle.start, cycle.end) + 1 : null,
      cycleLength: null,
    };
  });
  const complete = history.filter(cycle => cycle.complete);
  const lengths = [];
  for (let index = 1; index < complete.length; index++) {
    const previous = complete[index - 1];
    const length = daysBetween(previous.start, complete[index].start);
    if (length > 0) {
      previous.cycleLength = length;
      lengths.push(length);
    }
  }
  const avgCycle = average(lengths);
  const avgPeriod = average(complete.map(cycle => cycle.periodLength));
  const minCycle = lengths.length ? Math.min(...lengths) : null;
  const maxCycle = lengths.length ? Math.max(...lengths) : null;
  const latest = history.at(-1);
  const latestComplete = complete.at(-1);
  const recent = complete.slice(-3);
  const recentLengths = recent.slice(0, -1).map(cycle => cycle.cycleLength).filter(Boolean);
  const predictionAverage = recent.length === 3 && recentLengths.length === 2 ? average(recentLengths) : null;
  const nextDate = predictionAverage ? shiftDate(latestComplete.start, predictionAverage) : null;
  const predictedPeriodLength = nextDate ? average(recent.map(cycle => cycle.periodLength)) : null;
  const forecasts = [];
  if (nextDate) {
    const elapsed = daysBetween(latestComplete.start, today);
    const first = Math.max(1, Math.ceil((elapsed - predictedPeriodLength + 1) / predictionAverage));
    for (let offset = first; offset < first + 3; offset++) {
      const start = shiftDate(latestComplete.start, offset * predictionAverage);
      forecasts.push({ start, end: shiftDate(start, predictedPeriodLength - 1), ...estimatedOvulation(start) });
    }
  }
  const shortestRecent = Math.min(...recentLengths);
  const longestRecent = Math.max(...recentLengths);
  const range = nextDate && longestRecent - shortestRecent >= 7
    ? [shiftDate(latestComplete.start, shortestRecent), shiftDate(latestComplete.start, longestRecent)] : null;
  const { ovulationDate, window } = nextDate ? estimatedOvulation(nextDate) : { ovulationDate: null, window: null };
  return { history: history.reverse(), completeCount: complete.length, latest, latestComplete,
    avgCycle, avgPeriod, minCycle, maxCycle, predictionAverage, predictedPeriodLength, forecasts, nextDate, range, ovulationDate, window,
    pastEstimate: nextDate && nextDate < today };
}

export function symptomTrends(observations, history) {
  const periods = history.filter(cycle => cycle.complete);
  const beforePeriod = new Set();
  const dayFiveSix = new Set();
  const tenderness = new Map();
  const ovulation = { left: 0, right: 0, both: 0, unknown: 0 };
  for (const { date, events } of observations) {
    if (events.some(event => event.type === 'insomnia')) {
      if (periods.some(cycle => {
        const days = daysBetween(date, cycle.start);
        return days >= 1 && days <= 7;
      })) beforePeriod.add(date);
      if (periods.some(cycle => date <= cycle.end && [4, 5].includes(daysBetween(cycle.start, date)))) dayFiveSix.add(date);
    }
    if (events.some(event => event.type === 'breast_tenderness')) {
      const current = history.find(cycle => cycle.start <= date);
      tenderness.set(date, current?.complete ? daysBetween(current.start, date) + 1 : null);
    }
    for (const event of events) if (event.type === 'ovulation_pain') {
      ovulation[Object.hasOwn(ovulation, event.side) ? event.side : 'unknown']++;
    }
  }
  return { beforePeriod: [...beforePeriod].sort().reverse(), dayFiveSix: [...dayFiveSix].sort().reverse(),
    tenderness: [...tenderness].sort(([a], [b]) => b.localeCompare(a)), ovulation };
}
