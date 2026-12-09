import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { CalendarDays, CalendarHeart, Check, ChevronRight, CircleAlert, Settings as SettingsIcon, Sun } from 'lucide-react';
import { UnlockGate } from './unlock.jsx';
import { BodyPanel, CycleEditor, CyclePage, ObservationEditor } from './body.jsx';
import { JournalCalendar } from './calendar.jsx';
import { Detail, JournalPhotos, JournalSections, PhotoPreview, Today } from './journal.jsx';
import { dateKey, initialData } from './model.js';
import { connect } from './persistence.js';
import { brandIcon, PreferencesProvider, usePreferences } from './preferences.jsx';
import { ReminderCards, useReminders } from './reminders.jsx';
import { Settings } from './settings.jsx';
import { validDay, validateData } from './validate.js';
import './style.css';

const nav = [
  { path: '/today', label: '今日', icon: Sun },
  { path: '/calendar', label: '日历', icon: CalendarDays },
  { path: '/cycle', label: '周期', icon: CalendarHeart },
  { path: '/settings', label: '设置', icon: SettingsIcon },
];
const route = startPage => window.location.hash.slice(1) || '/' + startPage;
const insert = (items, newItem) => [newItem, ...items.filter(item => item.id !== newItem.id)];
const isCalendar = path => path === '/timeline' || path === '/calendar' || path.startsWith('/calendar/');
const compactViewport = window.matchMedia('(max-width: 700px)');
const isCompact = () => compactViewport.matches;
function watchCompactViewport(listener) {
  compactViewport.addEventListener('change', listener);
  return () => compactViewport.removeEventListener('change', listener);
}

function Navigation({ path }) {
  const active = isCalendar(path) || path.startsWith('/day/') ? '/calendar' : path === '/settings/data' ? '/settings' : path;
  return <aside className="sidebar">
    <a className="brand" href="#/today"><img className="brand-icon" src={brandIcon} alt=""/>
      <strong>Diarily</strong></a>
    <nav aria-label="主要导航">{nav.map(({ path, label, icon: Icon }) =>
      <a key={path} href={`#${path}`} aria-current={active === path ? 'page' : undefined}>
        <Icon size={20} strokeWidth={1.75}/><span>{label}</span><ChevronRight className="nav-indicator" size={16}/>
      </a>)}</nav>
  </aside>;
}

function App({ onLock }) {
  const compact = useSyncExternalStore(watchCompactViewport, isCompact);
  const { startPage, quickNote, lastBackup } = usePreferences();
  const [path, setPath] = useState(() => route(startPage));
  const [calendarQuery, setCalendarQuery] = useState('');
  const [today, setToday] = useState(dateKey);
  const [state, setState] = useState({ data: initialData, revision: 0 });
  const [storage, setStorage] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [modal, setModal] = useState(null);
  const [quickRequest, setQuickRequest] = useState(0);
  const [notice, setNotice] = useState(null);
  const latest = useRef(state);
  const pending = useRef(false);

  useEffect(() => {
    const listener = () => { setPath(route(startPage)); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', listener);
    const interval = setInterval(() => setToday(dateKey()), 30000);
    return () => { window.removeEventListener('hashchange', listener); clearInterval(interval); };
  }, [startPage]);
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

  async function commit(change, retryNotice = false, inline = false) {
    if (pending.current) throw new Error('正在保存另一项修改');
    pending.current = true;
    setNotice({ kind: 'busy', inline });
    try {
      const next = change(latest.current.data);
      if (!validateData(next, { cloudImages: storage.mode === 'cloud' })) throw new Error('请检查输入的记录');
      latest.current = await storage.save(next, latest.current.revision);
      setState(latest.current);
      setNotice(inline ? null : { kind: 'ok' });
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
  const reminders = useReminders(storage, data, today, lastBackup);
  const day = path.startsWith('/day/') ? path.split('/')[2] : today;
  const detail = path === `/day/${day}` && validDay(day);
  const requestedMonth = path.match(/^\/calendar\/(\d{4}-\d{2})$/)?.[1];
  const firstOfMonth = requestedMonth ? `${requestedMonth}-01` : '';
  const month = validDay(firstOfMonth) ? firstOfMonth : `${today.slice(0, 7)}-01`;
  const entries = data.entries.filter(entry => entry.date === day).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const textEntries = entries.filter(entry => entry.content.trim());
  const observations = data.observations.filter(item => item.date === day);
  const cycleForDay = data.cycles.find(item => item.start <= day && day <= (item.end || item.start));
  const add = () => setQuickRequest(request => request + 1);
  const remove = (collection, item, label) => {
    if (window.confirm(`确定删除这条${label}吗？`)) {
      commit(old => ({ ...old, [collection]: old[collection].filter(value => value.id !== item.id) }), true).catch(() => {});
    }
  };
  const viewPhoto = photo => setModal({ kind: 'photo', photo });
  const observation = target => setModal({ kind: 'observation', ...target });
  const removeObservation = item => remove('observations', item, '身体记录');
  const close = () => setModal(null);
  const saveInline = (section, id, content, editing) => commit(old => {
    const previous = old.entries.find(entry => entry.id === id);
    if (previous && (previous.date !== day || previous.section !== section) || editing && !previous) {
      throw new Error('这条记录已移动或删除，请重新查看当天日记');
    }
    const updatedAt = new Date().toISOString();
    const entry = {
      id, date: day, section, images: [], createdAt: updatedAt,
      ...previous, content, updatedAt,
    };
    const entries = entry.content || entry.images.length
      ? insert(old.entries, entry) : old.entries.filter(item => item.id !== id);
    return { ...old, entries };
  }, false, true);
  const removeInline = (section, ids) => {
    const selected = new Set(ids);
    return commit(old => {
      const updatedAt = new Date().toISOString();
      const entries = old.entries.flatMap(entry => {
        if (entry.date !== day || entry.section !== section || !selected.has(entry.id)) return [entry];
        return entry.images.length ? [{ ...entry, content: '', updatedAt }] : [];
      });
      return { ...old, entries };
    }, false, true);
  };
  const addPhotos = (id, images) => commit(old => {
    if (old.entries.some(entry => entry.id === id)) return old;
    const now = new Date().toISOString();
    return { ...old, entries: insert(old.entries, {
      id, date: day, section: 'quick_note', content: '', images, createdAt: now, updatedAt: now,
    }) };
  }, false, true);
  const changePhoto = (entryId, photoId, replacement) => commit(old => {
    const entry = old.entries.find(item => item.id === entryId && item.date === day);
    if (!entry?.images.some(photo => photo.id === photoId)) {
      if (!replacement || entry?.images.some(photo => photo.id === replacement.id)) return old;
      throw new Error('这张图片已被替换或删除，请重新查看当天日记');
    }
    const images = entry.images.flatMap(photo => photo.id !== photoId ? [photo] : replacement ? [replacement] : []);
    const entries = images.length || entry.content.trim()
      ? old.entries.map(item => item.id === entryId ? { ...entry, images, updatedAt: new Date().toISOString() } : item)
      : old.entries.filter(item => item.id !== entryId);
    return { ...old, entries };
  }, false, true);
  const busy = notice?.kind === 'busy';
  const journalProps = { entries: textEntries, onSave: saveInline, onRemove: removeInline, busy };
  const todayContent = <>
    <div className="section-heading"><h2>{detail ? '日记' : '今日日记'}</h2>{detail && <span>{textEntries.length} 条文字记录</span>}</div>
    <JournalSections key={day} {...journalProps} compact={compact} quickRequest={quickRequest}>
      <JournalPhotos entries={entries} onAdd={addPhotos} onChange={changePhoto} onPhoto={viewPhoto} busy={busy} compact={compact}/>
    </JournalSections>
    <BodyPanel key={day + '-body'} detail={detail} items={observations} cycle={cycleForDay}
      onCycle={day <= today ? () => setModal({ kind: 'cycle', date: day, item: cycleForDay }) : undefined}
      onAdd={() => observation({ date: day, item: observations[0] })} onEdit={item => observation({ date: item.date, item })}
      onDelete={removeObservation}>
      {textEntries.some(entry => entry.section === 'body') && <JournalSections {...journalProps} bodyOnly/>}
    </BodyPanel>
  </>;

  return <div className="shell">
    <Navigation path={path}/>
    <main>
      {storage && <ReminderCards reminders={reminders}/>}
      {!storage ? <div className="empty-panel" role="status">
        <h1>{loadError ? '无法读取日记' : '正在读取日记…'}</h1>
        {loadError && <><p>{loadError}</p><button className="primary-btn" onClick={() => { setLoadError(''); setLoadAttempt(n => n + 1); }}>重试</button></>}
      </div> : isCalendar(path) ? <JournalCalendar month={month} data={data} today={today} query={calendarQuery} onQuery={setCalendarQuery}/>
        : path === '/cycle' ? <CyclePage today={today} data={data} onCycle={target => setModal({ kind: 'cycle', ...target })}
          onObservation={observation} deleteCycle={item => remove('cycles', item, '经期记录')} deleteObservation={removeObservation}/>
        : (path === '/settings' || path === '/settings/data') ? <Settings data={data} today={today} mode={storage.mode}
          reminders={reminders} openData={path === '/settings/data'} onChange={commit} onPhoto={viewPhoto} onLock={onLock} busy={notice?.kind === 'busy'}/>
        : detail ? <Detail day={day} onAdd={quickNote ? add : undefined} compact={compact}
          empty={!entries.length && !observations.length && !cycleForDay}>{todayContent}</Detail>
        : path.startsWith('/day/') ? <div className="empty-panel"><h1>日期无效</h1><a className="text-btn" href="#/calendar">返回日历</a></div>
        : <Today today={today} entries={textEntries} onAdd={quickNote ? add : undefined} compact={compact}>{todayContent}</Today>}
    </main>
    {notice && !notice.inline && <div className={`toast ${notice.kind}`} role="status">{notice.kind === 'ok' ? <><Check size={17}/> 已保存</> :
      notice.kind === 'busy' ? '正在保存…' : <button onClick={notice.retry}><CircleAlert size={17}/> 保存失败，点击重试</button>}</div>}
    {modal?.kind === 'observation' && <ObservationEditor target={modal} onClose={close}
      onSave={item => commit(old => ({ ...old, observations: [item, ...old.observations.filter(previous => previous.date !== item.date)] }))}/>}
    {modal?.kind === 'cycle' && <CycleEditor target={modal} today={today} cycles={data.cycles} onClose={close}
      onSave={item => commit(old => ({ ...old, cycles: insert(old.cycles, item) }))}/>}
    {modal?.kind === 'photo' && <PhotoPreview photo={modal.photo} onClose={close}/>}
  </div>;
}

createRoot(document.getElementById('root')).render(
  <PreferencesProvider><UnlockGate renderJournal={onLock => <App onLock={onLock}/>}/></PreferencesProvider>,
);
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
