import { createECDH, createHash } from 'node:crypto';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { dailyReminderOccurrence, dailyReminderSetting, dateInZone, defaultDailyReminderTime,
  latestDiaryEntry, reminderDefaults, reminderSnapshot, validReminderTime } from '../frontend/src/reminder-model.js';

const failure = (message, publicStatus = 400) => Object.assign(new Error(message), { publicStatus });
const subscriptionId = subscription => subscription
  ? createHash('sha256').update(subscription.endpoint).digest('hex') : null;

export function pushConfig(env) {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = env;
  if (!subject || !publicKey || !privateKey) return null;
  try {
    if (!['https:', 'mailto:'].includes(new URL(subject).protocol)) return null;
    const key = createECDH('prime256v1');
    key.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    if (key.getPublicKey().toString('base64url') !== publicKey) return null;
    return { subject, publicKey, privateKey };
  } catch { return null; }
}

function cleanSubscription(value) {
  if (value === null) return null;
  const { endpoint, keys } = value ?? {};
  if (typeof endpoint !== 'string' || endpoint.length > 2000 || !URL.canParse(endpoint) ||
    !/^[\w-]{87}$/.test(keys?.p256dh ?? '') || !/^[\w-]{22}$/.test(keys?.auth ?? '')) {
    throw failure('通知订阅无效');
  }
  const url = new URL(endpoint);
  const routes = {
    'https://fcm.googleapis.com': '/fcm/send/',
    'https://updates.push.services.mozilla.com': '/wpush/',
    'https://web.push.apple.com': '/',
  };
  if (!Object.hasOwn(routes, url.origin) || !url.pathname.startsWith(routes[url.origin]) ||
    url.username || url.password || url.hash) throw failure('当前浏览器的推送服务暂不受支持');
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

async function update(store, change) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await store.read();
    const next = change(row);
    if (!next || await store.update(row.revision, next)) return { ...row, state: next ?? row.state };
  }
  throw failure('提醒设置刚刚有更新，请重试', 409);
}

export async function resolvePushConfig(store, env, productionUrl) {
  if ([env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT].some(Boolean)) return pushConfig(env);
  if (!productionUrl) return null;
  const parsed = URL.canParse(productionUrl) ? new URL(productionUrl) : null;
  const subject = parsed?.protocol === 'https:' ? parsed.origin : null;
  const { state } = await update(store, ({ state }) => {
    if (state.pushKeys?.subject || !subject) return null;
    return { ...state, pushKeys: { ...(state.pushKeys ?? generateVAPIDKeys()), subject } };
  });
  return state.pushKeys?.subject ? state.pushKeys : null;
}

export async function reminderApi(storage, vapid, action, now = new Date(), device = {}) {
  const { data } = await storage.load();
  const { state, first_used_at } = await update(storage.reminders, ({ state, first_used_at }) => {
    const lastEntryAt = latestDiaryEntry(data.entries, state.lastEntryAt, now);
    const next = { ...state };
    if (lastEntryAt !== (state.lastEntryAt ?? null)) next.lastEntryAt = lastEntryAt;
    const timeZone = device.timeZone;
    if (state.enabled?.[dailyReminderSetting] && timeZone && timeZone.length <= 100 && timeZone !== state.dailyReminderTimeZone &&
      (!state.subscription || subscriptionId(state.subscription) === device.subscriptionId)) {
      try { dateInZone(now, timeZone); next.dailyReminderTimeZone = timeZone; } catch { /* Retain the saved time zone. */ }
    }
    if (!action) return next.lastEntryAt !== state.lastEntryAt || next.dailyReminderTimeZone !== state.dailyReminderTimeZone ? next : null;
    switch (action.type) {
      case 'preferences': {
        const { setting, enabled, timeZone } = action;
        if (!Object.hasOwn(reminderDefaults, setting) || typeof enabled !== 'boolean' || typeof timeZone !== 'string' || timeZone.length > 100) {
          throw failure('提醒设置无效');
        }
        try { dateInZone(now, timeZone); } catch { throw failure('时区无效'); }
        if (setting === dailyReminderSetting) {
          const dailyReminderTime = action.time ?? state.dailyReminderTime ?? defaultDailyReminderTime;
          if (!validReminderTime(dailyReminderTime)) throw failure('请输入有效的提醒时间');
          return { ...next, dailyReminderTime, dailyReminderTimeZone: timeZone, enabled: { ...state.enabled, [setting]: enabled } };
        }
        return { ...next, timeZone, enabled: { ...state.enabled, [setting]: enabled } };
      }
      case 'backup':
        return { ...next, lastBackupAt: now.toISOString() };
      case 'restore-backup-time': {
        const time = typeof action.time === 'string' ? Date.parse(action.time) : NaN;
        if (!Number.isFinite(time) || time > now.getTime()) return null;
        if (state.lastBackupAt && time <= Date.parse(state.lastBackupAt)) return null;
        return { ...next, lastBackupAt: new Date(time).toISOString() };
      }
      case 'dismiss': {
        const { setting, key } = action;
        const { reminders } = reminderSnapshot(next, data, first_used_at, now);
        if (!reminders.some(item => item.setting === setting && item.key === key)) return null;
        return { ...next, dismissed: { ...state.dismissed, [setting]: key } };
      }
      case 'subscription': {
        if (action.value !== null && !vapid) throw failure('后台推送尚未配置', 503);
        const subscription = cleanSubscription(action.value);
        return { ...next, subscription, testPush: subscriptionId(subscription) === state.testPush?.subscriptionId ? state.testPush : null };
      }
      case 'test-push': {
        if (!vapid || !state.subscription || subscriptionId(state.subscription) !== action.subscriptionId) {
          throw failure('请先在此浏览器开启系统通知');
        }
        if (state.testPush && now.getTime() - Date.parse(state.testPush.requestedAt) < 60 * 60_000) {
          throw failure('已有一条测试通知等待发送', 409);
        }
        if (state.lastTestPushAt && now.getTime() - Date.parse(state.lastTestPushAt) < 60_000) {
          throw failure('请等一分钟后再发送测试通知', 429);
        }
        return { ...next, testPush: { subscriptionId: action.subscriptionId, requestedAt: now.toISOString() },
          lastTestPushAt: now.toISOString() };
      }
      default:
        throw failure('提醒操作无效');
    }
  });
  const result = reminderSnapshot(state, data, first_used_at, now);
  return {
    enabled: result.enabled, lastBackupAt: result.lastBackupAt,
    dailyReminderTime: state.dailyReminderTime ?? defaultDailyReminderTime,
    due: result.reminders.filter(item => !item.dismissed).map(({ sent, dismissed, ...item }) => item),
    publicKey: vapid?.publicKey ?? null,
    subscriptionId: subscriptionId(state.subscription),
    testPending: Boolean(state.testPush && subscriptionId(state.subscription) === state.testPush.subscriptionId &&
      now.getTime() - Date.parse(state.testPush.requestedAt) < 60 * 60_000),
  };
}

export async function deliverTest(store, vapid, now, send = sendNotification) {
  const { state, revision } = await store.read();
  const { subscription, testPush } = state;
  if (!testPush || now.getTime() - Date.parse(testPush.requestedAt) < 20_000) return;
  if (!await store.update(revision, { ...state, testPush: null })) return;
  if (!subscription || subscriptionId(subscription) !== testPush.subscriptionId ||
    now.getTime() - Date.parse(testPush.requestedAt) >= 60 * 60_000) return;
  try {
    await send(subscription, JSON.stringify({ type: 'test' }), { vapidDetails: vapid, TTL: 3600, timeout: 5000 });
  } catch (issue) {
    const expired = [404, 410].includes(issue.statusCode);
    await update(store, ({ state: value }) => {
      if (subscriptionId(value.subscription) !== testPush.subscriptionId) return null;
      return expired ? { ...value, subscription: null } : { ...value, testPush: value.testPush ?? testPush };
    });
    if (!expired) throw new Error('Test push delivery failed');
  }
}

export async function runScheduledReminders(storage, vapid, now = new Date(), send = sendNotification) {
  if (!vapid) return;
  let failed = false;
  for (const deliver of [() => deliverReminders(storage, vapid, now, send),
    () => deliverTest(storage.reminders, vapid, now, send)]) {
    try { await deliver(); } catch { failed = true; }
  }
  if (failed) throw new Error('Scheduled reminder delivery failed');
  await update(storage.reminders, ({ state }) => ({ ...state, lastScheduledCheckAt: now.toISOString() }));
}

export async function markScheduledAttempt(store, now = new Date()) {
  await update(store, ({ state }) => ({ ...state, lastScheduledAttemptAt: now.toISOString() }));
}

export async function deliverReminders(storage, vapid, now = new Date(), send = sendNotification, dailyOnly = false) {
  if (!vapid) return;
  const row = await storage.reminders.read();
  if (!row.state.subscription) return;
  const data = dailyOnly ? null : (await storage.load()).data;
  const occurrences = ({ state, first_used_at }) => dailyOnly
    ? [dailyReminderOccurrence(state, now)].filter(Boolean)
    : reminderSnapshot(state, data, first_used_at, now).reminders;
  const due = occurrences(row).filter(item => !item.sent && !item.dismissed);
  let failed = false;
  for (const { setting, key } of due) {
    // Re-read and reserve before sending so overlapping scheduled invocations do not duplicate delivery.
    const current = await storage.reminders.read();
    const { state, revision } = current;
    const subscription = state.subscription;
    if (!subscription || !occurrences(current)
      .some(item => item.setting === setting && item.key === key && !item.sent && !item.dismissed)) continue;
    if (!await storage.reminders.update(revision, { ...state, sent: { ...state.sent, [setting]: key } })) continue;
    try {
      await send(subscription, JSON.stringify({ type: setting === dailyReminderSetting ? 'daily' : 'reminder' }), {
        vapidDetails: vapid, TTL: 3600, timeout: 5000,
      });
    } catch (issue) {
      const expired = [404, 410].includes(issue.statusCode);
      await update(storage.reminders, ({ state: value }) => {
        if (value.sent?.[setting] !== key) return null;
        const sent = { ...value.sent };
        delete sent[setting];
        return { ...value, sent, subscription: expired && subscription.endpoint === value.subscription?.endpoint ? null : value.subscription };
      });
      if (!expired) failed = true;
    }
  }
  if (failed) throw new Error('Push delivery failed');
}
