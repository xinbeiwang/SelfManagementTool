import { cycleView, daysBetween, shiftDate } from './model.js';

export const reminderOptions = [
  ['periodReminderEnabled', '预计月经前提醒', '根据完整周期估算，默认在预计月经日前 2 天提醒。'],
  ['ovulationReminderEnabled', '预计排卵窗口提醒', '默认在预计窗口开始前 1 天提醒。'],
  ['inactiveReminderEnabled', '长时间没有记录时提醒', '连续 3 天没有新增普通日记时提醒一次。'],
  ['backupReminderEnabled', '备份提醒', '距上次导出满 30 天时提醒。'],
];
export const reminderDefaults = Object.fromEntries(reminderOptions.map(([key]) => [key, false]));

export function dateInZone(time, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(time));
  const get = type => parts.find(part => part.type === type).value;
  return [get('year'), get('month'), get('day')].join('-');
}

export function latestDiaryEntry(entries, lastEntryAt, now) {
  return entries.reduce((latest, entry) => {
    const created = new Date(entry.createdAt);
    if (entry.section === 'body' || !(created <= now)) return latest;
    return !latest || created > new Date(latest) ? created.toISOString() : latest;
  }, lastEntryAt ?? null);
}

export function reminderSnapshot(state, data, firstUsedAt, now = new Date()) {
  const today = dateInZone(now, state.timeZone ?? 'UTC');
  const view = cycleView(data.cycles, today);
  const lastEntryAt = latestDiaryEntry(data.entries, state.lastEntryAt, now);
  const idleSince = lastEntryAt ?? firstUsedAt;
  const lastBackupAt = state.lastBackupAt ?? null;
  const backupSince = lastBackupAt ?? firstUsedAt;
  const enabled = { ...reminderDefaults, ...state.enabled };
  const reminders = [];

  function add(setting, key, due, title, action, href, detailDate) {
    if (enabled[setting] && due) reminders.push({
      setting, key, title, action, href, detailDate,
      dismissed: state.dismissed?.[setting] === key,
      sent: state.sent?.[setting] === key,
    });
  }

  if (view.nextDate) {
    const anchor = view.latest.start;
    add('periodReminderEnabled', anchor, today >= shiftDate(view.nextDate, -2) && today <= view.nextDate,
      '根据过去记录，月经可能快到了。', '查看周期', '#/cycle', view.nextDate);
    if (view.window) add('ovulationReminderEnabled', anchor, today >= shiftDate(view.window[0], -1) && today <= view.window[1],
      '预计排卵窗口可能快到了。', '查看周期', '#/cycle', view.window[0]);
  }
  add('inactiveReminderEnabled', idleSince, daysBetween(dateInZone(idleSince, state.timeZone ?? 'UTC'), today) >= 3,
    '最近几天还好吗？要不要记下一点今天的生活？', '写日记', '#/today');
  add('backupReminderEnabled', backupSince, daysBetween(dateInZone(backupSince, state.timeZone ?? 'UTC'), today) >= 30,
    '可以给最近的记录做一次备份了。', '导出数据', '#/settings/data');

  return { reminders, enabled, lastEntryAt, lastBackupAt };
}
