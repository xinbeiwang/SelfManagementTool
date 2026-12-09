import test from 'node:test';
import assert from 'node:assert/strict';
import { cycleView, initialData, newId, shiftDate, symptomTrends } from './model.js';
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
  ], '2026-12-03');
  assert.equal(view.avgCycle, 30);
  assert.equal(view.avgPeriod, 5);
  assert.equal(view.nextDate, null);
  assert.equal(view.completeCount, 2);
  assert.equal(view.ovulationDate, null);
  assert.equal(view.window, null);
  assert.deepEqual(view.forecasts, []);
});

test('three forthcoming period ranges use the latest average duration and span month boundaries', () => {
  const cycles = [
    { start: '2026-09-30', end: '2026-10-02' },
    { start: '2026-10-30', end: '2026-11-03' },
    { start: '2026-11-29', end: '2026-12-05' },
  ];
  const view = cycleView(cycles, '2026-12-09');
  assert.equal(view.predictedPeriodLength, 5);
  assert.deepEqual(view.forecasts.map(({ start, end }) => [start, end]), [
    ['2026-12-29', '2027-01-02'], ['2027-01-28', '2027-02-01'], ['2027-02-27', '2027-03-03'],
  ]);
  assert.deepEqual(view.forecasts[1].window, ['2027-01-09', '2027-01-15']);
  assert.equal(cycleView(cycles, '2027-01-02').forecasts[0].start, '2026-12-29');
  assert.equal(cycleView(cycles, '2027-01-03').forecasts[0].start, '2027-01-28');
  cycles[2].end = '2026-11-30';
  assert.equal(cycleView(cycles, '2026-12-09').forecasts[0].end, '2026-12-31');
  assert.deepEqual(cycleView(cycles.slice(0, 2)).forecasts, []);
});
test('predictions use the latest three complete records and show wide variation', () => {
  const first = { start: '2026-07-01', end: '2026-07-01', cycleLength: 99 };
  const second = { start: '2026-07-25', end: '2026-07-30' };
  const third = { start: '2026-08-28', end: '2026-09-02' };
  const older = { start: '2026-06-11', end: '2026-06-15' };
  const laterIncomplete = { start: '2026-09-13', end: null };
  const view = cycleView([third, first, older, second, laterIncomplete], '2026-09-03');
  assert.equal(view.history.at(-2).periodLength, 1);
  assert.equal(view.history.at(-2).cycleLength, 24);
  assert.equal(view.avgCycle, 26);
  assert.equal(view.avgPeriod, 5);
  assert.equal(view.predictionAverage, 29);
  assert.deepEqual([view.minCycle, view.maxCycle], [20, 34]);
  assert.deepEqual(view.range, ['2026-09-21', '2026-10-01']);
  assert.equal(view.nextDate, '2026-09-26');
  assert.equal(view.ovulationDate, '2026-09-12');
  assert.deepEqual(view.window, ['2026-09-07', '2026-09-13']);
  assert.equal(cycleView([first]).window, null);
  const incomplete = cycleView([first, { ...second, end: '' }, third]);
  assert.equal(incomplete.completeCount, 2);
  assert.equal(incomplete.history[1].complete, false);
  assert.equal(incomplete.nextDate, null);
  assert.equal(incomplete.window, null);
});

test('invalid starts, invalid ends and backwards periods never count toward predictions', () => {
  const history = [
    { start: '2026-02-29', end: '2026-03-04' },
    { start: '2026-04-04', end: '2026-04-31' },
    { start: '2026-05-04', end: '2026-05-03' },
    { start: '2026-06-04', end: '2026-06-08' },
    { start: '2026-06-27', end: '2026-07-01' },
  ];
  assert.equal(cycleView(history).completeCount, 2);
  assert.equal(cycleView(history).ovulationDate, null);
  history[2].end = '2026-05-08';
  const completed = cycleView(history);
  assert.equal(completed.completeCount, 3);
  assert.equal(completed.nextDate, '2026-07-24');
  assert.equal(completed.ovulationDate, '2026-07-10');
  assert.deepEqual(completed.window, ['2026-07-05', '2026-07-11']);
});

test('symptom analysis uses recorded onset and period dates', () => {
  const { history } = cycleView([{ start: '2026-09-06', end: '2026-09-10' }]);
  const observation = (date, type, side) => ({ date, events: [{ type, side }] });
  const trends = symptomTrends([
    observation('2026-09-05', 'insomnia'), observation('2026-09-10', 'insomnia'),
    observation('2026-09-11', 'insomnia'), observation('2026-09-08', 'breast_tenderness'),
    observation('2026-09-21', 'ovulation_pain', 'left'), observation('2026-09-22', 'ovulation_pain'),
  ], history);
  assert.deepEqual(trends.beforePeriod, ['2026-09-05']);
  assert.deepEqual(trends.dayFiveSix, ['2026-09-10']);
  assert.deepEqual(trends.tenderness, [['2026-09-08', 3]]);
  assert.deepEqual(trends.ovulation, { left: 1, right: 0, both: 0, unknown: 1 });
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
