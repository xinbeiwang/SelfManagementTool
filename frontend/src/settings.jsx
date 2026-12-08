import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Bell, Download, Eye, HardDrive, LockKeyhole, NotebookPen, Shield, Trash2, Upload } from 'lucide-react';
import { cycleView, initialData, journalData, sectionFor, sides, symptoms } from './model.js';
import { useDisplayDate, usePreferences } from './preferences.jsx';
import { ReminderSettings } from './reminders.jsx';
import { fetchWithSession, updateSessionPersistence } from './session.js';
import { validateData } from './validate.js';

function imageData(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('导出失败，无法读取原图。'));
    reader.readAsDataURL(blob);
  });
}

function download(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvExport(data) {
  const rows = [['类型', '日期', '分类或症状', '内容或备注', '经期结束', '经期天数', '周期天数', '图片', '侧别', '强度', '持续小时', '睡眠质量', '情绪', '能量']];
  for (const entry of data.entries) rows.push([
    '日记', entry.date, sectionFor(entry.section).label, entry.content, '', '', '', entry.images.map(photo => photo.name).join('、'),
  ]);
  for (const cycle of cycleView(data.cycles).history) rows.push([
    '经期', cycle.start, cycle.complete ? '' : '记录不完整', cycle.notes, cycle.end, cycle.periodLength, cycle.cycleLength,
  ]);
  for (const item of data.observations) {
    rows.push(['身体记录', item.date, '', item.note, '', '', '', '', '', '', '', item.sleep, item.mood, item.energy]);
    for (const event of item.events) rows.push([
      '症状', item.date, symptoms[event.type], event.note, '', '', '', '', sides[event.side], event.intensity, event.hours,
    ]);
  }
  const cell = value => {
    const text = String(value ?? '');
    const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return '\uFEFF' + rows.map(row => Array.from({ length: rows[0].length }, (_, index) => cell(row[index])).join(',')).join('\r\n');
}

function confirmRemoval(label) {
  return window.confirm(`确定${label}吗？此操作不可恢复。`) &&
    window.confirm(`最后确认：${label}。已删除的数据不可恢复，仍要继续吗？`);
}

function SettingsPanel({ icon: Icon, title, children }) {
  return <section className="panel settings-panel" aria-label={title}>
    <div className="panel-heading"><h2><Icon size={20}/> {title}</h2></div>
    {children}
  </section>;
}

function Toggle({ label, checked, onChange, disabled }) {
  return <label className="settings-toggle"><input type="checkbox" checked={checked} disabled={disabled}
    onChange={event => onChange(event.target.checked)}/><span>{label}</span></label>;
}

export function Settings({ data, today, mode, reminders, openData, onChange, onPhoto, onLock, busy }) {
  const preferences = usePreferences();
  const { update } = preferences;
  const formatDay = useDisplayDate();
  const [activity, setActivity] = useState('');
  const [error, setError] = useState('');
  const file = useRef(null);
  const exportButton = useRef(null);
  const photos = data.entries.flatMap(entry => entry.images.map(photo => ({ entry, photo })));
  const disabled = busy || !!activity;
  const lastBackup = [reminders.snapshot?.lastBackupAt, preferences.lastBackup].filter(Boolean).sort().at(-1);
  useEffect(() => { if (openData) exportButton.current?.focus(); }, [openData]);

  async function run(label, action) {
    if (activity || busy) return;
    setActivity(label);
    setError('');
    try { await action(); }
    catch (issue) { setError(issue.message); }
    finally { setActivity(''); }
  }

  function exportJson() {
    void run('正在导出…', async () => {
      const entries = await Promise.all(data.entries.map(async entry => ({
        ...entry,
        images: await Promise.all(entry.images.map(async photo => {
          if (photo.src.startsWith('data:')) return photo;
          const response = await fetchWithSession(photo.src);
          if (!response.ok) throw new Error('导出失败，无法读取原图。');
          return { ...photo, src: await imageData(await response.blob()) };
        })),
      })));
      download(JSON.stringify({ version: 1, data: journalData({ ...data, entries }) }), 'diarily.json', 'application/json');
      await recordBackup();
    });
  }

  async function recordBackup() {
    update({ lastBackup: new Date().toISOString() });
    if (!reminders.cloud) return;
    try { await reminders.save({ type: 'backup' }); }
    catch { throw new Error('文件已导出，但备份时间尚未同步。'); }
  }

  function importData(event) {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;
    void run('正在导入…', async () => {
      let backup;
      try { backup = JSON.parse(await selected.text()); } catch { throw new Error('无法读取这个备份文件。'); }
      if (backup?.version !== 1 || !validateData(backup.data)) throw new Error('备份格式无效或版本不受支持。');
      if (!confirmRemoval('用备份替换当前日记、图片、周期与身体记录')) return;
      await onChange(() => journalData(backup.data));
    });
  }

  function moveModule(index, offset) {
    const order = [...preferences.moduleOrder];
    const target = index + offset;
    [order[index], order[target]] = [order[target], order[index]];
    update({ moduleOrder: order });
  }

  return <>
    <header className="page-heading"><div><h1>设置</h1><p>管理应用和个人数据。</p></div></header>
    {(activity || error) && <div className="settings-feedback">
      {activity && <p className="panel-description" role="status">{activity}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>}
    <SettingsPanel icon={LockKeyhole} title="应用安全">
      <div className="action-group wrap">
        {onLock && <button className="soft-btn" disabled={disabled} onClick={() => run('正在锁定…', onLock)}>立即锁定</button>}
        <a className="soft-btn" href="https://app.netlify.com/projects/diarily/configuration/env" target="_blank" rel="noreferrer">修改 PIN</a>
      </div>
      <p className="panel-description">在 Netlify 修改 PIN 并重新部署。修改后现有会话会失效。</p>
      <label className="form-field">自动锁定时间
        <select aria-label="自动锁定时间" value={preferences.idleMinutes} onChange={event => update({ idleMinutes: Number(event.target.value) })}>
          <option value="0">关闭</option>{[1, 5, 15, 30].map(minutes => <option key={minutes} value={minutes}>{minutes} 分钟未操作</option>)}
        </select>
      </label>
      <Toggle label="从后台切回时自动锁定" checked={preferences.lockOnReturn} onChange={lockOnReturn => update({ lockOnReturn })}/>
      <Toggle label="允许浏览器记住解锁状态" checked={preferences.rememberUnlock} disabled={disabled} onChange={rememberUnlock =>
        run('正在更新解锁设置…', async () => { await updateSessionPersistence(rememberUnlock); update({ rememberUnlock }); })}/>
      <p className="panel-description">关闭记住解锁后，解锁状态仅存于当前浏览器会话。</p>
    </SettingsPanel>

    <SettingsPanel icon={HardDrive} title="数据管理">
      <p className="panel-description">导出全部数据（含原图）请选择 JSON。CSV 适合表格查看，包含图片名称。</p>
      <div className="action-group wrap">
        <button ref={exportButton} className="soft-btn" onClick={exportJson} disabled={disabled}><Download size={17}/> 导出为 JSON</button>
        <button className="soft-btn" onClick={() => run('正在导出…', async () => {
          download(csvExport(data), 'diarily.csv', 'text/csv;charset=utf-8');
          await recordBackup();
        })} disabled={disabled}><Download size={17}/> 导出为 CSV</button>
        <button className="soft-btn" onClick={() => file.current.click()} disabled={disabled}><Upload size={17}/> 导入备份</button>
      </div>
      <p className="panel-description">最近一次导出备份：{lastBackup ? new Date(lastBackup).toLocaleString('zh-CN') : '尚未导出'}</p>
      <div className="action-group wrap">
        <button className="soft-btn danger" disabled={disabled || !photos.length} onClick={() => {
          if (confirmRemoval('删除所有图片')) run('正在删除图片…', () => onChange(old => ({
            ...old, entries: old.entries.filter(entry => entry.content.trim()).map(entry => ({ ...entry, images: [] })),
          })));
        }}><Trash2 size={17}/> 删除所有图片</button>
        <button className="soft-btn danger" disabled={disabled} onClick={() => {
          if (confirmRemoval('清空全部日记、图片、周期与身体记录')) run('正在清空…', () => onChange(() => initialData));
        }}><Trash2 size={17}/> 清空全部数据</button>
      </div>
      <input hidden ref={file} type="file" accept=".json,application/json" onChange={importData}/>
      {photos.length > 0 && <details className="settings-details">
        <summary>查看图片（{photos.length} 张）</summary>
        <div className={preferences.thumbnails ? 'media-grid' : 'editor-photos photo-list'}>{photos.map(({ entry, photo }) => <article key={photo.id}>
          <button className={preferences.thumbnails ? 'photo-thumb' : 'text-btn'} onClick={() => onPhoto(photo)}>
            {preferences.thumbnails ? <img src={photo.src} alt={photo.name} loading="lazy"/> : photo.name}
          </button>
          <a className="text-btn" href={`#/day/${entry.date}`}>{formatDay(entry.date)}</a>
        </article>)}</div>
      </details>}
    </SettingsPanel>

    <SettingsPanel icon={NotebookPen} title="日记设置">
      <ul className="settings-modules">{preferences.moduleOrder.map((id, index) => {
        const { label } = sectionFor(id);
        return <li key={id}>
          <Toggle label={label} checked={!preferences.hiddenModules.includes(id)} onChange={shown =>
            update({ hiddenModules: shown ? preferences.hiddenModules.filter(value => value !== id) : [...preferences.hiddenModules, id] })}/>
          <div className="action-group">
            <button type="button" className="icon-btn bordered" aria-label={`上移${label}`} disabled={index === 0} onClick={() => moveModule(index, -1)}><ArrowUp size={16}/></button>
            <button type="button" className="icon-btn bordered" aria-label={`下移${label}`} disabled={index === preferences.moduleOrder.length - 1} onClick={() => moveModule(index, 1)}><ArrowDown size={16}/></button>
          </div>
        </li>;
      })}</ul>
      <Toggle label="启用随手记录" checked={preferences.quickNote} onChange={quickNote => update({ quickNote })}/>
      <Toggle label="显示图片缩略图" checked={preferences.thumbnails} onChange={thumbnails => update({ thumbnails })}/>
      <label className="form-field">默认打开
        <select aria-label="默认打开" value={preferences.startPage} onChange={event => update({ startPage: event.target.value })}>
          <option value="today">今日</option><option value="calendar">日历</option>
        </select>
      </label>
    </SettingsPanel>

    <SettingsPanel icon={Bell} title="提醒设置">
      <ReminderSettings reminders={reminders} forecast={cycleView(data.cycles, today)}/>
    </SettingsPanel>

    <SettingsPanel icon={Eye} title="显示设置">
      <div className="field-grid">
        <label className="form-field">主题
          <select aria-label="主题" value={preferences.theme} onChange={event => update({ theme: event.target.value })}>
            <option value="light">浅色</option><option value="dark">深色</option><option value="system">跟随系统</option>
          </select>
        </label>
        <label className="form-field">字体大小
          <select aria-label="字体大小" value={preferences.fontSize} onChange={event => update({ fontSize: event.target.value })}>
            <option value="small">较小</option><option value="normal">标准</option><option value="large">较大</option>
          </select>
        </label>
        <label className="form-field">日历周起始日
          <select aria-label="日历周起始日" value={preferences.weekStart} onChange={event => update({ weekStart: Number(event.target.value) })}>
            <option value="1">周一</option><option value="0">周日</option><option value="6">周六</option>
          </select>
        </label>
        <label className="form-field">日期格式
          <select aria-label="日期格式" value={preferences.dateFormat} onChange={event => update({ dateFormat: event.target.value })}>
            <option value="localized">2026年12月8日</option><option value="iso">2026-12-08</option>
          </select>
        </label>
      </div>
    </SettingsPanel>

    <SettingsPanel icon={Shield} title="隐私说明">
      <ul className="privacy-list">
        <li>{mode === 'cloud' ? '日记、经期和身体记录保存在 Supabase 数据库。原图保存在 Supabase 私有图片存储桶。' : '日记、经期、身体记录和图片保存在当前浏览器。'}</li>
        <li>Diarily 是单用户应用，使用 PIN 解锁。日记、显示和提醒偏好保存在此浏览器。</li>
        <li>JSON 备份包含原图，可以导入恢复。删除操作不可恢复，请妥善保管备份。</li>
        <li>周期预测仅供个人记录参考，不用于避孕、医疗诊断或治疗。</li>
      </ul>
    </SettingsPanel>
  </>;
}
