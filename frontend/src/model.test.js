import test from 'node:test';
import assert from 'node:assert/strict';
import { cycleView, initialData, newId, shiftDate } from './model.js';
import { validDay, validateData } from './validate.js';

test('calendar dates stay consistent across leap days and DST', () => {
  assert.equal(shiftDate('2024-02-28', 1), '2024-02-29');
  assert.equal(shiftDate('2026-03-28', 2), '2026-03-30');
  assert.equal(validDay('2026-02-29'), false);
  assert.equal(validDay('2024-02-29'), true);
});

test('cycle history derives length from successive starts and includes both period dates', () => {
  const view = cycleView([
    { start: '2026-11-18', end: '2026-11-22' },
    { start: '2026-10-19', end: '2026-10-23' },
  ], initialData.settings, '2026-12-03');
  assert.equal(view.avgCycle, 30);
  assert.equal(view.avgPeriod, 5);
  assert.equal(view.day, 16);
  assert.equal(view.phase, '预计排卵窗口');
  assert.deepEqual(view.window, ['2026-12-02', '2026-12-06']);
});

test('backup validation rejects duplicate entries and references to server-only photos', () => {
  const id = newId();
  const photoId = newId();
  const now = '2026-12-02T09:00:00.000Z';
  const entry = { id, section: 'quick_note', date: '2026-12-02', content: '记录', createdAt: now, updatedAt: now,
    images: [{ id: photoId, name: 'picture.png', src: '/api/images/' + photoId }] };
  assert.equal(validateData({ ...initialData, entries: [entry] }), false);
  assert.equal(validateData({ ...initialData, entries: [entry] }, { cloudImages: true }), true);
  assert.equal(validateData({ ...initialData, entries: [entry, entry] }, { cloudImages: true }), false);
});
