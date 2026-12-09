import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, HeartPulse, Image, Search, X } from 'lucide-react';
import { searchJournal } from './journal-search.js';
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

export function JournalCalendar({ month, today, data, query, onQuery }) {
  const formatDay = useDisplayDate();
  const { weekStart } = usePreferences();
  const { entries, observations } = data;
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const [filter, setFilter] = useState('all');
  const searchInput = useRef(null);
  const searching = Boolean(query.trim());
  const results = useMemo(() => searchJournal(data, query), [data, query]);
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
    <div className="calendar-search" role="search">
      <Search size={19} aria-hidden="true"/>
      <input ref={searchInput} type="search" aria-label="搜索历史记录" placeholder="搜索历史记录"
        value={query} onChange={event => onQuery(event.target.value)}/>
      {query && <button className="icon-btn" type="button" aria-label="清除搜索" onClick={() => {
        onQuery(''); searchInput.current.focus();
      }}><X size={18}/></button>}
    </div>
    {searching ? <section aria-label="搜索结果">
      {results.length === 0 ? <p className="panel panel-description" role="status">没有找到包含该关键词的记录</p>
        : <ul className="calendar-search-results">{results.map(({ key, date, section, excerpt, photo }) => <li key={key}>
          <a className="panel calendar-search-result" href={`#/day/${date}`}>
            <div>
              <p className="calendar-search-meta"><time dateTime={date}>{formatDay(date, { year: 'numeric', month: 'long', day: 'numeric' })}</time> · {section}</p>
              <p>{excerpt}</p>
            </div>
            {photo && <img src={photo.src} alt={photo.caption || photo.name} loading="lazy"/>}
          </a>
        </li>)}</ul>}
    </section> : <>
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
    </>}
  </>;
}
