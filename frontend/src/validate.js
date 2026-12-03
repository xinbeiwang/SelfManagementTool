import { sections, sides, symptoms } from './model.js';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
export const validDay = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value && !value.startsWith('0000');
};
const timestamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const string = (value, limit = 20000) => typeof value === 'string' && value.length <= limit;
const numeric = (value, min, max, integer = true) => (typeof value === 'number' || typeof value === 'string' && /^\d+(\.\d+)?$/.test(value)) &&
  Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max && (!integer || Number.isInteger(Number(value)));
const optional = (value, validate) => value == null || value === '' || validate(value);
const distinct = items => new Set(items).size === items.length;
const has = (table, key) => Object.hasOwn(table, key);
export const photoData = /^data:(image\/(?:png|jpeg|webp|gif|avif));base64,([A-Za-z0-9+/]+={0,2})$/;

export function validateData(data, { cloudImages = false } = {}) {
  const validImage = photo => photo && uuid(photo.id) && string(photo.name, 255) && typeof photo.src === 'string' &&
    (photo.src.length <= 11184840 && photoData.test(photo.src) || cloudImages && photo.src === '/api/images/' + photo.id);
  const validEntry = entry => entry && uuid(entry.id) && validDay(entry.date) && sections.some(item => item.id === entry.section) &&
    string(entry.content) && timestamp(entry.createdAt) && timestamp(entry.updatedAt) &&
    Array.isArray(entry.images) && entry.images.length <= 6 && entry.images.every(validImage) && (!!entry.content.trim() || !!entry.images.length);
  const validCycle = cycle => cycle && uuid(cycle.id) && validDay(cycle.start) && optional(cycle.end, end => validDay(end) && end >= cycle.start) &&
    optional(cycle.cycleLength, number => numeric(number, 1, 365)) && string(cycle.notes ?? '') && timestamp(cycle.updatedAt);
  const validEvent = event => event && uuid(event.id) && has(symptoms, event.type) && has(sides, event.side) &&
    optional(event.intensity, number => numeric(number, 1, 10)) && optional(event.hours, number => numeric(number, 0, 744, false)) && string(event.note ?? '');
  const validObservation = item => item && uuid(item.id) && validDay(item.date) && string(item.note) && timestamp(item.updatedAt) &&
    [item.sleep, item.mood, item.energy].every(value => optional(value, number => numeric(number, 1, 5))) &&
    Array.isArray(item.events) && item.events.every(validEvent);

  if (!data || !Array.isArray(data.entries) || !Array.isArray(data.cycles) || !Array.isArray(data.observations) ||
    !data.entries.every(validEntry) || !data.cycles.every(validCycle) || !data.observations.every(validObservation) ||
    !data.settings || !numeric(data.settings.cycleLength, 15, 365) || !numeric(data.settings.periodLength, 1, 30) ||
    !has(sides, data.settings.side)) return false;

  const cycles = [...data.cycles].sort((a, b) => a.start.localeCompare(b.start));
  return distinct(data.entries.map(item => item.id)) && distinct(data.entries.flatMap(item => item.images.map(photo => photo.id))) &&
    distinct(cycles.map(item => item.id)) && cycles.every((item, index) => !index || item.start > (cycles[index - 1].end || cycles[index - 1].start)) &&
    distinct(data.observations.map(item => item.date)) && distinct(data.observations.map(item => item.id)) &&
    distinct(data.observations.flatMap(item => item.events.map(event => event.id)));
}
