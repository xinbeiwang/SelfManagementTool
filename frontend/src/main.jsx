import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BookOpen, CalendarHeart, Check, ChevronRight, CircleAlert, Flower2, Settings as SettingsIcon, Sun } from 'lucide-react';
import { UnlockGate } from './unlock.jsx';
import { BodyPanel, CycleEditor, CyclePage, ObservationEditor } from './body.jsx';
import { Detail, EntryEditor, JournalSections, PhotoPreview, Timeline, Today } from './journal.jsx';
import { dateKey, initialData } from './model.js';
import { connect } from './persistence.js';
import { Settings } from './settings.jsx';
import { validDay, validateData } from './validate.js';
import './style.css';

const nav = [
  { path: '/today', label: '今日', icon: Sun },
  { path: '/timeline', label: '时间线', icon: BookOpen },
  { path: '/cycle', label: '周期', icon: CalendarHeart },
  { path: '/settings', label: '设置', icon: SettingsIcon },
];
const route = () => window.location.hash.slice(1) || '/today';
const insert = (items, newItem) => [newItem, ...items.filter(item => item.id !== newItem.id)];

function Navigation({ path }) {
  const active = path.startsWith('/day/') ? '/timeline' : path;
  return <aside className="sidebar">
    <a className="brand" href="#/today"><span className="brand-icon"><Flower2 size={24} strokeWidth={1.7}/></span>
      <span><strong>日常与周期</strong><small>LifeCycle Journal</small></span></a>
    <nav aria-label="主要导航">{nav.map(({ path, label, icon: Icon }) =>
      <a key={path} href={`#${path}`} aria-current={active === path ? 'page' : undefined}>
        <Icon size={20} strokeWidth={1.75}/><span>{label}</span><ChevronRight className="nav-indicator" size={16}/>
      </a>)}</nav>
  </aside>;
}

function App({ onLock }) {
  const [path, setPath] = useState(route);
  const [today, setToday] = useState(dateKey);
  const [state, setState] = useState({ data: initialData, revision: 0 });
  const [storage, setStorage] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState(null);
  const latest = useRef(state);
  const pending = useRef(false);

  useEffect(() => {
    const listener = () => { setPath(route()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', listener);
    const interval = setInterval(() => setToday(dateKey()), 30000);
    return () => { window.removeEventListener('hashchange', listener); clearInterval(interval); };
  }, []);
  useEffect(() => {
    let current = true;
    connect().then(async driver => {
      const next = await driver.load();
      if (!current) return;
      latest.current = next;
      setState(next);
      setStorage(driver);
      setLoadError('');
    }).catch(issue => { if (current) setLoadError(issue.message); });
    return () => { current = false; };
  }, [loadAttempt]);
  useEffect(() => {
    if (notice?.kind !== 'ok') return;
    const timeout = setTimeout(() => setNotice(null), 2600);
    return () => clearTimeout(timeout);
  }, [notice]);

  async function commit(change, retryNotice = false) {
    if (pending.current) throw new Error('正在保存另一项修改');
    pending.current = true;
    setNotice({ kind: 'busy' });
    try {
      const next = change(latest.current.data);
      if (!validateData(next, { cloudImages: storage.mode === 'cloud' })) throw new Error('请检查输入的记录');
      latest.current = await storage.save(next, latest.current.revision);
      setState(latest.current);
      setNotice({ kind: 'ok' });
    } catch (issue) {
      if (issue.conflict) {
        try {
          latest.current = await storage.load();
          setState(latest.current);
        } catch { /* The next retry can refresh the revision again. */ }
      }
      setNotice(retryNotice ? { kind: 'error', retry: () => commit(change, true).catch(() => {}) } : null);
      throw issue;
    } finally { pending.current = false; }
  }

  const { data } = state;
  const day = path.startsWith('/day/') ? path.split('/')[2] : today;
  const detail = path === `/day/${day}` && validDay(day);
  const entries = data.entries.filter(entry => entry.date === day).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const observations = data.observations.filter(item => item.date === day);
  const cycleForDay = data.cycles.find(item => item.start <= day && day <= (item.end || item.start));
  const add = section => setModal({ kind: 'entry', date: day, section });
  const remove = (collection, item, label) => {
    if (window.confirm(`确定删除这条${label}吗？`)) {
      commit(old => ({ ...old, [collection]: old[collection].filter(value => value.id !== item.id) }), true).catch(() => {});
    }
  };
  const viewPhoto = photo => setModal({ kind: 'photo', photo });
  const observation = target => setModal({ kind: 'observation', ...target });
  const removeObservation = item => remove('observations', item, '身体记录');
  const close = () => setModal(null);
  const todayContent = <>
    <div className="section-heading"><h2>{detail ? '日记' : '今日日记'}</h2>{detail && <span>{entries.length} 条记录</span>}</div>
    <JournalSections key={day} entries={entries} onAdd={add} onEdit={entry => setModal({ kind: 'entry', date: day, entry })}
      onDelete={entry => remove('entries', entry, '记录')} onPhoto={viewPhoto}/>
    <BodyPanel key={day + '-body'} detail={detail} items={observations} cycle={cycleForDay}
      onCycle={day <= today ? () => setModal({ kind: 'cycle', date: day, item: cycleForDay }) : undefined}
      onAdd={() => observation({ date: day, item: observations[0] })} onEdit={item => observation({ date: item.date, item })}
      onDelete={removeObservation}/>
  </>;

  return <div className="shell">
    <Navigation path={path}/>
    <main>
      {!storage ? <div className="empty-panel" role="status">
        <h1>{loadError ? '无法读取日记' : '正在读取日记…'}</h1>
        {loadError && <><p>{loadError}</p><button className="primary-btn" onClick={() => { setLoadError(''); setLoadAttempt(n => n + 1); }}>重试</button></>}
      </div> : path === '/timeline' ? <Timeline entries={data.entries} observations={data.observations} today={today}/>
        : path === '/cycle' ? <CyclePage today={today} data={data} onCycle={target => setModal({ kind: 'cycle', ...target })}
          onObservation={observation} deleteCycle={item => remove('cycles', item, '经期记录')} deleteObservation={removeObservation}/>
        : path === '/settings' ? <Settings data={data} mode={storage.mode} onChange={commit} onPhoto={viewPhoto} onLock={onLock} busy={notice?.kind === 'busy'}/>
        : detail ? <Detail day={day} onAdd={add} photos={entries.flatMap(entry => entry.images)} onPhoto={viewPhoto}>{todayContent}</Detail>
        : path.startsWith('/day/') ? <div className="empty-panel"><h1>日期无效</h1><a className="text-btn" href="#/timeline">返回时间线</a></div>
        : <Today today={today} entries={entries} onAdd={add}>{todayContent}</Today>}
    </main>
    {notice && <div className={`toast ${notice.kind}`} role="status">{notice.kind === 'ok' ? <><Check size={17}/> 已保存</> :
      notice.kind === 'busy' ? '正在保存…' : <button onClick={notice.retry}><CircleAlert size={17}/> 保存失败，点击重试</button>}</div>}
    {modal?.kind === 'entry' && <EntryEditor target={modal} onClose={close}
      onSave={item => commit(old => ({ ...old, entries: insert(old.entries, item) }))}/>}
    {modal?.kind === 'observation' && <ObservationEditor target={modal} onClose={close}
      onSave={item => commit(old => ({ ...old, observations: [item, ...old.observations.filter(previous => previous.date !== item.date)] }))}/>}
    {modal?.kind === 'cycle' && <CycleEditor target={modal} today={today} cycles={data.cycles} onClose={close}
      onSave={item => commit(old => ({ ...old, cycles: insert(old.cycles, item) }))}/>}
    {modal?.kind === 'photo' && <PhotoPreview photo={modal.photo} onClose={close}/>}
  </div>;
}

createRoot(document.getElementById('root')).render(
  <UnlockGate renderJournal={onLock => <App onLock={onLock}/>}/>,
);
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
