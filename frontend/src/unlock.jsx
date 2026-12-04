import React, { useEffect, useState } from 'react';
import { Flower2 } from 'lucide-react';
import { lockApp, unlockApp, watchSessionLock } from './session.js';

const ended = '会话已结束，请重新解锁。';

function UnlockPage({ notice, initialError, onUnlock }) {
  const [pin, setPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      onUnlock(await unlockApp(pin));
    } catch (issue) { setError(issue.message || '暂时无法解锁，请稍后重试'); }
    finally { setSaving(false); }
  }
  return <main className="unlock-page">
    <section className="panel unlock-panel">
      <div className="unlock-brand"><span className="brand-icon"><Flower2 size={24} strokeWidth={1.7}/></span>
        <div><h1>日常与周期</h1><p>LifeCycle Journal</p></div></div>
      <h2>解锁应用</h2>
      {notice && <p className="panel-description" role="status">{notice}</p>}
      <form className="editor" onSubmit={submit}>
        <label className="form-field">PIN 或密码<input type="password" autoComplete="current-password" required maxLength={256}
          value={pin} onChange={event => setPin(event.target.value)} /></label>
        {(error || initialError) && <p className="error-text" role="alert">{error || initialError}</p>}
        <button className="primary-btn" disabled={saving}>{saving ? '正在解锁…' : '解锁'}</button>
      </form>
    </section>
  </main>;
}

export function UnlockGate({ renderJournal }) {
  const [session, setSession] = useState(undefined);
  const [notice, setNotice] = useState('');
  const [initialError, setInitialError] = useState('');

  useEffect(() => {
    let current = true;
    const unwatch = watchSessionLock(() => {
      if (!current) return;
      setSession(null);
      setNotice(ended);
    });
    async function initialize() {
      try {
        const response = await fetch('/api/status', { cache: 'no-store' });
        if (response.status === 401) {
          if (current) setSession(null);
          return;
        }
        if (!response.ok) throw new Error();
        const status = await response.json();
        if (!Number.isSafeInteger(status.expiresAt)) throw new Error();
        if (current) setSession(status);
      } catch {
        if (current) { setInitialError('暂时无法检查解锁状态，请稍后重试。'); setSession(null); }
      }
    }
    void initialize();
    return () => { current = false; unwatch(); };
  }, []);

  useEffect(() => {
    if (!session) return;
    const timeout = setTimeout(() => {
      setSession(null);
      setNotice(ended);
    }, Math.max(0, session.expiresAt - Date.now()));
    return () => clearTimeout(timeout);
  }, [session]);

  if (session === undefined) return <main className="unlock-page"><p role="status">正在检查解锁状态…</p></main>;
  if (!session) return <UnlockPage notice={notice} initialError={initialError} onUnlock={next => {
    setInitialError('');
    setNotice('');
    setSession(next);
  }}/>;
  return renderJournal(async () => {
    await lockApp();
    setNotice('已锁定应用，当前会话已退出。');
    setSession(null);
  });
}
