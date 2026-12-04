import React, { useRef, useState } from 'react';
import { Download, HardDrive, LogOut, Trash2, Upload } from 'lucide-react';
import { formatDay, initialData, sides } from './model.js';
import { fetchWithSession } from './session.js';
import { validateData } from './validate.js';

function imageData(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function Settings({ data, mode, onChange, onPhoto, onLock, busy }) {
  const [values, setValues] = useState(data.settings);
  const [activity, setActivity] = useState('');
  const [error, setError] = useState('');
  const file = useRef(null);
  const photos = data.entries.flatMap(entry => entry.images.map(photo => ({ entry, photo })));
  async function run(label, action) {
    if (activity || busy) return;
    setActivity(label);
    setError('');
    try { await action(); }
    catch (issue) { setError(issue.message); }
    finally { setActivity(''); }
  }
  async function exportData() {
    await run('正在导出…', async () => {
      const entries = await Promise.all(data.entries.map(async entry => ({
        ...entry,
        images: await Promise.all(entry.images.map(async photo => {
          if (photo.src.startsWith('data:')) return photo;
          const response = await fetchWithSession(photo.src);
          if (!response.ok) throw new Error('导出失败，无法读取原图。');
          return { ...photo, src: await imageData(await response.blob()) };
        })),
      })));
      const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, data: { ...data, entries } })],
        { type: 'application/json' }));
      const anchor = Object.assign(document.createElement('a'), { href: url, download: 'lifecycle-journal.json' });
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  async function importData(event) {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;
    await run('正在导入…', async () => {
      let backup;
      try { backup = JSON.parse(await selected.text()); } catch { throw new Error('无法读取这个备份文件。'); }
      if (backup?.version !== 1 || !validateData(backup.data)) throw new Error('备份格式无效或版本不受支持。');
      if (!window.confirm('导入将替换当前日记、图片、周期记录和设置。确定导入吗？')) return;
      await onChange(() => backup.data);
      setValues(backup.data.settings);
    });
  }
  const disabled = busy || !!activity;
  return <>
    <header className="page-heading"><div><h1>设置</h1><p>管理周期偏好与个人数据。</p></div>
      {onLock && <button className="soft-btn" disabled={disabled} onClick={() => run('正在锁定…', onLock)}><LogOut size={17}/> 锁定应用</button>}
    </header>
    <section className="panel">
      <div className="panel-heading"><h2>周期偏好</h2></div>
      <form className="editor" onSubmit={event => {
        event.preventDefault();
        run('正在保存…', () => onChange(old => ({ ...old, settings: {
          cycleLength: Number(values.cycleLength), periodLength: Number(values.periodLength), side: values.side,
        } })));
      }}>
        <div className="field-grid">
          <label className="form-field">平均周期长度（天）<input type="number" min="15" max="365" required value={values.cycleLength} onChange={event => setValues({ ...values, cycleLength: event.target.value })}/></label>
          <label className="form-field">平均经期长度（天）<input type="number" min="1" max="30" required value={values.periodLength} onChange={event => setValues({ ...values, periodLength: event.target.value })}/></label>
          <label className="form-field">常见排卵痛侧别<select value={values.side} onChange={event => setValues({ ...values, side: event.target.value })}>
            {Object.entries(sides).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
          </select></label>
        </div>
        <div><button className="primary-btn" disabled={disabled}>保存设置</button></div>
      </form>
    </section>
    <section className="panel padded-top">
      <div className="panel-heading"><h2><HardDrive size={20}/> 数据管理</h2></div>
      <p className="panel-description">{mode === 'cloud' ? '数据保存到 Supabase。' : '数据保存在此浏览器。更换设备前可以导出备份。'}</p>
      <div className="action-group wrap">
        <button className="soft-btn" onClick={exportData} disabled={disabled}><Download size={17}/> 导出数据</button>
        <button className="soft-btn" onClick={() => file.current.click()} disabled={disabled}><Upload size={17}/> 导入数据</button>
        <button className="soft-btn danger" disabled={disabled} onClick={() => {
          if (window.confirm('确定删除全部日记、图片、周期与身体记录，并重置设置吗？此操作无法撤销。')) {
            run('正在删除…', async () => { await onChange(() => initialData); setValues(initialData.settings); });
          }
        }}><Trash2 size={17}/> 删除全部数据</button>
      </div>
      <input hidden ref={file} type="file" accept=".json,application/json" onChange={importData}/>
      {activity && <p className="panel-description" role="status">{activity}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </section>
    <section className="panel padded-top">
      <div className="panel-heading"><h2>图片管理</h2><span className="small-label">{photos.length} 张</span></div>
      {!photos.length && <p className="panel-description">上传到日记的图片会显示在这里。</p>}
      <div className="media-grid">{photos.map(({ entry, photo }) => <article key={photo.id}>
        <button className="photo-thumb" onClick={() => onPhoto(photo)}><img src={photo.src} alt={photo.name} loading="lazy"/></button>
        <a className="text-btn" href={`#/day/${entry.date}`}>{formatDay(entry.date)}</a>
      </article>)}</div>
    </section>
  </>;
}
