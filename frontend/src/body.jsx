import React, { useState } from 'react';
import { Activity, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, HeartPulse, Pencil, Plus, Trash2 } from 'lucide-react';
import { cycleView, dateKey, daysBetween, newId, parseDate, shiftDate, sides, symptoms, symptomTrends } from './model.js';
import { Modal } from './journal.jsx';
import { useDisplayDate, usePreferences } from './preferences.jsx';
import { validDay } from './validate.js';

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
  const formatDay = useDisplayDate();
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
  const formatDay = useDisplayDate();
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
  const formatDay = useDisplayDate();
  return <details className="body-panel section-card">
    <summary><span className="section-icon pink"><HeartPulse size={21} strokeWidth={1.75}/></span>
      <div className="section-label"><h3>身体与周期{detail ? '记录' : ''}</h3><p>记录身体感受，了解周期变化</p></div>
      <ChevronDown size={17} className="summary-chevron" />
    </summary>
    <div className="section-content">
      {cycle && <p className="panel-description">已记录经期 · {formatDay(cycle.start)}{cycle.end ? `至${formatDay(cycle.end)}` : '开始'}</p>}
      {cycle?.notes && <p className="panel-description cycle-note">{cycle.notes}</p>}
      {items.map(item => <Observation key={item.id} item={item} onEdit={onEdit} onDelete={onDelete}/>)}
      {children}
      <div className="action-group wrap"><button className="text-btn" onClick={onAdd}><Plus size={16}/> 记录身体状态</button>
        {onCycle && <button className="text-btn" onClick={onCycle}><Plus size={16}/> {cycle ? '编辑经期' : '记录经期'}</button>}
        <a className="text-btn muted" href="#/cycle"><CalendarDays size={16}/> 查看周期</a></div>
    </div>
  </details>;
}

export function CycleEditor({ target, today, cycles, onClose, onSave }) {
  const [cycle, setCycle] = useState(() => target.item ?? { id: newId(), start: target.date ?? today, end: '', notes: '' });
  const [dirty, setDirty] = useState(false);
  const [validation, setValidation] = useState('');
  const { busy, error, save } = useForm(onSave, onClose);
  const change = (key, value) => { setDirty(true); setCycle(old => ({ ...old, [key]: value })); setValidation(''); };
  return <Modal title={target.item ? '编辑经期' : '记录经期'} onClose={() => {
    if (!busy && (!dirty || window.confirm('有内容尚未保存。确定关闭吗？'))) onClose();
  }}>
    <form className="editor" noValidate onSubmit={event => {
      event.preventDefault();
      if (!validDay(cycle.start)) return setValidation('请填写月经开始日期。');
      if (!validDay(cycle.end)) return setValidation('请填写月经结束日期。');
      if (cycle.end < cycle.start) return setValidation('结束日期不能早于开始日期。');
      if (cycle.end > today) return setValidation('结束日期不能晚于今天。');
      if (cycles.some(item => item.id !== cycle.id && item.start === cycle.start)) return setValidation('这个开始日期已存在，请编辑已有记录。');
      const overlapping = cycles.some(item => item.id !== cycle.id && cycle.start <= (item.end || item.start) && item.start <= (cycle.end || cycle.start));
      if (overlapping) return setValidation('日期与已记录的经期重叠。');
      save({ ...cycle, updatedAt: new Date().toISOString() });
    }}>
      <div className="field-grid">
        <label className="form-field">开始日期<input type="date" required max={today} value={cycle.start} onChange={e => change('start', e.target.value)}/></label>
        <label className="form-field">结束日期<input type="date" required min={cycle.start} max={today} value={cycle.end ?? ''} onChange={e => change('end', e.target.value)}/></label>
      </div>
      <p className="panel-description">周期长度：系统将在下一次月经记录后自动计算</p>
      {validDay(cycle.start) && validDay(cycle.end) && cycle.start <= cycle.end && cycle.end <= today &&
        <p className="form-date">经期长度 {daysBetween(cycle.start, cycle.end) + 1} 天</p>}
      <label className="form-field">备注 <span>可选</span><textarea rows={3} value={cycle.notes ?? ''} maxLength={20000} onChange={e => change('notes', e.target.value)}/></label>
      <FormActions busy={busy} error={validation || error}>保存经期</FormActions>
    </form>
  </Modal>;
}

function cycleDayStatus(view, day) {
  const recorded = view.history.some(item => validDay(item.start) && item.start <= day &&
    day <= (item.complete ? item.end : item.start));
  const inWindow = view.forecasts.some(({ window }) => window[0] <= day && day <= window[1]);
  const ovulation = view.forecasts.some(({ ovulationDate }) => day === ovulationDate);
  const predictedPeriod = view.forecasts.some(({ start, end }) => start <= day && day <= end);
  return { recorded, inWindow, ovulation, predictedPeriod, labels: [
    recorded && '已记录经期', predictedPeriod && '预计经期', inWindow && '预计排卵窗口', ovulation && '预计排卵日',
  ].filter(Boolean) };
}

function Calendar({ today, view, selected, onSelect }) {
  const formatDay = useDisplayDate();
  const { weekStart } = usePreferences();
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const [month, setMonth] = useState(() => today.slice(0, 7) + '-01');
  const first = parseDate(month);
  const start = shiftDate(month, -((first.getDay() - weekStart + 7) % 7));
  const monthEnd = dateKey(new Date(first.getFullYear(), first.getMonth() + 1, 0));
  const count = Math.ceil((daysBetween(start, monthEnd) + 1) / 7) * 7;
  const move = offset => setMonth(dateKey(new Date(first.getFullYear(), first.getMonth() + offset, 1)));
  const selection = cycleDayStatus(view, selected);
  return <section className="panel calendar-panel">
    <div className="panel-heading"><h2>{formatDay(month, { year: 'numeric', month: 'long' })}</h2><div className="action-group">
      <button className="icon-btn bordered" aria-label="上个月" onClick={() => move(-1)}><ChevronLeft size={18}/></button>
      <button className="icon-btn bordered" aria-label="下个月" onClick={() => move(1)}><ChevronRight size={18}/></button>
    </div></div>
    <div className="calendar-grid">
      {[...weekdays.slice(weekStart), ...weekdays.slice(0, weekStart)].map(day => <span className="weekday" key={day}>{day}</span>)}
      {Array.from({ length: count }, (_, index) => {
        const day = shiftDate(start, index);
        const { recorded, inWindow, ovulation, predictedPeriod, labels } = cycleDayStatus(view, day);
        return <button key={day} aria-label={[day, ...labels].join(' ')} aria-pressed={day === selected}
          className={['calendar-day', !day.startsWith(month.slice(0, 7)) && 'outside', day === today && 'calendar-today',
            recorded ? 'period-day' : inWindow && 'ovulation-day', predictedPeriod && 'predicted-period-day'].filter(Boolean).join(' ')}
          onClick={() => onSelect(day)}>
          {parseDate(day).getDate()}
          {ovulation && <i className="ovulation-peak" aria-hidden="true"/>}
          {recorded && inWindow && !ovulation && <i className="ovulation-overlap" aria-hidden="true"/>}
        </button>;
      })}
    </div>
    <div className="calendar-key">
      <span><i className="period-day"/> 已记录经期</span>
      {view.forecasts.length > 0 && <>
        <span><i className="predicted-period-key"/> 预计经期</span>
        <span><i className="ovulation-day"/> 预计排卵窗口</span>
        <span><i className="ovulation-peak"/> 预计排卵日</span>
      </>}
    </div>
    {view.forecasts.length > 0 && <p className="panel-description" role="status">{
      [formatDay(selected), ...selection.labels, !selection.inWindow && '不在预计排卵窗口内'].filter(Boolean).join(' · ')
    }</p>}
  </section>;
}

export function CyclePage({ today, data, onCycle, onObservation, deleteCycle, deleteObservation }) {
  const formatDay = useDisplayDate();
  const [selected, setSelected] = useState(today);
  const view = cycleView(data.cycles, today);
  const trends = symptomTrends(data.observations, view.history);
  const range = view.minCycle === null ? '—' : `${view.minCycle}–${view.maxCycle} 天`;
  const fullDate = day => formatDay(day, { year: 'numeric', month: 'long', day: 'numeric' });
  const upcoming = view.forecasts[0];
  return <>
    <header className="page-heading"><div><h1>周期</h1><p>查看经期、身体记录和变化趋势。</p></div>
      <button className="primary-btn" onClick={() => onCycle({ date: selected <= today ? selected : today })}><Plus size={19}/> 记录经期</button></header>
    <div className="cycle-layout">
      <Calendar today={today} view={view} selected={selected} onSelect={setSelected}/>
      <section className="panel stage-panel">
        <span className="section-icon pink"><HeartPulse size={24}/></span>
        <div><h2>经期与排卵预测</h2>
          {upcoming ? <>
            <ol className="cycle-forecast-list">
              {view.forecasts.map((forecast, index) => <li key={forecast.start}>
                <strong>第{['一', '二', '三'][index]}次预计经期</strong>
                <span><time dateTime={forecast.start}>{fullDate(forecast.start)}</time> 至 <time dateTime={forecast.end}>{fullDate(forecast.end)}</time></span>
              </li>)}
            </ol>
            <dl className="cycle-predictions">
              {view.range && upcoming.start === view.nextDate && <div><dt>下次经期开始日估算范围</dt><dd>{fullDate(view.range[0])} 至 {fullDate(view.range[1])}</dd></div>}
              <div><dt>第一次预计排卵日</dt><dd>{fullDate(upcoming.ovulationDate)}</dd></div>
              <div><dt>第一次预计排卵窗口</dt><dd>{fullDate(upcoming.window[0])} 至 {fullDate(upcoming.window[1])}</dd></div>
            </dl>
            <p>根据最近 3 个完整周期估算，平均周期 {view.predictionAverage} 天，平均经期 {view.predictedPeriodLength} 天。</p>
            <p>仅根据历史周期规律估算，不构成医学建议。</p>
            {upcoming.start !== view.nextDate && <p>早先的预计经期已过，后续日期仍按最近一次完整记录推算。</p>}
          </> : <>
            <p>记录满 3 个完整周期后即可预测排卵期</p>
            <p>预计下次经期也会在记录充足后显示。</p>
          </>}
        </div>
        <div className="cycle-metrics">
          <div><small>历史记录 / 完整周期</small><strong>{view.history.length} / {view.completeCount}</strong></div>
          <div><small>最近一次月经</small><strong>{validDay(view.latest?.start) ? formatDay(view.latest.start) : '—'}</strong></div>
          <div><small>平均周期长度</small><strong>{view.avgCycle ? `${view.avgCycle} 天` : '—'}</strong></div>
          <div><small>平均经期长度</small><strong>{view.avgPeriod ? `${view.avgPeriod} 天` : '—'}</strong></div>
          <div><small>周期变化范围</small><strong>{range}</strong></div>
        </div>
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
        <div><strong>{validDay(item.start) ? fullDate(item.start) : '开始日期无效'}{item.complete ? ` – ${formatDay(item.end)}` : ''}</strong>
          <p>{item.complete ? `经期 ${item.periodLength} 天` : '记录不完整 · 请补充结束日期'}{item.cycleLength ? ` · 周期 ${item.cycleLength} 天` : ''}</p>
          {item.notes && <p>{item.notes}</p>}</div>
        <div className="action-group"><button className="icon-btn" aria-label="编辑经期" onClick={() => onCycle({ item: data.cycles.find(cycle => cycle.id === item.id) })}><Pencil size={16}/></button>
          <button className="icon-btn danger" aria-label="删除经期" onClick={() => deleteCycle(item)}><Trash2 size={16}/></button></div>
      </article>)}
    </section>
    <section className="panel padded-top">
      <div className="panel-heading"><h2><Activity size={20}/> 周期分析</h2></div>
      {!view.nextDate && <p className="panel-description">目前记录的完整周期不足，暂时不生成趋势判断。</p>}
      <div className="field-grid cycle-insights">
        <div><h3>经前失眠记录</h3><p className="panel-description">经期开始前 7 天 · {trends.beforePeriod.length ? trends.beforePeriod.map(date => formatDay(date)).join('、') : '暂无对应记录'}</p></div>
        <div><h3>经期第5–6天失眠记录</h3><p className="panel-description">{trends.dayFiveSix.length ? trends.dayFiveSix.map(date => formatDay(date)).join('、') : '暂无对应记录'}</p></div>
        <div><h3>乳房胀痛出现时间</h3><p className="panel-description">{trends.tenderness.length
          ? trends.tenderness.map(([date, day]) => formatDay(date) + (day ? `（距最近一次开始第 ${day} 天）` : '')).join('、')
          : '暂无对应记录'}</p></div>
        <div><h3>排卵痛左右侧统计</h3><p className="panel-description">{Object.entries(trends.ovulation).map(([side, count]) => `${sides[side]} ${count} 次`).join(' · ')}</p></div>
      </div>
      <p className="panel-description">这些是根据个人记录的日期估算，仅供记录参考，不用于避孕、诊断或治疗。</p>
      {!!data.observations.length && <details className="cycle-symptoms">
        <summary>查看以往的身体记录</summary>
        {[...data.observations].sort((a, b) => b.date.localeCompare(a.date)).map(item =>
          <Observation key={item.id} item={item} onEdit={value => onObservation({ date: value.date, item: value })} onDelete={deleteObservation}/>)}
      </details>}
    </section>
  </>;
}
