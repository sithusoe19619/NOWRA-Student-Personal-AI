const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

test('a newly created chat sends its first message without a redundant status request', async () => {
  const stored = new Map();
  const requests = [];
  const bodies = [];
  const permissionNotices = [];
  let sequence = 0;
  const runtime = vm.createContext({
    localStorage: {getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value)},
    nowraCoachSchedule: {dateKey: () => '2026-12-04', requestedTimes: () => []},
    AbortController, AbortSignal, setTimeout, clearTimeout,
    document: {createElement: () => ({}), querySelector: () => null},
    window: {confirm: notice => { permissionNotices.push(notice); return true; }},
    fetch: async (url, options) => {
      requests.push(url);
      assert.equal(url, '/api/coach');
      const body = JSON.parse(options.body);
      bodies.push(body);
      return {ok: true, json: async () => body.action === 'consent_options'
        ? {learningContext: {}, coachProtocol: 17}
        : {answer: 'Hello!', sources: [], origin: 'gemini'}};
    },
  });
  vm.runInContext(readFileSync(resolve(__dirname, '../frontend/js/coach-workspace.js'), 'utf8'), runtime);
  const coach = runtime.createNowraCoach({
    escape: String, refresh() {}, storageKey: 'profile', id: () => 'id-' + ++sequence,
    local: () => ({goal: 'Network Engineer', budget: 30, history: []}),
  });
  coach.click({hasAttribute: name => name === 'data-coach-new'});
  await new Promise(resolve => setImmediate(resolve));
  await coach.ask('Hello', 'concept');
  assert.deepEqual(requests, ['/api/coach', '/api/coach']);
  const chat = JSON.parse(stored.get('profile:coach-chats-v1')).chats[0];
  assert.equal(chat.consent, true);
  assert.equal(chat.cloudHistoryScope, 'chat');
  assert.equal(bodies[1].shareChatHistory, true);
  assert.equal(chat.history[1].m, 'Hello!');
  assert.match(permissionNotices[0], /personal information you type/);
  assert.match(permissionNotices[0], /recent conversation history/);
  assert.match(permissionNotices[0], /build study plans/);
  await coach.ask('My email is learner@example.org', 'concept');
  assert.equal(permissionNotices.length, 1);
  assert.equal(bodies[2].question, 'My email is learner@example.org');
  assert.equal(bodies[2].cloudConsent, true);
});

test('cloud plan details and personal messages remain available to follow-up requests', async () => {
  const saved = {
    selected: 'chat', chats: [{
      id: 'chat', consent: true, cloudHistoryScope: 'chat', goal: 'Network Engineer', learning: {},
      history: [
        {r: 'u', m: 'Plan my study; my email is learner@example.org', origin: 'gemini', delivery: 'complete'},
        {r: 'c', m: 'Practice networking.', origin: 'gemini', sharedLearningContext: true,
          studyActivities: [{title: 'Draw a network diagram', minutes: 15}]},
      ],
    }],
  };
  const stored = new Map([['profile:coach-chats-v1', JSON.stringify(saved)]]);
  let submitted;
  const runtime = vm.createContext({
    localStorage: {getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value)},
    nowraCoachSchedule: {dateKey: () => '2026-12-04', requestedTimes: () => []},
    AbortController, AbortSignal, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      if (url === '/api/ai-status') return {ok: true, json: async () => ({coachProtocol: 17})};
      submitted = JSON.parse(options.body);
      return {ok: true, json: async () => ({answer: 'Start by drawing the devices.', sources: [], origin: 'gemini'})};
    },
  });
  vm.runInContext(readFileSync(resolve(__dirname, '../frontend/js/coach-workspace.js'), 'utf8'), runtime);
  const coach = runtime.createNowraCoach({
    escape: String, refresh() {}, storageKey: 'profile', id: () => 'followup',
    local: () => ({goal: 'Network Engineer', budget: 30, history: []}),
  });
  await coach.ask('How do I do that?', 'concept');
  assert.equal(submitted.shareChatHistory, true);
  assert.equal(submitted.history[0].m, saved.chats[0].history[0].m);
  assert.match(submitted.history[1].m, /Suggested steps: Draw a network diagram \(15 min\)/);
});

test('Coach opens a saved conversation immediately after a page reload', () => {
  const saved = {
    selected: 'saved-chat',
    chats: [{
      id: 'saved-chat', goal: 'Network Engineer', consent: true, learning: {},
      history: [
        {r: 'u', m: 'Hello'},
        {r: 'c', m: 'How can I help?', origin: 'gemini', sources: []},
      ],
    }],
  };
  const stored = new Map([['profile:coach-chats-v1', JSON.stringify(saved)]]);
  const runtime = vm.createContext({
    localStorage: {getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value)},
    nowraCoachSchedule: {},
  });
  vm.runInContext(readFileSync(resolve(__dirname, '../frontend/js/coach-workspace.js'), 'utf8'), runtime);
  const coach = runtime.createNowraCoach({
    escape: String,
    storageKey: 'profile',
    local: () => ({goal: 'Network Engineer', budget: 30, history: []}),
    knownGoal: role => role,
  });

  const html = coach.view('concept', {concept: 'Learn'});
  assert.match(html, /How can I help\?/);
  assert.match(html, /id="chatform"/);
  assert.match(html, /Cloud replies allowed for this chat/);
  assert.equal(stored.get('profile:coach-chats-v1'), JSON.stringify(saved));
  assert.equal(vm.runInContext('typeof adopted', runtime), 'undefined');
});

test('a submitted message survives refresh before a reply and can be retried', async () => {
  const stored = new Map([['profile:coach-chats-v1', JSON.stringify({
    selected: 'chat', chats: [{id: 'chat', goal: 'Network Engineer', consent: true, learning: {}, history: []}],
  })]]);
  let blockedReply;
  let sequence = 0;
  function open(fetch) {
    const runtime = vm.createContext({
      localStorage: {getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value)},
      nowraCoachSchedule: {dateKey: () => '2026-12-04', requestedTimes: () => []},
      AbortController, AbortSignal, setTimeout, clearTimeout, fetch,
    });
    vm.runInContext(readFileSync(resolve(__dirname, '../frontend/js/coach-workspace.js'), 'utf8'), runtime);
    return runtime.createNowraCoach({
      escape: String, storageKey: 'profile', refresh() {}, id: () => 'message-' + ++sequence,
      local: () => ({goal: 'Network Engineer', budget: 30, history: []}),
      knownGoal: role => role,
    });
  }
  const first = open(async url => {
    if (url === '/api/ai-status') return {ok: true, json: async () => ({coachProtocol: 17})};
    return new Promise(resolve => { blockedReply = resolve; });
  });
  const pending = first.ask('Explain DNS', 'concept');
  await new Promise(resolve => setImmediate(resolve));
  let saved = JSON.parse(stored.get('profile:coach-chats-v1'));
  assert.equal(saved.chats[0].history[0].m, 'Explain DNS');
  assert.equal(saved.chats[0].history[0].delivery, 'pending');

  // Another tab added a chat while this request was in flight.
  saved.chats.push({id: 'other-chat', consent: false, goal: 'Network Engineer', history: []});
  stored.set('profile:coach-chats-v1', JSON.stringify(saved));
  const reloaded = open(async () => { throw new Error('Refresh must not call the model'); });
  const html = reloaded.view();
  assert.match(html, /Explain DNS/);
  assert.match(html, /Your message is saved/);
  assert.doesNotMatch(html, /data-coach-retry/);
  assert.match(html, />Explain DNS<\/textarea>/);
  blockedReply({ok: true, json: async () => ({answer: 'DNS resolves names.', sources: [], origin: 'gemini'})});
  await pending;
  saved = JSON.parse(stored.get('profile:coach-chats-v1'));
  assert.equal(saved.chats.length, 2);
  assert.equal(saved.chats[0].history.length, 2);
  assert.equal(saved.chats[0].history[0].delivery, 'complete');
  assert.equal(saved.chats[0].history[1].m, 'DNS resolves names.');
});
