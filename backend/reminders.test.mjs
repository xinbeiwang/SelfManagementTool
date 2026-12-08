import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import { deliverReminders, pushConfig, reminderApi, resolvePushConfig, runScheduledReminders } from './reminders.mjs';

const first_used_at = '2026-11-01T08:00:00Z';
const clock = day => new Date(day + 'T09:00:00Z');
const diary = (day, section = 'life') => ({ createdAt: clock(day).toISOString(), section });
const fixture = initial => {
  let row = { first_used_at, revision: 0, state: initial };
  const data = { entries: [], cycles: [] };
  return {
    data,
    async load() { return { data }; },
    reminders: {
      async read() { return structuredClone(row); },
      async update(revision, state) {
        if (row.revision !== revision) return false;
        row = { ...row, state, revision: row.revision + 1 };
        return true;
      },
    },
  };
};

test('forecast reminders require complete cycles and follow edits and deletion', async () => {
  const store = fixture({ enabled: { periodReminderEnabled: true, ovulationReminderEnabled: true } });
  const result = day => reminderApi(store, null, null, clock(day));
  store.data.cycles = [{ start: '2026-09-15', end: '2026-09-19' },
    { start: '2026-10-13', end: '2026-10-16' }, { start: '2026-11-10', end: null }];
  assert.deepEqual((await result('2026-11-18')).due, []);
  assert.deepEqual((await result('2026-12-06')).due, []);
  store.data.cycles[2].end = '2026-11-14';
  assert.deepEqual((await result('2026-11-17')).due, []);
  const [ovulation] = (await result('2026-11-18')).due;
  assert.equal(ovulation.setting, 'ovulationReminderEnabled');
  assert.equal(ovulation.detailDate, '2026-11-19');
  assert.deepEqual((await result('2026-12-05')).due, []);
  assert.equal((await result('2026-12-06')).due[0].detailDate, '2026-12-08');
  store.data.cycles[2].start = '2026-11-11';
  assert.deepEqual((await result('2026-11-18')).due, []);
  assert.equal((await result('2026-11-20')).due[0].detailDate, '2026-11-21');
  assert.deepEqual((await result('2026-12-07')).due, []);
  assert.equal((await result('2026-12-08')).due[0].detailDate, '2026-12-10');
  store.data.cycles.pop();
  assert.deepEqual((await result('2026-12-07')).due, []);
});

test('inactivity is dismissed once per quiet spell and resets only on a new diary entry', async () => {
  const store = fixture({ enabled: { inactiveReminderEnabled: true } });
  store.data.entries.push(diary('2026-12-01'), diary('2026-12-03', 'body'));
  const check = (day, action) => reminderApi(store, null, action, clock(day));
  assert.deepEqual((await check('2026-12-03')).due, []);
  const [first] = (await check('2026-12-04')).due;
  await check('2026-12-04', { type: 'dismiss', setting: first.setting, key: first.key });
  assert.deepEqual((await check('2026-12-05')).due, []);
  store.data.entries.push(diary('2026-12-05'));
  assert.deepEqual((await check('2026-12-05')).due, []);
  assert.deepEqual((await check('2026-12-07')).due, []);
  const [next] = (await check('2026-12-08')).due;
  assert.equal(next.setting, first.setting);
  assert.notEqual(next.key, first.key);
});

test('the 30-day backup window uses the latest export and keeps the backup shortcut', async () => {
  const store = fixture({ enabled: { backupReminderEnabled: true } });
  const check = (day, action) => reminderApi(store, null, action, clock(day));
  assert.deepEqual((await check('2026-11-30')).due, []);
  assert.equal((await check('2026-12-01')).due[0].href, '#/settings/data');
  await check('2026-12-02', { type: 'restore-backup-time', time: clock('2026-11-20').toISOString() });
  assert.deepEqual((await check('2026-12-03')).due, []);
  const exported = await check('2026-12-05', { type: 'backup' });
  assert.equal(exported.lastBackupAt, clock('2026-12-05').toISOString());
  assert.deepEqual((await check('2027-01-03')).due, []);
  assert.equal((await check('2027-01-04')).due[0].setting, 'backupReminderEnabled');
});

test('the scheduled dispatcher deduplicates sends and removes an expired subscription', async () => {
  const keys = generateVAPIDKeys();
  const vapid = pushConfig({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: 'mailto:test@example.org' });
  assert.ok(vapid);
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/test',
    keys: { p256dh: keys.publicKey, auth: Buffer.alloc(16, 11).toString('base64url') },
  };
  const store = fixture({ enabled: { backupReminderEnabled: true } });
  await assert.rejects(reminderApi(store, vapid, { type: 'subscription', value: { ...subscription, endpoint: 'https://other.example/endpoint' } },
    clock('2026-12-02')), /暂不受支持/);
  const saved = await reminderApi(store, vapid, { type: 'subscription', value: subscription }, clock('2026-12-02'));
  assert.match(saved.subscriptionId, /^[a-f0-9]{64}$/);
  assert.equal(saved.publicKey, keys.publicKey);
  assert.equal(saved.subscription, undefined);
  let count = 0;
  let expire = false;
  const send = async (target, payload, options) => {
    assert.equal(target.endpoint, subscription.endpoint);
    assert.deepEqual(JSON.parse(payload), { type: 'reminder' });
    const request = generateRequestDetails(target, payload, options);
    assert.equal(request.headers['Content-Encoding'], 'aes128gcm');
    assert.ok(Buffer.isBuffer(request.body));
    count++;
    if (expire) throw Object.assign(new Error('Gone'), { statusCode: 410 });
  };
  await Promise.all([deliverReminders(store, vapid, clock('2026-12-02'), send),
    deliverReminders(store, vapid, clock('2026-12-02'), send)]);
  assert.equal(count, 1);
  await reminderApi(store, vapid, { type: 'backup' }, clock('2026-12-02'));
  expire = true;
  await deliverReminders(store, vapid, clock('2027-01-01'), send);
  assert.equal(count, 2);
  assert.equal((await store.reminders.read()).state.subscription, null);
});

test('production initializes one stable key pair and keeps private material out of the reminder API', async () => {
  const store = fixture({});
  const origin = 'https://journal.example';
  assert.equal(await resolvePushConfig(store.reminders, {}), null);
  const [first, second] = await Promise.all([
    resolvePushConfig(store.reminders, {}, origin), resolvePushConfig(store.reminders, {}, origin),
  ]);
  assert.deepEqual(first, second);
  assert.equal(first.subject, origin);
  const result = await reminderApi(store, first, null);
  assert.equal(result.publicKey, first.publicKey);
  assert.ok(!JSON.stringify(result).includes(first.privateKey));
});

test('the queued test uses the same encrypted transport when the app is closed', async () => {
  const store = fixture({});
  const vapid = await resolvePushConfig(store.reminders, {}, 'https://journal.example');
  const value = { endpoint: 'https://fcm.googleapis.com/fcm/send/demo',
    keys: { p256dh: generateVAPIDKeys().publicKey, auth: Buffer.alloc(16).toString('base64url') } };
  const clockTime = new Date('2026-12-08T10:00:00Z');
  const saved = await reminderApi(store, vapid, { type: 'subscription', value }, clockTime);
  const action = { type: 'test-push', subscriptionId: saved.subscriptionId };
  assert.equal((await reminderApi(store, vapid, action, clockTime)).testPending, true);
  await assert.rejects(reminderApi(store, vapid, action, clockTime), { publicStatus: 409 });
  let deliveries = 0;
  const send = async (target, payload, options) => {
    assert.deepEqual(target, value);
    assert.deepEqual(JSON.parse(payload), { type: 'test' });
    assert.equal(generateRequestDetails(target, payload, options).headers['Content-Encoding'], 'aes128gcm');
    deliveries++;
  };
  const checkAt = new Date('2026-12-08T10:15:00Z');
  await Promise.all([runScheduledReminders(store, vapid, checkAt, send), runScheduledReminders(store, vapid, checkAt, send)]);
  assert.equal(deliveries, 1);
  assert.equal((await reminderApi(store, vapid, null, checkAt)).testPending, false);
  assert.equal((await store.reminders.read()).state.lastScheduledCheckAt, checkAt.toISOString());
});

test('daily diary reminder checks local wall time independently of existing entries', async () => {
  const store = fixture({});
  const at = time => new Date(time + ':00Z');
  const morning = { type: 'preferences', setting: 'dailyReminderEnabled', enabled: true, time: '08:07', timeZone: 'Asia/Shanghai' };
  const check = (time, action, timeZone) => reminderApi(store, null, action, at(time), { timeZone });
  const initial = await check('2026-12-07T23:59');
  assert.equal(initial.enabled.dailyReminderEnabled, false);
  assert.equal(initial.dailyReminderTime, '20:00');
  await check('2026-12-08T00:00', morning);
  assert.deepEqual((await check('2026-12-08T00:06')).due, []);
  const first = (await check('2026-12-08T00:07')).due[0];
  assert.equal(first.key, '2026-12-08');
  assert.equal(first.href, '#/today');
  store.data.entries.push({ section: 'life', createdAt: at('2026-12-08T00:01').toISOString() });
  assert.equal((await check('2026-12-08T00:08')).due[0].key, first.key);
  await check('2026-12-08T00:08', { type: 'dismiss', setting: first.setting, key: first.key });
  assert.deepEqual((await check('2026-12-08T12:00', { ...morning, time: '20:00' })).due, []);
  assert.deepEqual((await check('2026-12-09T12:00', null, 'Europe/Berlin')).due, []);
  assert.equal((await check('2026-12-09T19:00')).due[0].key, '2026-12-09');
});

test('minute scheduler sends at most one daily push before allowing the next local date', async () => {
  const store = fixture({ enabled: { dailyReminderEnabled: true }, dailyReminderTime: '23:59', dailyReminderTimeZone: 'UTC' });
  const vapid = await resolvePushConfig(store.reminders, {}, 'https://journal.example');
  const value = { endpoint: 'https://fcm.googleapis.com/fcm/send/demo',
    keys: { p256dh: generateVAPIDKeys().publicKey, auth: Buffer.alloc(16).toString('base64url') } };
  await reminderApi(store, vapid, { type: 'subscription', value }, clock('2026-12-08'));
  let count = 0;
  const send = async (target, payload) => {
    assert.equal(target.endpoint, value.endpoint);
    assert.deepEqual(JSON.parse(payload), { type: 'daily' });
    count++;
  };
  const tick = iso => deliverReminders(store, vapid, new Date(iso), send, true);
  await tick('2026-12-08T23:58:00Z');
  assert.equal(count, 0);
  await Promise.all([tick('2026-12-08T23:59:00Z'), tick('2026-12-08T23:59:01Z')]);
  assert.equal(count, 1);
  await tick('2026-12-09T00:00:00Z');
  assert.equal(count, 1);
  await tick('2026-12-09T23:59:00Z');
  assert.equal(count, 2);
});
