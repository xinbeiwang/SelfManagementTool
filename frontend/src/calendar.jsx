import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, HeartPulse, Image } from 'lucide-react';
import { dateKey, daysBetween, parseDate, shiftDate } from './model.js';
import { useDisplayDate, usePreferences } from './preferences.jsx';

const markers = [
  { id: 'journal', label: '日记' },
  { id: 'photo', label: '有图片', icon: Image },
  { id: 'body', label: '身体记录', icon: HeartPulse },
];

function Marker({ marker }) {
  const Icon = marker.icon;
  return <span className={`journal-marker ${marker.id}`} aria-hidden="true">
    {Icon ? <Icon size={15} strokeWidth={1.8}/> : <i/>}
  </span>;
}

export function JournalCalendar({ month, today, entries, observations }) {
  const formatDay = useDisplayDate();
  const { weekStart } = usePreferences();
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const [filter, setFilter] = useState('all');
  const first = parseDate(month);
  function offsetMonth(offset) {
    const date = parseDate(month);
    date.setMonth(date.getMonth() + offset);
    return dateKey(date);
  }
  const start = shiftDate(month, -((first.getDay() - weekStart + 7) % 7));
  const weeks = Math.ceil(daysBetween(start, offsetMonth(1)) / 7);
  const records = useMemo(() => {
    const dates = new Map();
    function mark(day, key) {
      if (!dates.has(day)) dates.set(day, new Set());
      dates.get(day).add(key);
    }
    for (const entry of entries) {
      if (entry.content.trim()) mark(entry.date, entry.section === 'body' ? 'body' : 'journal');
      if (entry.images.length) mark(entry.date, 'photo');
    }
    for (const observation of observations) mark(observation.date, 'body');
    return dates;
  }, [entries, observations]);
  const filterOptions = [{ id: 'all', label: '全部' }, ...markers.slice(1)];
  const legend = filter === 'all' ? markers : markers.filter(marker => marker.id === filter);
  const title = formatDay(month, { year: 'numeric', month: 'long' });

  return <>
    <header className="page-heading"><h1>日历</h1></header>
    <div className="tabs" aria-label="筛选日历">{filterOptions.map(({ id, label }) =>
      <button key={id} className={id === filter ? 'active' : ''} aria-pressed={id === filter}
        onClick={() => setFilter(id)}>{label}</button>)}</div>
    <section className="panel journal-calendar" aria-labelledby="journal-month">
      <div className="panel-heading">
        <h2 id="journal-month">{title}</h2>
        <div className="action-group">
          <a className="icon-btn bordered" aria-label="上个月" href={`#/calendar/${offsetMonth(-1).slice(0, 7)}`}><ChevronLeft size={18}/></a>
          <a className="icon-btn bordered" aria-label="下个月" href={`#/calendar/${offsetMonth(1).slice(0, 7)}`}><ChevronRight size={18}/></a>
        </div>
      </div>
      <div className="calendar-grid">
        {[...weekdays.slice(weekStart), ...weekdays.slice(0, weekStart)].map(day => <span className="weekday" key={day}>周{day}</span>)}
        {Array.from({ length: weeks * 7 }, (_, index) => {
          const day = shiftDate(start, index);
          const visible = legend.filter(marker => records.get(day)?.has(marker.id));
          const label = [day, day === today ? '今天' : '', ...visible.map(marker => marker.label)].filter(Boolean).join(' · ');
          return <a key={day} href={`#/day/${day}`} aria-label={label} aria-current={day === today ? 'date' : undefined}
            className={`journal-day${day.slice(0, 7) === month.slice(0, 7) ? '' : ' outside'}`}>
            <span className="journal-day-number">{parseDate(day).getDate()}</span>
            <span className="journal-day-markers">{visible.map(marker => <Marker key={marker.id} marker={marker}/>)}</span>
          </a>;
        })}
      </div>
      <div className="calendar-key">{legend.map(marker =>
        <span key={marker.id}><Marker marker={marker}/>{marker.label}</span>)}</div>
    </section>
  </>;
}
