import React, { useState } from 'react';
import { Activity, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, HeartPulse, Pencil, Plus, Trash2 } from 'lucide-react';
import { cycleView, dateKey, daysBetween, formatDay, newId, parseDate, shiftDate, sides, symptoms } from './model.js';
import { Modal } from './journal.jsx';

const blankEvent = () => ({ id: newId(), type: '', side: 'unknown', intensity: '', hours: '', note: '' });

function FormActions({ busy, error, children }) {
  return <>{error && <p role="alert" className="error-text">{error}</p>}
    <div className="form-actions"><button className="primary-btn" disabled={busy}>{busy ? '正在保存…' : children}</button></div></>;
}

function useForm(onSave, onClose) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(value) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await onSave(value); onClose(); }
    catch (issue) { setError(`保存失败，点击保存重试。 ${issue.message}`); }
    finally { setBusy(false); }
  }
  return { busy, error, save };
}

export function ObservationEditor({ target, onClose, onSave }) {
  const [observation, setObservation] = useState(() => target.item ??
    { id: newId(), date: target.date, note: '', mood: '', energy: '', sleep: '', events: [] });
  const [dirty, setDirty] = useState(false);
  const { busy, error, save } = useForm(onSave, onClose);
  const change = patch => { setDirty(true); setObservation(value => ({ ...value, ...patch })); };
  const changeEvent = (id, patch) => change({ events: observation.events.map(event => event.id === id ? { ...event, ...patch } : event) });
  return <Modal title={target.item ? '编辑身体记录' : '记录身体状态'} onClose={() => {
    if (!busy && (!dirty || window.confirm('有内容尚未保存。确定关闭吗？'))) onClose();
  }}>
    <form className="editor" onSubmit={event => {
      event.preventDefault();
      if (!observation.events.length && !observation.note.trim() && !observation.sleep && !observation.mood && !observation.energy) return;
      save({ ...observation, updatedAt: new Date().toISOString() });
    }}>
      <p className="form-date">{formatDay(observation.date, { year: 'numeric', month: 'long', day: 'numeric' })}</p>
      {observation.events.map((event, index) => <fieldset className="symptom-editor" key={event.id}>
        <legend>症状 {index + 1}</legend>
        <div className="field-grid">
          <label className="form-field">症状<select required aria-label="症状" value={event.type} onChange={e => changeEvent(event.id, { type: e.target.value, side: 'unknown' })}>
            <option value="" disabled>选择症状</option>
            {Object.entries(symptoms).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
          </select></label>
          {event.type === 'ovulation_pain' && <label className="form-field">侧别<select aria-label="侧别" value={event.side} onChange={e => changeEvent(event.id, { side: e.target.value })}>
            {Object.entries(sides).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
          </select></label>}
          <label className="form-field">强度（1–10）<input type="number" min="1" max="10" value={event.intensity ?? ''} onChange={e => changeEvent(event.id, { intensity: e.target.value })} /></label>
          <label className="form-field">持续时间（小时）<input type="number" min="0" max="744" step="0.5" value={event.hours ?? ''} onChange={e => changeEvent(event.id, { hours: e.target.value })} /></label>
        </div>
        <button type="button" className="text-btn danger" onClick={() => change({ events: observation.events.filter(item => item.id !== event.id) })}><Trash2 size={15}/> 移除症状</button>
      </fieldset>)}
      <button type="button" className="text-btn" onClick={() => change({ events: [...observation.events, blankEvent()] })}><Plus size={16}/> 新增症状</button>
      <div className="field-grid">
        {[[ 'sleep', '睡眠质量' ], [ 'mood', '情绪' ], [ 'energy', '能量' ]].map(([key, name]) =>
          <label key={key} className="form-field">{name}（1–5）<input type="number" min="1" max="5" value={observation[key] ?? ''} onChange={e => change({ [key]: e.target.value })}/></label>)}
      </div>
      <label className="form-field">备注<textarea rows={2} maxLength={20000} value={observation.note ?? ''} onChange={e => change({ note: e.target.value })}/></label>
      <FormActions busy={busy} error={error}>保存身体记录</FormActions>
    </form>
  </Modal>;
}

function Observation({ item, onEdit, onDelete }) {
  return <article className="entry observation">
    <div className="entry-meta"><time dateTime={item.date}>{formatDay(item.date)}</time><div className="action-group">
      <button className="icon-btn" aria-label="编辑身体记录" onClick={() => onEdit(item)}><Pencil size={15}/></button>
      <button className="icon-btn danger" aria-label="删除身体记录" onClick={() => onDelete(item)}><Trash2 size={15}/></button>
    </div></div>
    {!!item.events.length && <div className="tags">{item.events.map(event => <span className="tag pink" key={event.id}>
      {[symptoms[event.type], event.type === 'ovulation_pain' && event.side !== 'unknown' && sides[event.side],
        event.intensity && `强度 ${event.intensity}/10`, event.hours !== '' && event.hours != null && `${event.hours} 小时`].filter(Boolean).join(' · ')}
    </span>)}</div>}
    {(item.sleep || item.mood || item.energy) && <p>{[['睡眠质量', item.sleep], ['情绪', item.mood], ['能量', item.energy]].filter(([, value]) => value).map(([name, value]) => `${name} ${value}/5`).join(' · ')}</p>}
    {item.note && <p>{item.note}</p>}
  </article>;
}

export function BodyPanel({ detail, items, cycle, onCycle, onAdd, onEdit, onDelete, children }) {
  return <details className="body-panel section-card">
    <summary><span className="section-icon pink"><HeartPulse size={21} strokeWidth={1.75}/></span>
      <div className="section-label"><h3>身体与周期{detail ? '记录' : ''}</h3><p>记录身体感受，了解周期变化</p></div>
      <ChevronDown size={17} className="summary-chevron" />
    </summary>
    <div className="section-content">
      {cycle && <p className="panel-description">已记录经期 · {formatDay(cycle.start)}{cycle.end ? `至${formatDay(cycle.end)}` : '开始'}</p>}
      {items.map(item => <Observation key={item.id} item={item} onEdit={onEdit} onDelete={onDelete}/>)}
      {children}
      <div className="action-group wrap"><button className="text-btn" onClick={onAdd}><Plus size={16}/> 记录身体状态</button>
        {onCycle && <button className="text-btn" onClick={onCycle}><Plus size={16}/> {cycle ? '编辑经期' : '记录经期'}</button>}
        <a className="text-btn muted" href="#/cycle"><CalendarDays size={16}/> 查看周期</a></div>
    </div>
  </details>;
}

export function CycleEditor({ target, today, cycles, onClose, onSave }) {
  const [cycle, setCycle] = useState(() => target.item ?? { id: newId(), start: target.date ?? today, end: '', cycleLength: '', notes: '' });
  const [dirty, setDirty] = useState(false);
  const [validation, setValidation] = useState('');
  const { busy, error, save } = useForm(onSave, onClose);
  const change = (key, value) => { setDirty(true); setCycle(old => ({ ...old, [key]: value })); setValidation(''); };
  return <Modal title={target.item ? '编辑经期' : '记录经期'} onClose={() => {
    if (!busy && (!dirty || window.confirm('有内容尚未保存。确定关闭吗？'))) onClose();
  }}>
    <form className="editor" onSubmit={event => {
      event.preventDefault();
      if (cycles.some(item => item.id !== cycle.id && item.start === cycle.start)) return setValidation('这个开始日期已存在，请编辑已有记录。');
      const overlapping = cycles.some(item => item.id !== cycle.id && cycle.start <= (item.end || item.start) && item.start <= (cycle.end || cycle.start));
      if (overlapping) return setValidation('日期与已记录的经期重叠。');
      save({ ...cycle, updatedAt: new Date().toISOString() });
    }}>
      <div className="field-grid">
        <label className="form-field">开始日期<input type="date" required max={today} value={cycle.start} onChange={e => change('start', e.target.value)}/></label>
        <label className="form-field">结束日期 <span>可选</span><input type="date" min={cycle.start} max={today} value={cycle.end ?? ''} onChange={e => change('end', e.target.value)}/></label>
        <label className="form-field">周期长度（天）<input type="number" min="1" max="365" placeholder="按开始日期计算" value={cycle.cycleLength ?? ''} onChange={e => change('cycleLength', e.target.value)}/></label>
      </div>
      <label className="form-field">备注<textarea rows={3} value={cycle.notes ?? ''} maxLength={20000} onChange={e => change('notes', e.target.value)}/></label>
      <FormActions busy={busy} error={validation || error}>保存经期</FormActions>
    </form>
  </Modal>;
}

function Calendar({ today, history, window, selected, onSelect }) {
  const [month, setMonth] = useState(() => today.slice(0, 7) + '-01');
  const first = parseDate(month);
  const start = shiftDate(month, -((first.getDay() + 6) % 7));
  const monthEnd = dateKey(new Date(first.getFullYear(), first.getMonth() + 1, 0));
  const count = Math.ceil((daysBetween(start, monthEnd) + 1) / 7) * 7;
  const move = offset => setMonth(dateKey(new Date(first.getFullYear(), first.getMonth() + offset, 1)));
  return <section className="panel calendar-panel">
    <div className="panel-heading"><h2>{formatDay(month, { year: 'numeric', month: 'long' })}</h2><div className="action-group">
      <button className="icon-btn bordered" aria-label="上个月" onClick={() => move(-1)}><ChevronLeft size={18}/></button>
      <button className="icon-btn bordered" aria-label="下个月" onClick={() => move(1)}><ChevronRight size={18}/></button>
    </div></div>
    <div className="calendar-grid">
      {['一', '二', '三', '四', '五', '六', '日'].map(day => <span className="weekday" key={day}>{day}</span>)}
      {Array.from({ length: count }, (_, index) => {
        const day = shiftDate(start, index);
        const recorded = history.some(item => item.start <= day && day <= (item.end || item.start));
        const estimated = window && window[0] <= day && day <= window[1];
        const description = recorded ? '已记录经期' : estimated ? '预计排卵窗口' : '';
        return <button key={day} aria-label={[day, description].filter(Boolean).join(' ')} aria-pressed={day === selected}
          className={['calendar-day', !day.startsWith(month.slice(0, 7)) && 'outside', day === today && 'calendar-today',
            recorded ? 'period-day' : estimated && 'ovulation-day'].filter(Boolean).join(' ')} onClick={() => onSelect(day)}>
          {parseDate(day).getDate()}
        </button>;
      })}
    </div>
    <div className="calendar-key"><span><i className="period-day"/> 已记录经期</span><span><i className="ovulation-day"/> 预计排卵窗口</span></div>
  </section>;
}

export function CyclePage({ today, data, onCycle, onObservation, deleteCycle, deleteObservation }) {
  const [selected, setSelected] = useState(today);
  const view = cycleView(data.cycles, data.settings, today);
  return <>
    <header className="page-heading"><div><h1>周期</h1><p>查看经期、身体记录和变化趋势。</p></div>
      <button className="primary-btn" onClick={() => onCycle({ date: selected <= today ? selected : today })}><Plus size={19}/> 记录经期</button></header>
    <div className="cycle-layout">
      <Calendar today={today} history={view.history} window={view.window} selected={selected} onSelect={setSelected}/>
      <section className="panel stage-panel">
        <span className="section-icon pink"><HeartPulse size={24}/></span>
        <div><p className="small-label">当前周期阶段</p><h2>{view.phase}</h2>
          <p>{view.current ? `本周期第 ${view.day} 天` : '记录月经开始日期后查看周期阶段。'}</p>
          {view.window && <p>预计排卵窗口 {formatDay(view.window[0])}至{formatDay(view.window[1])}</p>}
        </div>
        <div className="cycle-metrics"><div><small>平均周期</small><strong>{view.avgCycle ? `${view.avgCycle} 天` : '—'}</strong></div>
          <div><small>平均经期</small><strong>{view.avgPeriod ? `${view.avgPeriod} 天` : '—'}</strong></div></div>
      </section>
    </div>
    <section className="panel padded-top">
      <div className="panel-heading"><h2>{formatDay(selected)} · 身体记录</h2>
        <button className="text-btn" disabled={selected > today} onClick={() => onObservation({ date: selected, item: data.observations.find(item => item.date === selected) })}><Plus size={16}/> 记录</button></div>
      {data.observations.some(item => item.date === selected) ? data.observations.filter(item => item.date === selected).map(item =>
        <Observation item={item} key={item.id} onEdit={value => onObservation({ date: value.date, item: value })} onDelete={deleteObservation}/>)
        : <p className="panel-description">这一天没有身体记录。</p>}
    </section>
    <section className="panel padded-top">
      <div className="panel-heading"><h2>周期历史</h2></div>
      {!view.history.length && <p className="panel-description">还没有经期记录。</p>}
      {view.history.map(item => <article className="history-row" key={item.id}>
        <CalendarDays size={19}/>
        <div><strong>{formatDay(item.start, { year: 'numeric', month: 'long', day: 'numeric' })}{item.end ? ` – ${formatDay(item.end)}` : ''}</strong>
          <p>{item.periodLength ? `经期 ${item.periodLength} 天` : '未填写结束日期'}{item.cycleLength ? ` · 周期 ${item.cycleLength} 天` : ''}</p>
          {item.notes && <p>{item.notes}</p>}</div>
        <div className="action-group"><button className="icon-btn" aria-label="编辑经期" onClick={() => onCycle({ item: data.cycles.find(cycle => cycle.id === item.id) })}><Pencil size={16}/></button>
          <button className="icon-btn danger" aria-label="删除经期" onClick={() => deleteCycle(item)}><Trash2 size={16}/></button></div>
      </article>)}
    </section>
    <section className="panel padded-top">
      <div className="panel-heading"><h2><Activity size={20}/> 趋势</h2></div>
      <p className="panel-description">{view.avgCycle ? `根据你的记录，已知周期的平均长度为 ${view.avgCycle} 天。` : '目前数据不足以判断周期规律。'}</p>
      <p className="panel-description">周期阶段和排卵窗口为日期估算，仅供个人记录参考。</p>
      {!!data.observations.length && <details className="cycle-symptoms">
        <summary>查看以往的身体记录</summary>
        {[...data.observations].sort((a, b) => b.date.localeCompare(a.date)).map(item =>
          <Observation key={item.id} item={item} onEdit={value => onObservation({ date: value.date, item: value })} onDelete={deleteObservation}/>)}
      </details>}
    </section>
  </>;
}
