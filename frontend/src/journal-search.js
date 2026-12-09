import { sectionFor } from './model.js';

const compactText = text => typeof text === 'string' ? text.replace(/\s+/gu, ' ').trim() : '';

function matchingExcerpt(text, keyword) {
  const content = compactText(text);
  const index = content.toLowerCase().indexOf(keyword);
  if (index < 0) return null;
  const start = Math.max(0, index - 28);
  const end = Math.min(content.length, Math.max(start + 105, index + keyword.length));
  return `${start > 0 ? '…' : ''}${content.slice(start, end)}${end < content.length ? '…' : ''}`;
}

export function searchJournal({ entries, cycles, observations }, query) {
  const keyword = compactText(query).toLowerCase();
  if (!keyword) return [];
  const results = [];
  for (const entry of entries) {
    let excerpt = matchingExcerpt(entry.content, keyword);
    let photo = entry.images[0];
    if (!excerpt) {
      for (const image of entry.images) {
        excerpt = matchingExcerpt(image.caption, keyword) ?? matchingExcerpt(image.name, keyword);
        if (excerpt) { photo = image; break; }
      }
    }
    if (excerpt) results.push({
      key: 'entry-' + entry.id, date: entry.date, timestamp: entry.createdAt, excerpt, photo,
      section: entry.content.trim() ? sectionFor(entry.section).label : '图片',
    });
  }
  for (const { id, start, notes, updatedAt } of cycles) {
    const excerpt = matchingExcerpt(notes, keyword);
    if (excerpt) results.push({ key: 'cycle-' + id, date: start, timestamp: updatedAt, section: '周期备注', excerpt });
  }
  for (const { id, date, note, updatedAt } of observations) {
    const excerpt = matchingExcerpt(note, keyword);
    if (excerpt) results.push({ key: 'body-' + id, date, timestamp: updatedAt, section: '身体状态', excerpt });
  }
  return results.sort((a, b) => b.date.localeCompare(a.date) || (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
}
