import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, BookOpen, Camera, ChevronDown, Coffee, Feather, Heart, ImagePlus, Images, MoonStar, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { newId, sectionFor } from './model.js';
import { readPhoto } from './persistence.js';
import { useDisplayDate, usePreferences } from './preferences.jsx';

export const sectionIcons = {
  sleep: MoonStar, food: Coffee, reading: BookOpen, gratitude: Heart, life: Feather,
  reflection: Sparkles, quick_note: Pencil, body: Heart,
};

export function SectionIcon({ id, size = 21 }) {
  const section = sectionFor(id);
  const Icon = sectionIcons[section.id];
  return <span className={`section-icon ${section.color}`}><Icon size={size} strokeWidth={1.75} /></span>;
}

export function Modal({ title, children, onClose, className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={`modal ${className}`} aria-label={title} onCancel={event => {
    event.preventDefault();
    onClose();
  }} onClick={event => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <div className="modal-inner">
      <div className="modal-heading"><h2>{title}</h2><button className="icon-btn" aria-label="关闭" onClick={onClose}><X size={21} /></button></div>
      {children}
    </div>
  </dialog>;
}

function JournalCard({ title, icon, count, compact, className = '', children }) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const label = <>{icon}<span>{title}</span>{count && <span className="small-label">{count}</span>}</>;
  return <section className={`section-card inline-section ${className}`} aria-label={title}>
    <h3 className="inline-section-header">
      {compact ? <button type="button" className="inline-section-toggle" aria-expanded={expanded} aria-controls={contentId}
        onClick={() => setExpanded(open => !open)}>
        {label}<ChevronDown size={17} className="inline-section-chevron" aria-hidden="true"/>
      </button> : label}
    </h3>
    <div id={contentId} className="journal-card-content" hidden={compact && !expanded}>{children}</div>
  </section>;
}

export function JournalPhotos({ entries, onAdd, onChange, onPhoto, busy, compact }) {
  const { thumbnails } = usePreferences();
  const [reading, setReading] = useState(false);
  const [status, setStatus] = useState(null);
  const fileInput = useRef(null);
  const cameraInput = useRef(null);
  const replaceInput = useRef(null);
  const replacing = useRef(null);
  const images = entries.flatMap(entry => entry.images.map(photo => ({ entryId: entry.id, photo })));
  const disabled = busy || reading || status?.kind === 'busy';

  async function save(change) {
    setStatus({ kind: 'busy', label: '正在保存图片' });
    try {
      await change();
      setStatus({ kind: 'ok', label: '已保存' });
    } catch (issue) {
      setStatus({ kind: 'error', label: `保存失败 · ${issue.message}`, retry: () => save(change) });
    }
  }

  async function pick(event, target = null) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    if (files.length > 6) {
      setStatus({ kind: 'error', label: '一次最多上传 6 张图片' });
      return;
    }
    setReading(true);
    setStatus(null);
    try {
      const photos = await Promise.all(files.map(async file => ({
        id: newId(), name: file.name, src: await readPhoto(file),
      })));
      const entryId = target?.entryId ?? newId();
      await save(target ? () => onChange(entryId, target.photo.id, photos[0]) : () => onAdd(entryId, photos));
    } catch (issue) { setStatus({ kind: 'error', label: issue.message }); }
    finally { setReading(false); }
  }

  return <JournalCard title="图片" compact={compact} className="journal-photos"
    icon={<span className="section-icon blue"><Images size={21} strokeWidth={1.75}/></span>}
    count={images.length > 0 ? `${images.length} 张` : undefined}>
    {images.length > 0 && <div className={thumbnails ? 'editor-photos' : 'editor-photos photo-list'}>
      {images.map(item => <div key={item.photo.id}>
        <button type="button" className="editor-photo-preview" aria-label={`预览 ${item.photo.name}`}
          onClick={() => onPhoto(item.photo)}>{thumbnails ? <img src={item.photo.src} alt={item.photo.name} loading="lazy"/>
          : <span>{item.photo.name}</span>}</button>
        <div className="photo-actions">
          <button type="button" className="icon-btn" aria-label={`替换图片 ${item.photo.name}`} disabled={disabled} onClick={() => {
            replacing.current = item;
            replaceInput.current.click();
          }}><ImagePlus size={16}/></button>
          <button type="button" className="icon-btn" aria-label={`删除图片 ${item.photo.name}`} disabled={disabled} onClick={() => {
            if (window.confirm('确定删除这张图片吗？')) void save(() => onChange(item.entryId, item.photo.id, null));
          }}><X size={16}/></button>
        </div>
      </div>)}
    </div>}
    <input hidden ref={fileInput} type="file" accept="image/*" multiple onChange={event => pick(event)} />
    <input hidden ref={cameraInput} type="file" accept="image/*" capture="environment" onChange={event => pick(event)} />
    <input hidden ref={replaceInput} type="file" accept="image/*" onChange={event => pick(event, replacing.current)} />
    <div className="journal-photo-actions">
      <button type="button" className="soft-btn" onClick={() => fileInput.current.click()} disabled={disabled}><ImagePlus size={17}/> 添加图片</button>
      <button type="button" className="icon-btn bordered" aria-label="拍照" onClick={() => cameraInput.current.click()} disabled={disabled}><Camera size={19}/></button>
      {status && <span className={status.kind === 'error' ? 'error-text' : 'small-label'} role="status">{status.label}</span>}
      {status?.retry && <button type="button" className="text-btn" onClick={status.retry} disabled={disabled}>重试</button>}
    </div>
  </JournalCard>;
}

function InlineEntry({ entry, section, busy, onSave, onDelete, focus }) {
  const [text, setText] = useState(null);
  const input = useRef(null);
  const draftId = useRef(null);
  const content = text ?? entry?.content ?? '';
  const canSave = text !== null && content.trim() !== (entry?.content ?? '');

  useLayoutEffect(() => { if (focus) input.current?.focus(); }, [focus]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !canSave) return;
    draftId.current ??= entry?.id ?? newId();
    if (await onSave(draftId.current, content.trim(), Boolean(entry))) {
      setText(null);
      draftId.current = null;
    }
  }

  return <form className="editor inline-entry" onSubmit={submit}>
    {entry && <time dateTime={entry.updatedAt} title={new Date(entry.updatedAt).toLocaleString('zh-CN')}>
      最后修改 {new Date(entry.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
    </time>}
    <textarea ref={input} aria-label={`${section.label} · ${entry ? '内容' : '新记录'}`} placeholder={section.hint}
      rows={3} maxLength={20000} value={content} disabled={busy} onChange={event => setText(event.target.value)}/>
    <div className="inline-entry-actions">
      {entry && <button type="button" className="text-btn danger" disabled={busy} onClick={() => {
        if (window.confirm('确定删除这条文字记录吗？')) void onDelete([entry.id]);
      }}><Trash2 size={16}/> 删除记录</button>}
      <button className="primary-btn" disabled={busy || !canSave}>保存</button>
    </div>
  </form>;
}

function JournalSection({ section, entries, busy, onSave, onRemove, compact, quickRequest = 0 }) {
  const [added, setAdded] = useState(0);
  const [handledRequest, setHandledRequest] = useState(quickRequest);
  const adding = added + quickRequest - handledRequest;
  const addOne = () => setAdded(current => current + 1);
  const [status, setStatus] = useState(null);
  async function run(action) {
    setStatus({ kind: 'busy', label: '正在保存' });
    try {
      await action();
      setStatus({ kind: 'ok', label: '已保存' });
      return true;
    } catch (issue) {
      setStatus({ kind: 'error', label: `保存失败 · ${issue.message}` });
      return false;
    }
  }
  const disabled = busy || status?.kind === 'busy';
  const save = (id, content, editing) => run(() => onSave(section.id, id, content, editing));
  const remove = ids => run(() => onRemove(section.id, ids));

  return <JournalCard title={section.label} compact={compact} icon={<SectionIcon id={section.id}/>}
    count={entries.length > 0 ? `${entries.length} 条记录` : undefined}>
    {entries.map(entry => <InlineEntry key={entry.id} entry={entry} section={section} busy={disabled}
      onSave={save} onDelete={remove}/>)}
    {(!entries.length || adding > 0) && <InlineEntry section={section} focus={adding} busy={disabled}
      onSave={async (id, content) => {
        const saved = await save(id, content, false);
        if (saved) {
          setAdded(0);
          setHandledRequest(quickRequest);
        }
        return saved;
      }}/>}
    {(entries.length > 0 || status) && <footer className="inline-section-footer">
      {entries.length > 0 && <div className="action-group wrap">
        {!adding && <button className="text-btn" disabled={disabled} onClick={addOne}><Plus size={16}/> 新增一条</button>}
        <button className="text-btn danger" disabled={disabled} onClick={() => {
          if (window.confirm(`确定清空「${section.label}」中的文字记录吗？`)) void remove(entries.map(entry => entry.id));
        }}>清空模块</button>
      </div>}
      {status && <span className={status.kind === 'error' ? 'error-text' : 'small-label'} role="status">{status.label}</span>}
    </footer>}
  </JournalCard>;
}

export function JournalSections({ entries, onSave, onRemove, busy, compact, quickRequest, children, bodyOnly = false }) {
  const { moduleOrder, hiddenModules, quickNote } = usePreferences();
  const modules = bodyOnly ? [sectionFor('body')] : [
    ...moduleOrder.filter(id => !hiddenModules.includes(id)).map(sectionFor),
    ...(quickNote ? [sectionFor('quick_note')] : []),
  ];
  return <div className={bodyOnly ? 'body-journal' : 'sections-grid'}>
    {modules.map(section =>
      <JournalSection key={section.id} section={section} entries={entries.filter(entry => entry.section === section.id)}
        onSave={onSave} onRemove={onRemove} busy={busy} compact={compact}
        quickRequest={section.id === 'quick_note' ? quickRequest : undefined}/>)}
    {children}
  </div>;
}

export function Today({ today, entries, onAdd, compact, children }) {
  const formatDay = useDisplayDate();
  return <>
    <header className="page-heading today-heading">
      <div><div className="date-line">{formatDay(today, { year: 'numeric', month: 'long', day: 'numeric' })}<span></span>{formatDay(today, { weekday: 'long' })}</div>
        <h1>今天</h1></div>
      <div className="daily-count"><span></span>今日 {entries.length} 条记录</div>
    </header>
    {!compact && <section className="hero">
      <div className="hero-art" aria-hidden="true"></div>
      <div className="hero-copy"><h2>给今天留一笔</h2><p>想到什么，就记下什么。</p>
        {onAdd && <button className="primary-btn hero-btn" onClick={onAdd}><Plus size={20}/> 随手记录</button>}
      </div>
    </section>}
    {children}
  </>;
}

export function Detail({ day, onAdd, compact, empty, children }) {
  const formatDay = useDisplayDate();
  return <>
    <a className="text-btn back-link" href={`#/calendar/${day.slice(0, 7)}`}><ArrowLeft size={17}/> 返回日历</a>
    <header className="page-heading">
      <div><div className="date-line">{formatDay(day, { weekday: 'long' })}</div><h1>{formatDay(day, { year: 'numeric', month: 'long', day: 'numeric' })}</h1></div>
      {!compact && onAdd && <button className="primary-btn" onClick={onAdd}><Plus size={19}/> 随手记录</button>}
    </header>
    {empty && <p className="empty-panel day-empty">这一天还没有记录，开始写下第一条内容吧。</p>}
    {children}
  </>;
}

export function PhotoPreview({ photo, onClose }) {
  return <Modal title={photo.name} onClose={onClose} className="photo-modal">
    <img className="large-photo" src={photo.src} alt={photo.name}/>
    {photo.caption && <p className="panel-description cycle-note">{photo.caption}</p>}
    <a className="text-btn" href={photo.src} download={photo.name}><ArrowDown size={16}/> 保存原图</a>
  </Modal>;
}
