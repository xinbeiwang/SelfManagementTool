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
export const defaultSettings = { cycleLength: 28, periodLength: 5, side: 'unknown' };
export const initialData = { entries: [], cycles: [], observations: [], settings: defaultSettings };
export const newId = () => globalThis.crypto?.randomUUID?.() ??
  '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c =>
    (Number(c) ^ crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> Number(c) / 4)).toString(16));

export function dateKey(date = new Date()) {
  const part = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

export const parseDate = iso => new Date(`${iso}T12:00:00`);
export function shiftDate(iso, days) {
  const date = parseDate(iso);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}
export const formatDay = (iso, options = { month: 'long', day: 'numeric' }) =>
  new Intl.DateTimeFormat('zh-CN', options).format(parseDate(iso));
export const sectionFor = id => sections.find(section => section.id === id) ?? sections[6];

export function cycleView(cycles, settings, today) {
  const history = [...cycles].sort((a, b) => b.start.localeCompare(a.start));
  const finished = history.map((cycle, i) => ({
    ...cycle,
    periodLength: cycle.end ? daysBetween(cycle.start, cycle.end) + 1 : cycle.periodLength,
    cycleLength: cycle.cycleLength ?? (i > 0 ? daysBetween(cycle.start, history[i - 1].start) : null),
  }));
  const current = finished.find(cycle => cycle.start <= today);
  const mean = values => values.length ? Math.round(values.reduce((a, b) => a + b) / values.length) : null;
  const avgCycle = mean(finished.map(cycle => cycle.cycleLength).filter(Boolean));
  const avgPeriod = mean(finished.map(cycle => cycle.periodLength).filter(Boolean));
  const length = avgCycle ?? settings.cycleLength;
  const period = current?.periodLength ?? avgPeriod ?? settings.periodLength;
  const day = current ? daysBetween(current.start, today) + 1 : 0;
  const ovulation = current && length >= 20 ? shiftDate(current.start, length - 14) : null;
  const window = ovulation ? [shiftDate(ovulation, -2), shiftDate(ovulation, 2)] : null;
  let phase = '暂无周期';
  if (day > length && !(current?.end && today <= current.end)) phase = '等待下次记录';
  else if (day && day <= period) phase = current.end || day === 1 ? '经期' : '预计经期';
  else if (window && today >= window[0] && today <= window[1]) phase = '预计排卵窗口';
  else if (day) phase = window && today > window[1] ? '预计黄体期' : '预计卵泡期';
  return { history: finished, current, day, phase, window, avgCycle, avgPeriod };
}
