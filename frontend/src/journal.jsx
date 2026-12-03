import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, BookOpen, Camera, ChevronDown, Coffee, Feather, Heart, ImagePlus, Images, MoonStar, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { formatDay, newId, sectionFor, sections, symptoms } from './model.js';
import { readPhoto } from './persistence.js';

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

export function EntryEditor({ target, onClose, onSave }) {
  const starting = target.entry;
  const [content, setContent] = useState(starting?.content ?? '');
  const [section, setSection] = useState(starting?.section ?? target.section ?? 'quick_note');
  const [images, setImages] = useState(starting?.images ?? []);
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const chosenId = useRef(starting?.id ?? newId());
  const fileInput = useRef(null);
  const cameraInput = useRef(null);
  const replaceInput = useRef(null);
  const replacing = useRef(null);
  const dirty = content !== (starting?.content ?? '') || section !== (starting?.section ?? target.section ?? 'quick_note') ||
    images !== starting?.images && (images.length > 0 || (starting?.images?.length ?? 0) > 0);
  function close() {
    if (!saving && (!dirty || window.confirm('有内容尚未保存。确定关闭吗？'))) onClose();
  }
  async function pick(event, replacingId = null) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    if (!replacingId && images.length + files.length > 6) {
      setError('每条记录最多上传 6 张图片');
      return;
    }
    setError('');
    setReading(true);
    try {
      const photos = await Promise.all(files.map(async file => ({
        id: newId(), name: file.name, src: await readPhoto(file),
      })));
      setImages(previous => replacingId
        ? previous.map(photo => photo.id === replacingId ? photos[0] : photo)
        : [...previous, ...photos]);
    } catch (issue) { setError(issue.message); }
    finally { setReading(false); }
  }
  async function submit(event) {
    event.preventDefault();
    if (saving || reading || !content.trim() && !images.length) return;
    setSaving(true);
    setError('');
    try {
      const updatedAt = new Date().toISOString();
      await onSave({ id: chosenId.current, date: target.date, section, content: content.trim(), images,
        createdAt: starting?.createdAt ?? updatedAt, updatedAt });
      onClose();
    } catch (issue) {
      setError(`保存失败，点击保存重试。 ${issue.message}`);
    } finally { setSaving(false); }
  }
  return <Modal title={starting ? '编辑记录' : '随手记录'} onClose={close}>
    <form onSubmit={submit} className="editor">
      <textarea autoFocus aria-label="记录内容" placeholder="今天想记下什么？" value={content}
        onChange={event => setContent(event.target.value)} rows={6} maxLength={20000} />
      <label className="form-field">分类 <span>可选</span>
        <select value={section} onChange={event => setSection(event.target.value)}>
          <option value="quick_note">随手文字</option>
          {sections.filter(item => item.id !== 'quick_note').map(item =>
            <option value={item.id} key={item.id}>{item.label}</option>)}
        </select>
      </label>
      {!!images.length && <div className="editor-photos">
        {images.map(photo => <div key={photo.id}>
          <img src={photo.src} alt={photo.name} />
          <div className="photo-actions">
            <button type="button" className="icon-btn" aria-label="替换图片" disabled={reading || saving} onClick={() => {
              replacing.current = photo.id;
              replaceInput.current.click();
            }}><ImagePlus size={16}/></button>
            <button type="button" className="icon-btn" aria-label="删除图片" disabled={reading || saving}
              onClick={() => setImages(previous => previous.filter(item => item.id !== photo.id))}><X size={16}/></button>
          </div>
        </div>)}
      </div>}
      <input hidden ref={fileInput} type="file" accept="image/*" multiple onChange={event => pick(event)} />
      <input hidden ref={cameraInput} type="file" accept="image/*" capture="environment" onChange={event => pick(event)} />
      <input hidden ref={replaceInput} type="file" accept="image/*" onChange={event => pick(event, replacing.current)} />
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="editor-footer">
        <div className="action-group">
          <button type="button" className="soft-btn" onClick={() => fileInput.current.click()} disabled={reading || saving}><ImagePlus size={17}/> 添加图片</button>
          <button type="button" className="icon-btn bordered" aria-label="拍照" onClick={() => cameraInput.current.click()} disabled={reading || saving}><Camera size={19}/></button>
        </div>
        <button className="primary-btn" disabled={saving || reading || !content.trim() && !images.length}>{saving ? '正在保存…' : reading ? '正在读取…' : '保存记录'}</button>
      </div>
    </form>
  </Modal>;
}

function Entry({ entry, onEdit, onDelete, onPhoto }) {
  return <article className="entry">
    <div className="entry-meta">
      <time dateTime={entry.updatedAt} title={new Date(entry.updatedAt).toLocaleString('zh-CN')}>最后修改 {new Date(entry.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time>
      <div className="action-group">
        <button className="icon-btn" aria-label="编辑记录" onClick={() => onEdit(entry)}><Pencil size={15}/></button>
        <button className="icon-btn danger" aria-label="删除记录" onClick={() => onDelete(entry)}><Trash2 size={15}/></button>
      </div>
    </div>
    {entry.content && <p>{entry.content}</p>}
    {!!entry.images.length && <div className="entry-photos">{entry.images.map(photo =>
      <button key={photo.id} className="photo-thumb" onClick={() => onPhoto(photo)} aria-label={`预览 ${photo.name}`}><img loading="lazy" src={photo.src} alt={photo.name}/></button>)}</div>}
  </article>;
}

export function JournalSections({ entries, onAdd, onEdit, onDelete, onPhoto }) {
  return <div className="sections-grid">
    {sections.filter((section, index) => index < 6 || entries.some(entry => entry.section === section.id)).map(section => {
      const notes = entries.filter(entry => entry.section === section.id);
      return <details className="section-card" key={section.id}>
        <summary>
          <SectionIcon id={section.id} />
          <div className="section-label"><h3>{section.label}</h3>
            <p>{notes.length ? `${notes.length} 条记录 · ${notes[0].content || '图片'}` : section.hint}</p>
          </div>
          <ChevronDown className="summary-chevron" size={17}/>
        </summary>
        <div className="section-content">
          {notes.map(entry => <Entry key={entry.id} entry={entry} onEdit={onEdit} onDelete={onDelete} onPhoto={onPhoto}/>)}
          <button className="text-btn" onClick={() => onAdd(section.id)}><Plus size={16}/> 新增{section.label === '随手文字' ? '记录' : section.label + '记录'}</button>
        </div>
      </details>;
    })}
  </div>;
}

export function Today({ today, entries, onAdd, children }) {
  return <>
    <header className="page-heading today-heading">
      <div><div className="date-line">{formatDay(today, { year: 'numeric', month: 'long', day: 'numeric' })}<span></span>{formatDay(today, { weekday: 'long' })}</div>
        <h1>今天</h1></div>
      <div className="daily-count"><span></span>今日 {entries.length} 条记录</div>
    </header>
    <section className="hero">
      <div className="hero-art" aria-hidden="true"></div>
      <div className="hero-copy"><h2>给今天留一笔</h2><p>想到什么，就记下什么。</p>
        <button className="primary-btn hero-btn" onClick={() => onAdd()}><Plus size={20}/> 随手记录</button>
      </div>
    </section>
    {children}
  </>;
}

export function Detail({ day, photos, onPhoto, onAdd, children }) {
  return <>
    <a className="text-btn back-link" href="#/timeline"><ArrowLeft size={17}/> 返回时间线</a>
    <header className="page-heading">
      <div><div className="date-line">{formatDay(day, { weekday: 'long' })}</div><h1>{formatDay(day, { year: 'numeric', month: 'long', day: 'numeric' })}</h1></div>
      <button className="primary-btn" onClick={() => onAdd()}><Plus size={19}/> 随手记录</button>
    </header>
    {!!photos.length && <section className="panel detail-photos" aria-label="当天的图片">
      <div className="panel-heading"><h2><Images size={18}/> 图片</h2><span className="small-label">{photos.length} 张</span></div>
      <div className="entry-photos">{photos.map(photo => <button key={photo.id} className="photo-thumb"
        aria-label={`打开原图 ${photo.name}`} onClick={() => onPhoto(photo)}><img src={photo.src} alt={photo.name} loading="lazy"/></button>)}</div>
    </section>}
    {children}
  </>;
}

const filters = [['all', '全部'], ['photo', '有图片'], ['body', '身体记录']];

export function Timeline({ entries, observations, today }) {
  const [filter, setFilter] = useState('all');
  const visible = entries.filter(entry => filter === 'all' || filter === 'photo' && entry.images.length || filter === 'body' && entry.section === 'body');
  const dates = [...new Set([...visible.map(entry => entry.date), ...filter !== 'photo' ? observations.map(item => item.date) : []])].sort().reverse();
  return <>
    <header className="page-heading"><div><h1>时间线</h1><p>按日期翻阅你的生活记录。</p></div></header>
    <div className="tabs" aria-label="筛选记录">{filters.map(([id, label]) =>
      <button key={id} className={id === filter ? 'active' : ''} aria-pressed={id === filter} onClick={() => setFilter(id)}>{label}</button>)}</div>
    {!dates.length && <div className="empty-panel"><span className="section-icon lilac"><BookOpen size={24}/></span>
      <h2>{filter === 'all' ? '还没有日记' : '没有符合条件的记录'}</h2>
      {filter === 'all' && <a className="text-btn" href="#/today">去写第一条记录 <ArrowRight size={16}/></a>}</div>}
    <div className="timeline-list">{dates.map(date => {
      const notes = visible.filter(entry => entry.date === date);
      const tags = filter === 'photo' ? [] : [...new Set(observations.filter(item => item.date === date).flatMap(item =>
        item.events.length ? item.events.map(event => symptoms[event.type]) : ['身体状态']))];
      return <a className="day-card" href={`#/day/${date}`} key={date}>
        <div className="day-card-heading"><div><h2>{formatDay(date, { year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric', month: 'long', day: 'numeric' })}</h2>
          <span>{formatDay(date, { weekday: 'long' })}</span></div><ArrowRight size={17}/></div>
        {notes.map(note => <div className="timeline-note" key={note.id}>
          <span className={`tag ${sectionFor(note.section).color}`}>{sectionFor(note.section).label}</span>
          {note.content && <p>{note.content}</p>}
          {!!note.images.length && <div className="timeline-photos">{note.images.slice(0, 4).map(photo =>
            <img key={photo.id} src={photo.src} alt={photo.name} loading="lazy"/>)}</div>}
        </div>)}
        {!!tags.length && <div className="tags">{tags.map(tag => <span className="tag pink" key={tag}>{tag}</span>)}</div>}
      </a>;
    })}</div>
  </>;
}

export function PhotoPreview({ photo, onClose }) {
  return <Modal title={photo.name} onClose={onClose} className="photo-modal">
    <img className="large-photo" src={photo.src} alt={photo.name}/>
    <a className="text-btn" href={photo.src} download={photo.name}><ArrowDown size={16}/> 保存原图</a>
  </Modal>;
}
