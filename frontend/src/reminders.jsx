import React, { useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { useDisplayDate } from './preferences.jsx';
import { reminderOptions } from './reminder-model.js';
import { fetchWithSession } from './session.js';

export function useReminders(storage, data, today, lastBackup) {
  const [snapshot, setSnapshot] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const sequence = useRef(0);
  const writing = useRef(false);
  const cloud = storage?.mode === 'cloud';

  async function request(action) {
    const response = await fetchWithSession('/api/reminders', action ? {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
    } : undefined);
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(result?.error ?? '暂时无法读取提醒');
    }
    return response.json();
  }

  useEffect(() => {
    if (!cloud) return;
    let active = true;
    async function refresh() {
      if (writing.current) return;
      const id = ++sequence.current;
      try {
        let result = await request();
        if (active && id === sequence.current && lastBackup && (!result.lastBackupAt || lastBackup > result.lastBackupAt)) {
          result = await request({ type: 'restore-backup-time', time: lastBackup });
        }
        if (active && id === sequence.current) { setSnapshot(result); setLoadError(''); }
      } catch {
        if (active && id === sequence.current) setLoadError('暂时无法连接提醒服务，请稍后重试。');
      }
    }
    const check = () => { if (!document.hidden) void refresh(); };
    void refresh();
    document.addEventListener('visibilitychange', check);
    return () => { active = false; document.removeEventListener('visibilitychange', check); };
  }, [cloud, data, today, lastBackup]);

  async function save(action) {
    if (!cloud || writing.current) throw new Error('提醒服务暂不可用，请稍后重试。');
    writing.current = true;
    ++sequence.current;
    setSaving(true);
    try {
      const result = await request(action);
      setSnapshot(result);
      setLoadError('');
    } finally { writing.current = false; setSaving(false); }
  }
  return { snapshot, saving, save, loadError, cloud };
}

function browserPermission() {
  return 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator
    ? Notification.permission : 'unsupported';
}

async function subscriptionId(subscription) {
  if (!subscription) return null;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subscription.endpoint));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function pushKeyBytes(key) {
  const base64 = key.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), value => value.charCodeAt(0));
}

function matchesPushKey(key, publicKey) {
  if (!key || !publicKey) return false;
  const expected = pushKeyBytes(publicKey);
  const actual = new Uint8Array(key);
  return actual.length === expected.length && actual.every((byte, index) => byte === expected[index]);
}

export function ReminderSettings({ reminders, forecast }) {
  const formatDay = useDisplayDate();
  const { snapshot, saving, save, loadError, cloud } = reminders;
  const [permission, setPermission] = useState(browserPermission);
  const [browserSubscription, setBrowserSubscription] = useState(null);
  const [authorizing, setAuthorizing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    async function refresh() {
      setPermission(browserPermission());
      const registration = await navigator.serviceWorker?.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      const id = await subscriptionId(subscription);
      if (active) setBrowserSubscription(subscription ? { id, key: subscription.options.applicationServerKey } : null);
    }
    const check = () => void refresh().catch(() => {});
    check();
    window.addEventListener('focus', check);
    return () => { active = false; window.removeEventListener('focus', check); };
  }, []);

  async function requestPermission() {
    setFeedback('');
    setError('');
    setAuthorizing(true);
    let registration;
    let created;
    try {
      if (!snapshot?.publicKey) throw new Error('此部署尚未启用后台推送。');
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== 'granted') return;
      registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) throw new Error('应用正在准备通知，请刷新页面后重试。');
      const applicationServerKey = pushKeyBytes(snapshot.publicKey);
      let previous = await registration.pushManager.getSubscription();
      if (previous && (!matchesPushKey(previous.options.applicationServerKey, snapshot.publicKey) ||
        await subscriptionId(previous) !== snapshot.subscriptionId)) {
        await previous.unsubscribe();
        previous = null;
      }
      const subscription = previous ?? await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey,
      });
      if (!previous) created = subscription;
      await save({ type: 'subscription', value: subscription.toJSON() });
      setBrowserSubscription({ id: await subscriptionId(subscription), key: subscription.options.applicationServerKey });
      setFeedback('已保存此浏览器的通知订阅。');
    } catch (issue) {
      await created?.unsubscribe().catch(() => {});
      setError(issue.message || '暂时无法开启通知。');
    } finally { setAuthorizing(false); }
  }

  async function disableNotifications() {
    setAuthorizing(true);
    setFeedback('');
    setError('');
    try {
      await save({ type: 'subscription', value: null });
      const registration = await navigator.serviceWorker.getRegistration();
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
      setBrowserSubscription(null);
      setFeedback('已关闭系统通知。');
    } catch (issue) { setError(issue.message); }
    finally { setAuthorizing(false); }
  }

  const pushConfigured = Boolean(snapshot?.publicKey);
  const subscribed = permission === 'granted' && browserSubscription?.id && snapshot?.subscriptionId === browserSubscription.id &&
    matchesPushKey(browserSubscription.key, snapshot.publicKey);
  const canEnablePush = pushConfigured && !subscribed && ['default', 'granted'].includes(permission);
  const enabledCount = snapshot && reminderOptions.filter(([setting]) => snapshot.enabled[setting]).length;

  async function queueTest() {
    setFeedback('');
    setError('');
    try { await save({ type: 'test-push', subscriptionId: browserSubscription.id }); }
    catch (issue) { setError(issue.message); }
  }

  return <>
    {snapshot && <>
      <p className="panel-description">{enabledCount ? `应用内提醒已开启 ${enabledCount} 项。` : '应用内提醒全部关闭。'}打开应用后会检查已开启的提醒。</p>
      <p className="panel-description">{!pushConfigured ? '后台系统通知尚未配置。'
        : permission === 'unsupported' ? '当前浏览器不支持系统通知，将使用应用内提醒。'
        : permission === 'denied' ? '通知权限已被拒绝。请打开 Chrome 的「设置 → 网站设置 → 通知」，允许本站后返回。'
        : subscribed ? '此浏览器已订阅系统通知。'
        : '此浏览器尚未开启系统通知。'}</p>
    </>}
    {(canEnablePush || snapshot?.subscriptionId) && <div className="action-group wrap">
      {canEnablePush &&
        <button className="soft-btn" onClick={requestPermission}
          disabled={saving || authorizing}>开启系统通知</button>}
      {snapshot?.subscriptionId &&
        <button className="soft-btn" onClick={disableNotifications} disabled={saving || authorizing}>关闭系统通知</button>}
      {subscribed && pushConfigured && <button className="soft-btn" onClick={queueTest}
        disabled={saving || authorizing || snapshot.testPending}>发送测试通知</button>}
    </div>}
    {subscribed && snapshot.testPending && <p className="panel-description" role="status">
      测试通知已排队。现在可以关闭应用，等待下次定时检查，通常在 15 分钟内。
    </p>}
    {!cloud && <p className="panel-description">提醒设置需要连接 Supabase。</p>}
    {loadError && <p className="error-text" role="alert">{loadError}</p>}
    {reminderOptions.map(([setting, label, description], index) => <div key={setting}>
      <label className="settings-toggle">
        <input type="checkbox" checked={Boolean(snapshot?.enabled[setting])} disabled={!snapshot || saving || authorizing}
          onChange={async event => {
            const enabled = event.target.checked;
            setFeedback('');
            setError('');
            try {
              await save({ type: 'preferences', setting, enabled, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
              setFeedback('已保存提醒设置。');
            } catch (issue) { setError(issue.message); }
          }}/>
        <span>{label}</span>
      </label>
      <p className="panel-description">{description}{index === 0 && forecast.nextDate ? ' 预计月经日期 ' + formatDay(forecast.nextDate) : ''}</p>
    </div>)}
    {!forecast.nextDate && <p className="panel-description">记录更多完整周期后即可预测</p>}
    {feedback && <p className="panel-description" role="status">{feedback}</p>}
    {error && <p className="error-text" role="alert">{error}</p>}
  </>;
}

export function ReminderCards({ reminders }) {
  const [error, setError] = useState('');
  const formatDay = useDisplayDate();
  const due = reminders.snapshot?.due;
  if (!due?.length) return null;
  return <section className="app-reminders" aria-label="提醒">
    {due.map(item => <article key={item.setting} className="panel reminder-card">
      <Bell size={18} aria-hidden="true"/>
      <div><p>{item.title}{item.detailDate && ' ' + formatDay(item.detailDate)}</p>
        <div className="action-group wrap">
          <a className="text-btn" href={item.href}>{item.action}</a>
          <button type="button" className="text-btn" disabled={reminders.saving} onClick={async () => {
            setError('');
            try { await reminders.save({ type: 'dismiss', setting: item.setting, key: item.key }); }
            catch (issue) { setError(issue.message); }
          }}>知道了</button>
        </div>
      </div>
    </article>)}
    {error && <p className="error-text" role="alert">{error}</p>}
  </section>;
}
