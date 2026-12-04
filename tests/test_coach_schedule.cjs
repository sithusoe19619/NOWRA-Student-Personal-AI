const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

process.env.TZ = 'America/New_York';
const source = readFileSync(resolve(__dirname, '../frontend/js/coach-schedule.js'), 'utf8');
const scheduler = vm.runInNewContext(source + '\nnowraCoachSchedule;', {Date});
const now = new Date('2030-01-07T10:00');
const window = {date: '2030-01-07', days: [1, 2], length: 7, from: '18:00', until: '20:00', budget: 30};
const activities = [{title: 'Sketch a network', minutes: 20}, {title: 'Explain DNS', minutes: 20}];

test('places ordered activities around busy time and daily study limits', () => {
  const events = [{date: window.date, time: '18:00', minutes: 30, study: false}];
  const draft = scheduler.draft(activities, window, events, now);
  assert.equal(draft.rows[0].time, '18:30');
  assert.equal(draft.rows[1].date, '2030-01-08');
  assert.equal(draft.remaining.length, 0);
  assert.equal(scheduler.canSave(draft.rows, window, events, now), true);
});

test('rechecks overlaps and study already booked for the day', () => {
  const draft = scheduler.draft(activities, window, [], now);
  const conflict = {date: window.date, time: '18:05', minutes: 25, study: false};
  const existingStudy = {date: window.date, time: '09:00', minutes: 20, study: true};
  assert.equal(scheduler.canSave(draft.rows, window, [conflict], now), false);
  assert.equal(scheduler.canSave(draft.rows, window, [existingStudy], now), false);
});

test('shows ordered work that cannot fit and rejects an invalid window', () => {
  const draft = scheduler.draft(activities, {...window, length: 1}, [], now);
  assert.equal(draft.rows.length, 1);
  assert.equal(draft.remaining[0].title, 'Explain DNS');
  assert.ok(scheduler.draft(activities, {...window, days: []}, [], now).error);
});

test('avoids daylight-saving gaps and elapsed times', () => {
  const transition = {...window, date: '2030-03-10', days: [0], length: 1, from: '02:00', until: '03:40'};
  const draft = scheduler.draft(activities, transition, [], new Date('2030-03-09T12:00'));
  assert.equal(draft.rows[0].time, '03:00');
  assert.equal(scheduler.canSave(draft.rows, transition, [], new Date('2030-03-10T03:10')), false);
});
