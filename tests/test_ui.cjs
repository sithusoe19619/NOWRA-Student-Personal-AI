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
const navigation = ['Today', 'Learn', 'Chat with NOWRA', 'Plan', 'Practice'];
const pages = ['Today', 'Roadmap', 'Certs', 'Calendar', 'Openings', 'Practice', 'Profile', 'Goals', 'More',
  'Planner', 'Academic', 'Settings', 'Glory', 'Arena', 'Journey', 'Training', 'Discover', 'Decision',
  'Application', 'Adaptive', 'Resume', 'Portfolio', 'Partners', 'Careers', 'Growth', 'Community',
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
  let viewportWidth = options.width || 1280;
  Object.defineProperty(w, 'innerWidth', {get: () => viewportWidth});
  const mediaQueries = new Map();
  w.matchMedia = query => {
    if (!mediaQueries.has(query)) {
      const media = new w.EventTarget();
      Object.defineProperty(media, 'matches', {get: () => query === '(max-width: 1023px)' && viewportWidth < 1024});
      media.addListener = callback => media.addEventListener('change', callback);
      mediaQueries.set(query, media);
    }
    return mediaQueries.get(query);
  };
  if (options.visualViewport) {
    const viewport = new w.EventTarget();
    Object.assign(viewport, {height: w.innerHeight, offsetTop: 0, scale: 1});
    Object.defineProperty(w, 'visualViewport', {value: viewport});
  }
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
    resize(width) {
      const previous = new Map([...mediaQueries].map(([query, media]) => [query, media.matches]));
      viewportWidth = width;
      for (const [query, media] of mediaQueries) if (previous.get(query) !== media.matches) media.dispatchEvent(new w.Event('change'));
      w.dispatchEvent(new w.Event('resize'));
    },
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
    assert.equal(d.querySelector('.ai-quick').hidden, false);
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

test('phone, iPad, and desktop retain the same destinations and logo-only Coach button on every screen', () => {
  const destinations = ['Today', 'Journey', 'Coach', 'Calendar', 'Practice'];
  for (const width of [390, 768, 1024, 1440]) for (const page of pages) {
    const app = open(page, {width});
    const {d} = app;
    try {
      assert.deepEqual([...d.querySelectorAll('#nav > button')].map(button => button.dataset.a),
        destinations.map(destination => 'go:' + destination), page);
      const coach = d.querySelector('.ai-quick');
      assert.equal(coach.parentElement.id, 'nav');
      assert.equal(coach.hidden, false);
      assert.equal(d.querySelectorAll('.ai-quick').length, 1);
      assert.equal(coach.getAttribute('aria-label'), 'Chat with NOWRA');
      assert.equal(coach.querySelector('img').src, d.querySelector('.mobile-brand .nowra-logo').src);
      assert.equal(coach.getAttribute('aria-current'), page === 'Coach' ? 'page' : null);
      assert.equal(d.querySelector('#main .return-bar, #main .app-back'), null);
      assert.equal(app.errors.length, 0, page);
    } finally { app.close(); }
  }
});

test('Extra tools menu preserves unfinished input and supports focus and dismissal without a search field', async () => {
  const app = open('Profile', {width: 390});
  const {w, d} = app;
  try {
    const input = d.querySelector('#pform [name="first"]'); input.value = 'Unsubmitted edit';
    const menu = d.querySelector('#mobile-more-toggle'), drawer = d.querySelector('#mobile-more-drawer');
    drawer.getBoundingClientRect = () => ({left: 0, top: 0, right: 336, bottom: 844});
    menu.focus(); menu.click();
    assert.equal(drawer.open, true);
    assert.equal(menu.getAttribute('aria-expanded'), 'true');
    assert.equal(w.location.hash, '#Profile');
    assert.equal(d.querySelector('#pform [name="first"]'), input);
    assert.equal(input.value, 'Unsubmitted edit');
    assert.equal(app.state().firstName, 'Alex');
    assert.equal(d.body.classList.contains('nowra-menu-open'), true);
    assert.equal(d.activeElement, drawer.querySelector('[data-menu-close]'));
    const links = [...drawer.querySelectorAll('[data-a]')];
    assert.deepEqual(links.map(button => button.dataset.a), ['go:Academic', 'go:Discover', 'go:Resume', 'go:Portfolio', 'go:Focus']);
    assert.equal(drawer.querySelector('input[type="search"]'), null);
    const last = links.at(-1); last.focus();
    last.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Tab', bubbles: true, cancelable: true}));
    assert.equal(d.activeElement, drawer.querySelector('[data-menu-close]'));
    d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Tab', shiftKey: true, bubbles: true, cancelable: true}));
    assert.equal(d.activeElement, last);
    last.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    assert.equal(drawer.open, false);
    assert.equal(d.activeElement, menu);
    assert.equal(d.body.classList.contains('nowra-menu-open'), false);
    assert.equal(menu.getAttribute('aria-expanded'), 'false');
    assert.equal(input.value, 'Unsubmitted edit');
    menu.click(); drawer.querySelector('[data-menu-close]').click();
    assert.equal(drawer.open, false);
    menu.click(); drawer.dispatchEvent(new w.Event('cancel', {cancelable: true}));
    assert.equal(drawer.open, false);
    menu.click(); drawer.dispatchEvent(new w.MouseEvent('click', {clientX: 50, clientY: 100, bubbles: true}));
    assert.equal(drawer.open, true, 'clicking empty space inside the drawer keeps it open');
    drawer.dispatchEvent(new w.MouseEvent('click', {clientX: 390, clientY: 100, bubbles: true}));
    assert.equal(drawer.open, false);
    menu.click(); drawer.querySelector('[data-a="go:Focus"]').click();
    await tick();
    assert.equal(drawer.open, false);
    assert.equal(w.location.hash, '#Focus');
    assert.equal(d.activeElement, d.querySelector('#main h1'));
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('resizing preserves the shared layout, open menu, unfinished messages, and saved chat', async () => {
  const app = open('Coach', {width: 390});
  const {w, d} = app;
  try {
    const input = d.querySelector('#chatform textarea'); input.value = 'Keep this unfinished message';
    const chatBefore = w.localStorage.getItem('nowra-mobile-guest:coach-chats-v1');
    const coach = d.querySelector('.ai-quick');
    for(const width of [768,1024,1440,390]){
      app.resize(width);
      assert.equal(d.querySelector('#chatform textarea'), input);
      assert.equal(input.value, 'Keep this unfinished message');
      assert.equal(coach.parentElement.id, 'nav');
      assert.equal(coach.hidden, false);
      assert.deepEqual([...d.querySelectorAll('#nav button > span')].map(element => element.textContent), navigation);
      assert.equal(w.localStorage.getItem('nowra-mobile-guest:coach-chats-v1'), chatBefore);
    }
    coach.click();
    assert.equal(d.querySelector('#chatform textarea'), input);
    assert.equal(input.value, 'Keep this unfinished message');
    assert.equal(d.querySelector('#chat').textContent.includes('DNS resolves'), true);
    d.querySelector('#mobile-more-toggle').click();
    assert.equal(d.querySelector('#mobile-more-drawer').open, true);
    app.resize(1440); await tick();
    assert.equal(d.querySelector('#mobile-more-drawer').open, true);
    assert.equal(d.body.classList.contains('nowra-menu-open'), true);
    d.querySelector('[data-menu-close]').click();
    assert.equal(d.body.classList.contains('nowra-menu-open'), false);
    app.resize(390); app.resize(1024); app.resize(390);
    assert.equal(d.querySelectorAll('#nav > button').length, 5);
    assert.equal(d.querySelectorAll('.ai-quick').length, 1);
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('mobile keyboard viewport changes reserve space without resubmitting or replacing the composer', () => {
  const app = open('Coach', {width: 390, visualViewport: true});
  const {w, d} = app;
  try {
    const input = d.querySelector('#chatform textarea'); input.value = 'Unfinished message'; input.focus();
    let scrolled = false;
    input.getBoundingClientRect = () => ({bottom: 600});
    input.scrollIntoView = () => { scrolled = true; };
    w.visualViewport.height = w.innerHeight - 300;
    w.visualViewport.dispatchEvent(new w.Event('resize'));
    assert.equal(d.documentElement.style.getPropertyValue('--mobile-keyboard-offset'), '300px');
    assert.equal(scrolled, true);
    assert.equal(d.querySelector('#chatform textarea'), input);
    assert.equal(input.value, 'Unfinished message');
    w.visualViewport.scale = 2;
    w.visualViewport.dispatchEvent(new w.Event('resize'));
    assert.equal(d.documentElement.style.getPropertyValue('--mobile-keyboard-offset'), '0px', 'pinch zoom is not treated as a keyboard');
    w.visualViewport.scale = 1; w.visualViewport.height = w.innerHeight;
    w.visualViewport.dispatchEvent(new w.Event('resize'));
    assert.equal(d.documentElement.style.getPropertyValue('--mobile-keyboard-offset'), '0px');
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('Projects and Resume Generator are reachable from Extra tools', async () => {
  const app = open('Practice', {width: 390});
  const {w, d} = app;
  try {
    assert.deepEqual([...d.querySelectorAll('.ux-tabs [data-a]')].map(button => button.dataset.a), ['go:Practice', 'go:Arena']);
    for (const destination of ['Portfolio', 'Resume']) {
      d.querySelector('#mobile-more-toggle').click();
      const drawer = d.querySelector('#mobile-more-drawer');
      assert.equal(drawer.querySelector('h2').textContent, 'Extra tools');
      assert.deepEqual([...drawer.querySelectorAll('.a32-list > h2')].map(heading => heading.textContent),
        ['Career & education', 'Career preparation', 'Study support']);
      drawer.querySelector('[data-a="go:' + destination + '"]').click();
      await tick();
      assert.equal(w.location.hash, '#' + destination);
      assert.equal(d.querySelector('#main .ux-tabs'), null);
      assert.equal(d.querySelector('#mobile-more-toggle').classList.contains('on'), true);
    }
    app.resize(1280);
    d.querySelector('#mobile-more-toggle').click();
    assert.equal(d.querySelector('#mobile-more-drawer').open, true);
    assert.ok(d.querySelector('#mobile-more-drawer [data-a="go:Portfolio"]'));
    assert.equal(d.querySelector('#mobile-more-drawer [data-a="go:Interview"]'), null);
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('notifications remain available inside Profile and unread indicators clear when the inbox is read', () => {
  const app = open('Today', {width: 390});
  const {d} = app;
  try {
    assert.equal(d.querySelector('#aura-bell'), null);
    const unread = app.state().alerts.filter(alert => !alert.read).length;
    assert.ok(unread > 0, 'the fixture has a due reminder');
    assert.ok(d.querySelector('#topProfile .profile-alert-dot'));
    d.querySelector('#topProfile').click();
    const inbox = d.querySelector('#main [data-a="go:AuraNotifications"]');
    assert.equal(d.querySelector('#main > .w > .head').nextElementSibling, inbox.closest('.profile-notifications'));
    assert.equal(d.querySelectorAll('#main [data-a="go:AuraNotifications"]').length, 1);
    assert.match(inbox.textContent, new RegExp(unread + ' unread notification'));
    inbox.click();
    assert.equal(d.querySelector('#main').dataset.page, 'AuraNotifications');
    d.querySelector('#aura-read').click();
    assert.equal(app.state().alerts.filter(alert => !alert.read).length, 0);
    assert.equal(d.querySelector('#topProfile .profile-alert-dot'), null);
    d.querySelector('#topProfile').click();
    assert.match(d.querySelector('#main [data-a="go:AuraNotifications"]').textContent, /No unread notifications/);
    assert.equal(d.querySelector('#aura-bell'), null);
    assert.equal(app.errors.length, 0);
  } finally { app.close(); }
});

test('calendar opens a selected day and saves, edits, and deletes one plan', () => {
  const app = open('Calendar');
  try {
    const {d, w} = app;
    const date = '2026-12-05';
    const cell = () => d.querySelector(`[data-a="day:${date}"]`);
    cell().click();
    const dialog = d.querySelector('.calendar-day-dialog[open]');
    assert.match(dialog.textContent, /No plans scheduled/);
    dialog.querySelector('[data-add-day]').click();
    let form = dialog.querySelector('form');
    assert.equal(form.elements.date.value, date);
    form.elements.title.value = 'Study routing';
    form.requestSubmit();
    const original = app.state().events.find(item => item.date === date);
    assert.equal(original.source, 'planner');
    dialog.querySelector('[data-edit-day]').click();
    form = dialog.querySelector('form');
    form.elements.title.value = 'Study switching';
    form.requestSubmit();
    assert.equal(app.state().events.find(item => item.id === original.id).sequenceId, original.sequenceId);
    assert.match(dialog.textContent, /Study switching/);
    dialog.querySelector('[data-delete-day]').click();
    assert.equal(app.state().events.length, 2);
    w.confirm = () => true;
    dialog.querySelector('[data-delete-day]').click();
    assert.equal(app.state().events.length, 1);
    dialog.querySelector('[data-close-day]').click();
    assert.equal(d.activeElement, cell());
    assert.deepEqual(app.errors, []);
  } finally { app.close(); }
});

test('Resume Generator saves multiple jobs and includes only earned certifications', () => {
  const app = open('Resume');
  try {
    const {d} = app;
    let form = d.querySelector('#resume-form');
    assert.equal(form.elements.firstName.value, 'Alex');
    form.querySelector('[name="role"]').value = 'Support technician';
    form.querySelector('[data-resume-add]').click();
    form = d.querySelector('#resume-form');
    form.querySelectorAll('[name="role"]')[1].value = 'Network intern';
    app.w.eval(`s.certs = { 'Linux+': 'done', 'Network+': 'done' };
      conn().cert['Network+'] = {status: 'preparing'};
      conn().cert['Security+'] = {status: 'passed'};`);
    form.querySelector('[type="submit"]').click();
    assert.equal(d.querySelector('#resume-output').hidden, false);
    assert.equal(form.isConnected, true);
    const preview = d.querySelector('#resume-preview');
    assert.match(preview.textContent, /Alex Chen/);
    assert.match(preview.textContent, /Support technician/);
    assert.match(preview.textContent, /Network intern/);
    assert.deepEqual([...preview.querySelectorAll('section:last-child h4')].map(li => li.textContent), ['Linux+', 'Security+']);
    assert.equal(app.state().resume.experience.length, 2);
    assert.deepEqual(app.errors, []);
  } finally { app.close(); }
});

test('old Interview bookmarks fall back to Today while Calendar still shows interview appointments', () => {
  const app = open('Interview');
  try {
    assert.equal(app.w.location.hash, '#Today');
    app.w.eval(`s.events.push({id: 'appointment', title: 'Campus job interview',
      date: '2026-12-04', time: '19:00', minutes: 30, type: 'Interview'});
      page = 'Calendar'; render();`);
    app.d.querySelector('[data-a="day:2026-12-04"]').click();
    assert.match(app.d.querySelector('.calendar-day-dialog').textContent, /Campus job interview/);
    assert.equal(app.state().events.find(item => item.id === 'appointment').type, 'Interview');
    assert.deepEqual(app.errors, []);
  } finally { app.close(); }
});

test('resume preview preserves legacy drafts and formats structured CV fields after an actual button click', () => {
  const app = open('Resume');
  try {
    const {w, d} = app;
    w.eval(String.raw`s.resume = {firstName: 'Amanda', lastName: 'Williams',
      education: 'Existing education notes', experience: [{role: 'Intern',
      employer: 'Example Co', dates: 'Jan 2025 – Feb 2025', details: 'Built features\nTested changes'}]};
      render();`);
    let form = d.querySelector('#resume-form');
    assert.equal(form.elements.education.value, 'Existing education notes');
    form.elements.email.value = 'amanda@example.com';
    form.elements.phone.value = '555-0100';
    form.elements.summary.value = 'Junior technology professional.';
    form.elements.skills.value = 'Python\nSQL';
    const school = form.querySelector('[data-resume-school]');
    school.querySelector('[name="degree"]').value = 'BS Computer Science';
    school.querySelector('[name="school"]').value = 'Example University';
    school.querySelector('[name="start"]').value = '2022-08';
    school.querySelector('[name="end"]').value = '2026-08';
    form.querySelector('[type="submit"]').click();
    assert.equal(d.querySelector('#resume-output').hidden, false);
    assert.equal(form.isConnected, true);
    const preview = d.querySelector('#resume-preview');
    assert.deepEqual([...preview.querySelectorAll('h3')].map(heading => heading.textContent),
      ['Professional Summary', 'Work Experience', 'Education', 'Professional Skills']);
    assert.match(preview.textContent, /Jan 2025 – Feb 2025/);
    assert.match(preview.textContent, /Aug 2022 – Aug 2026/);
    assert.deepEqual([...preview.querySelectorAll('li')].map(item => item.textContent),
      ['Built features', 'Tested changes', 'Python', 'SQL']);
    w.eval('render()');
    form = d.querySelector('#resume-form');
    assert.equal(form.elements.email.value, 'amanda@example.com');
    assert.equal(form.querySelector('[name="degree"]').value, 'BS Computer Science');
    form.elements.firstName.value = ' ';
    form.querySelector('[type="submit"]').click();
    assert.match(form.querySelector('[role="alert"]').textContent, /Enter both/);
    assert.equal(d.querySelector('#resume-output').hidden, true);
    form.elements.firstName.value = 'Amanda';
    form.querySelector('[type="submit"]').click();
    assert.equal(d.querySelector('#resume-output').hidden, false);
    let printed = false;
    w.print = () => { printed = true; };
    d.querySelector('[data-resume-print]').click();
    assert.equal(printed, true);
    assert.deepEqual(app.errors, []);
  } finally { app.close(); }
});
