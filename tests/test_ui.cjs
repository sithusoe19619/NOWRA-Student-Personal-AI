const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'frontend/index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="\/assets\/([^"]+)"/g)].map(match => ({
  name: match[1], code: readFileSync(resolve(root, 'frontend', match[1]), 'utf8'),
}));
const styles = [...html.matchAll(/href="\/assets\/(css\/[^"]+)"/g)].map(match => ({
  name: match[1], code: readFileSync(resolve(root, 'frontend', match[1]), 'utf8'),
}));
const navigation = ['Today', 'Learn', 'Plan', 'Practice', 'More'];
const pages = ['Today', 'Roadmap', 'Certs', 'Calendar', 'Openings', 'Practice', 'Profile', 'Goals', 'More',
  'Planner', 'Academic', 'Settings', 'Glory', 'Arena', 'Journey', 'Training', 'Discover', 'Decision',
  'Application', 'Adaptive', 'Interview', 'Portfolio', 'Partners', 'Careers', 'Growth', 'Community',
  'Focus', 'AcademicOriginal', 'DiscoverOriginal', 'Mentor', 'MentorExam', 'Knowledge', 'SkillQuiz',
  'LearningDetails', 'Coach', 'PlanManager', 'AuraPreferences', 'AuraNotifications', 'StudyLibrary',
  'CareerPathways', 'AllRoadmaps', 'AutoPlan'];
const aliases = {Goals: 'Journey', Training: 'Practice', Adaptive: 'Calendar', LearningDetails: 'Roadmap'};
const fixedTime = Date.parse('2026-12-04T18:00:00Z');
const tick = () => new Promise(resolve => setImmediate(resolve));

function open(page = 'Today', options = {}) {
  const dom = new JSDOM(html, {url: 'http://127.0.0.1:8000/#' + page, runScripts: 'outside-only', pretendToBeVisual: true});
  const w = dom.window, d = w.document, errors = [], observers = [], intervals = new Map();
  if (options.fakeTimers) {
    let intervalId = 0;
    w.setInterval = (callback, delay) => { intervals.set(++intervalId, {callback, delay}); return intervalId; };
    w.clearInterval = id => intervals.delete(id);
  }
  const NativeDate = w.Date;
  w.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [fixedTime])); }
    static now() { return fixedTime; }
  };
  const NativeObserver = w.MutationObserver;
  w.MutationObserver = class extends NativeObserver {
    constructor(callback) { super(callback); observers.push(this); }
  };
  w.matchMedia = () => ({matches: false, addEventListener() {}, addListener() {}});
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.HTMLDialogElement.prototype.showModal = function() { this.setAttribute('open', ''); };
  w.HTMLDialogElement.prototype.close = function(value = '') {
    this.returnValue = value; this.removeAttribute('open'); this.dispatchEvent(new w.Event('close'));
  };
  w.confirm = () => false;
  w.prompt = () => 'Edited task';
  w.fetch = options.fetch || (() => new Promise(() => {}));
  w.addEventListener('error', event => errors.push(event.error || event.message));
  w.localStorage.setItem('nowra-mobile-guest', JSON.stringify({
    theme: options.theme || 'light', v: 10, name: 'Alex Chen', firstName: 'Alex', lastName: 'Chen',
    goal: 'System Engineer', preferences: {fontSize: options.fontSize || '16', font: 'modern'},
    tasks: [{id: 'task', t: 'Practice networking', d: false}],
    events: [{id: 'session', title: 'Practice Python loops', date: '2026-12-04', time: '18:00',
      minutes: 30, type: 'Study session', source: 'planner', sequenceId: 'sequence', planName: 'Foundations', goal: 'System Engineer'}],
    tp: {}, completed: {},
  }));
  w.localStorage.setItem('nowra-mobile-guest:coach-chats-v1', JSON.stringify({selected: 'chat', chats: options.chats || [{
    id: 'chat', goal: 'System Engineer', consent: true, cloudHistoryScope: 'chat', learning: {},
    history: [{r: 'u', m: 'Explain DNS', origin: 'gemini'},
      {r: 'c', m: 'DNS resolves domain names to IP addresses.', origin: 'gemini', sources: []}],
  }]}));
  if (options.css) for (const stylesheet of styles) {
    const style = d.createElement('style'); style.textContent = stylesheet.code; d.head.append(style);
  }
  for (const script of scripts) new vm.Script(script.code, {filename: script.name}).runInContext(dom.getInternalVMContext());
  return {w, d, errors,
    intervals,
    state: () => JSON.parse(w.localStorage.getItem('nowra-mobile-guest')),
    close() { observers.forEach(observer => observer.disconnect()); dom.window.close(); },
  };
}

// These assert existing user-facing behavior, not pixel values or CSS implementation details.
test('all 42 existing screens and aliases retain navigation, page restoration, and both themes', () => {
  for (const theme of ['light', 'dark']) for (const page of pages) {
    const app = open(page, {theme});
    try {
      assert.equal(app.d.querySelector('#main').dataset.page, aliases[page] || page, page);
      assert.equal(app.w.location.hash, '#' + (aliases[page] || page));
      assert.equal(app.d.documentElement.dataset.theme, theme);
      assert.deepEqual([...app.d.querySelectorAll('#nav button > span')].map(element => element.textContent), navigation);
      assert.ok(app.d.querySelector('#main h1, #main h2'), page + ' must retain its heading');
      assert.equal(app.errors.length, 0, page);
    } finally { app.close(); }
  }
});

test('existing task creation, completion, selection-first deletion, and undo still work', () => {
  const app = open('Today', {css: true});
  const {w, d} = app;
  try {
    const form = d.querySelector('#taskform');
    form.elements.t.value = 'Read a Linux chapter';
    form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    const added = app.state().tasks.find(task => task.t === 'Read a Linux chapter');
    assert.ok(added);
    d.querySelector('[data-clean-toggle="' + added.id + '"]').click();
    assert.equal(app.state().tasks.find(task => task.id === added.id).d, true);
    d.querySelector('[data-a33="task"]').click();
    const dialog = d.querySelector('dialog[open]');
    assert.ok(dialog);
    const checkbox = dialog.querySelector('[data-index="0"]');
    checkbox.checked = true;
    checkbox.dispatchEvent(new w.Event('change', {bubbles: true}));
    const remove = dialog.querySelector('[data-confirm]');
    assert.equal(remove.hidden, false);
    remove.click();
    assert.equal(remove.textContent, 'Confirm deletion');
    assert.equal(app.state().tasks.length, 2, 'reviewing deletion must not delete anything');
    remove.click();
    assert.equal(app.state().tasks.length, 1);
    d.querySelector('#a34-undo').click();
    assert.equal(app.state().tasks.length, 2);
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('saved-plan selection preserves contextual action visibility and completion behavior', () => {
  const app = open('PlanManager', {css: true});
  const {w, d} = app;
  try {
    assert.equal(d.querySelector('[data-a35-action="done"]').hidden, true);
    const selected = d.querySelector('[data-a35-select]');
    selected.checked = true;
    selected.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.ok(d.querySelector('.w').classList.contains('a11-selecting'));
    assert.equal(d.querySelector('[data-a35-add]').hidden, true);
    const rowActions = d.querySelector('.a35-session > .row');
    assert.equal(w.getComputedStyle(rowActions).display, 'none');
    const complete = d.querySelector('[data-a35-action="done"]');
    assert.equal(complete.hidden, false);
    assert.equal(complete.disabled, false);
    complete.click();
    assert.equal(app.state().events[0].done, true);
    assert.equal(d.querySelector('[data-a35-add]').hidden, false);
    assert.match(d.querySelector('.a35-progress').textContent, /100%/);
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('manual plan creation retains its existing dialog, validation fields, and calendar save', () => {
  const app = open('Planner');
  const {w, d} = app;
  try {
    d.querySelector('[data-a35-add="new"]').click();
    const dialog = d.querySelector('dialog[open]'), form = dialog.querySelector('form');
    form.elements.plan.value = 'Linux practice';
    form.elements.title.value = 'Practice file navigation';
    form.elements.date.value = '2026-12-05';
    form.elements.time.value = '18:00';
    form.elements.minutes.value = '30';
    form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    const saved = app.state().events.find(event => event.title === 'Practice file navigation');
    assert.equal(saved.minutes, 30);
    assert.equal(saved.date, '2026-12-05');
    assert.equal(d.querySelector('#main').dataset.page, 'PlanManager');
    assert.equal(d.querySelector('dialog[open]'), null);
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('automatic planning still requires preview and explicit approval before saving', () => {
  const app = open('AutoPlan');
  const {w, d} = app;
  try {
    const count = app.state().events.length;
    const form = d.querySelector('#a30-form');
    form.elements.date.value = '2026-12-05';
    form.elements.time.value = '19:00';
    form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    assert.equal(app.state().events.length, count);
    assert.ok(d.querySelector('#a30-apply'));
    d.querySelector('#a30-apply').click();
    assert.ok(app.state().events.length > count);
    assert.equal(d.querySelector('#main').dataset.page, 'PlanManager');
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('quiz countdown, answering, and leaving the quiz keep their existing lifecycle', () => {
  const app = open('Arena', {fakeTimers: true, css: true});
  const {d} = app;
  try {
    d.querySelector('#arenaStart').click();
    assert.equal(d.querySelector('#a101-clock').textContent, '3');
    const countdown = [...app.intervals.values()].at(-1);
    assert.equal(countdown.delay, 1000);
    countdown.callback(); countdown.callback(); countdown.callback();
    assert.equal(d.querySelectorAll('[data-arena-answer]').length, 4);
    assert.match(d.querySelector('#main').textContent, /Question 1/);
    d.querySelector('[data-arena-answer]').click();
    assert.match(d.querySelector('#main').textContent, /Question 2/);
    d.querySelector('#nav [data-a="go:Today"]').click();
    assert.equal(d.querySelector('#main').dataset.page, 'Today');
    assert.equal(d.querySelector('#arenaClock'), null);
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('appearance preferences and selected-page restoration preserve the existing storage format', () => {
  const app = open('Settings', {css: true});
  const {w, d} = app;
  try {
    const theme = d.querySelector('#theme-setting'); theme.value = 'dark';
    theme.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.equal(app.state().theme, 'dark');
    assert.equal(d.documentElement.dataset.theme, 'dark');
    const font = d.querySelector('#size-setting');
    assert.ok(font);
    font.value = '20'; font.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.equal(d.documentElement.style.getPropertyValue('--reading-size'), '20px');
    assert.equal(w.location.hash, '#Settings');
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('Coach remains reachable and Enter submits the same message using the saved chat permission', async () => {
  const sent = [];
  const app = open('Today', {fetch: async (url, options) => {
    if (url === '/api/ai-status') return {ok: true, json: async () => ({coachProtocol: 9})};
    if (url === '/api/coach') {
      sent.push(JSON.parse(options.body));
      return {ok: true, json: async () => ({answer: 'You can start with networking fundamentals.', origin: 'gemini', sources: []})};
    }
    return new Promise(() => {});
  }});
  const {w, d} = app;
  try {
    d.querySelector('.ai-quick').click();
    assert.equal(d.querySelector('#main').dataset.page, 'Coach');
    assert.equal(d.querySelector('.ai-quick').hidden, true);
    const input = d.querySelector('#chatform textarea'); input.value = 'What should I learn next?';
    input.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Enter', shiftKey: true, bubbles: true, cancelable: true}));
    assert.equal(sent.length, 0);
    input.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await tick(); await tick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].question, 'What should I learn next?');
    assert.equal(sent[0].cloudConsent, true);
    assert.match(d.querySelector('#chat').textContent, /networking fundamentals/);
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('AI study activities still require schedule preview and approval before calendar saving', async () => {
  const app = open('Coach', {fetch: async url => {
    if (url === '/api/ai-status') return {ok: true, json: async () => ({coachProtocol: 9})};
    if (url === '/api/coach') return {ok: true, json: async () => ({
      answer: 'Practice Python with this short activity.', origin: 'gemini', sources: [],
      studyActivities: [{title: 'Write a Python loop', minutes: 15, sourceIds: []}],
    })};
    return new Promise(() => {});
  }});
  const {w, d} = app;
  try {
    const count = app.state().events.length;
    const form = d.querySelector('#chatform');
    form.elements.m.value = 'Create a Python study plan';
    form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    await tick(); await tick();
    assert.equal(app.state().events.length, count);
    const availability = d.querySelector('#coach-availability');
    assert.ok(availability);
    assert.equal(d.querySelector('[data-coach-save]'), null);
    availability.elements.start.value = '2026-12-05';
    availability.elements.from.value = '19:00';
    availability.elements.until.value = '20:00';
    availability.querySelectorAll('[name="day"]').forEach(input => { input.checked = true; });
    availability.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    assert.equal(app.state().events.length, count);
    assert.ok(d.querySelector('[data-coach-save]'));
    d.querySelector('[data-coach-save]').click();
    assert.equal(app.state().events.length, count + 1);
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});
