function createNowraCoach(app) {
  const {escape, refresh} = app;
  const schedule = nowraCoachSchedule;
  const weekdays = [1, 2, 3, 4, 5];
  const active = app.local;
  let availability = null;
  let preview = null;
  let pending = '';
  let controller = null;
  let waiting = false;
  let serverReady = false;
  let status = '';
  let failed = null;
  let adopted = null;
  let creating = false;
  const storageKey = app.storageKey + ':coach-chats-v1';
  function loadChats() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (Array.isArray(saved?.chats)) return saved;
    } catch {}
    // Earlier chats lack a per-conversation permission decision. Keep them readable.
    const groups = new Map();
    for (const message of active().history) {
      const key = message.thread || 'legacy';
      if (!groups.has(key)) groups.set(key, {id: app.id(), goal: message.goal || active().goal, consent: null, history: []});
      groups.get(key).history.push(message);
    }
    return {chats: Array.from(groups.values()), selected: null};
  }
  let saved = loadChats();

  function saveChats(next) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      saved = next;
      return true;
    } catch {
      status = 'NOWRA could not save this chat. Check browser storage and try again.';
      return false;
    }
  }

  function storedChats() {
    try {
      const latest = JSON.parse(localStorage.getItem(storageKey));
      if (Array.isArray(latest?.chats)) return latest;
    } catch {}
    return saved;
  }

  const selectedChat = () => saved.chats.find(chat => chat.id === saved.selected);
  const messages = () => selectedChat()?.history || [];
  const title = chat => (chat.history.find(message => message.r === 'u')?.m || (chat.consent === null ? 'Earlier chat' : 'New chat')).slice(0, 64);

  function updateChat(chat, changes) {
    const latest = storedChats();
    const existing = latest.chats.find(item => item.id === chat.id);
    if (!existing) return false;
    const updated = {...existing, ...changes};
    return saveChats({...latest, chats: [updated, ...latest.chats.filter(item => item.id !== chat.id)]});
  }

  function outboundHistory(chat) {
    return chat.history.filter(message => ['u', 'c'].includes(message.r) && (!message.delivery || message.delivery === 'complete'))
      .slice(-8).map(message => {
        const activities = message.studyActivities?.map(item => item.title + ' (' + item.minutes + ' min)');
        const milestones = message.careerDraft?.milestones.map(item => item.title);
        const details = activities || milestones;
        const steps = details?.length ? '\nSuggested steps: ' + details.join('; ') : '';
        return {
          r: message.r, m: (message.m + steps).slice(0, 1500), origin: message.origin,
          sharedLearningContext: message.sharedLearningContext,
        };
      });
  }

  function askCloudConsent(learning) {
    const fields = [
      learning?.goal && 'Career goal: ' + learning.goal,
      learning?.level && 'Skill level: ' + learning.level,
      learning?.dailyMinutes && 'Study time: ' + learning.dailyMinutes + ' minutes per day',
    ].filter(Boolean);
    const benefit = 'NOWRA can use cloud AI to answer your questions, personalize career guidance, and build study plans around the details you share.';
    const notice = 'Allowing cloud replies lets NOWRA send your messages, including personal information you type, and recent conversation history from this chat to an external AI service. This can include replies made on this device during a cloud outage, along with relevant learning excerpts. Your choice applies to this whole chat.';
    const personalization = 'NOWRA uses these learning details when relevant to tailor this chat to your goal, skill level, and study time. Allowing cloud replies also allows these details in relevant cloud requests.';
    const dialog = document.createElement('dialog');
    if (typeof dialog.showModal !== 'function') {
      const details = fields.length ? '\n\n' + personalization + '\n' + fields.join('\n') : '';
      const cloudConsent = window.confirm(benefit + '\n\n' + notice + details + '\n\nCancel to start a chat that stays on this device.');
      return Promise.resolve({cloudConsent});
    }
    dialog.className = 'coach-consent';
    dialog.setAttribute('aria-labelledby', 'coach-consent-title');
    dialog.setAttribute('aria-describedby', 'coach-consent-benefit coach-consent-notice');
    dialog.innerHTML = `<form method="dialog">
      <h2 id="coach-consent-title">Choose how this chat can answer</h2>
      <p id="coach-consent-benefit">${escape(benefit)}</p>
      <p id="coach-consent-notice">${escape(notice)}</p>
      ${fields.length ? `<p>${escape(personalization)}</p>
        <ul>${fields.map(field => `<li>${escape(field)}</li>`).join('')}</ul>` : ''}
      <div class="row">
        <button class="b g" value="cancel" type="submit">Cancel</button>
        <button class="b g" value="local" autofocus>Keep on this device</button>
        <button class="b" value="cloud">Allow cloud replies</button>
      </div>
    </form>`;
    document.body.append(dialog);
    return new Promise(resolve => {
      dialog.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        event.stopPropagation();
        dialog.close(event.submitter?.value || 'cancel');
      });
      dialog.addEventListener('close', () => {
        const cloudConsent = dialog.returnValue === 'cloud';
        const chosen = dialog.returnValue === 'cloud' || dialog.returnValue === 'local';
        dialog.remove();
        resolve(chosen ? {cloudConsent} : null);
      }, {once: true});
      dialog.showModal();
    });
  }

  async function sendQuestion(body, signal, waitingMessage) {
    waiting = true;
    status = waitingMessage;
    refresh();
    const slowReply = setTimeout(() => {
      status = 'Still waiting for a reply. You can stop waiting and retry.';
      refresh();
    }, 8000);
    try {
      const response = await fetch('/api/coach', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(170000)]),
      });
      return {ok: response.ok, reply: await response.json()};
    } finally {
      clearTimeout(slowReply);
      waiting = false;
    }
  }

  async function newChat() {
    if (pending || creating) return;
    creating = true;
    status = '';
    refresh();
    try {
      const state = active();
      const response = await fetch('/api/coach', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({action: 'consent_options', career: state.goal, experience: state.level, dailyMinutes: state.budget}),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error();
      const {learningContext, coachProtocol} = await response.json();
      if (!learningContext) {
        status = 'Restart NOWRA to enable saved chats.';
        return;
      }
      serverReady = coachProtocol === 9;
      const choice = await askCloudConsent(learningContext);
      if (!choice) return;
      const chat = {
        id: app.id(), goal: state.goal, consent: choice.cloudConsent,
        learning: learningContext, history: [], cloudHistoryScope: 'chat',
      };
      if (saveChats({chats: [chat, ...storedChats().chats], selected: chat.id})) clearDrafts();
    } catch {
      status = 'NOWRA could not start a chat. Check the server and try again.';
    } finally {
      creating = false;
      refresh();
      document.querySelector('#chatform textarea')?.focus();
    }
  }

  function clearDrafts() {
    availability = preview = failed = adopted = null;
    status = '';
  }

  async function ask(question, mode, retryId = null) {
    saved = storedChats();
    const chat = selectedChat();
    if (pending || creating || !chat || typeof chat.consent !== 'boolean' || !question.trim()) return;
    const state = active();
    const body = {
      question, mode, history: outboundHistory(chat), today: schedule.dateKey(new Date()),
      career: chat.goal, experience: state.level, dailyMinutes: state.budget,
      unfinishedTopics: chat.goal === state.goal ? state.unfinishedTopics : [],
      completedTopics: chat.goal === state.goal ? state.completedTopics : [],
      cloudConsent: chat.consent,
      shareChatHistory: chat.cloudHistoryScope === 'chat',
      approvedLearningContext: chat.learning,
      shareLearningContext: Object.keys(chat.learning || {}).length > 0,
    };
    const messageId = retryId || app.id();
    const next = retryId
      ? chat.history.map(message => message.id === retryId ? {...message, delivery: 'pending'} : message)
      : [...chat.history, {id: messageId, r: 'u', m: question, mode, delivery: 'pending'}];
    if (!updateChat(chat, {history: next})) {
      refresh();
      return;
    }

    pending = question;
    const request = new AbortController();
    controller = request;
    failed = null;
    try {
      if (!serverReady) {
        status = 'Checking the NOWRA server…';
        refresh();
        const response = await fetch('/api/ai-status', {
          cache: 'no-store', signal: AbortSignal.any([request.signal, AbortSignal.timeout(5000)]),
        });
        if (!response.ok) throw new Error('Unable to check the NOWRA server.');
        if ((await response.json()).coachProtocol !== 9) {
          status = 'NOWRA is running an older Coach. Restart NOWRA, then retry.';
          failed = {question, mode, messageId};
          return;
        }
        serverReady = true;
      }
      const {ok, reply} = await sendQuestion(body, request.signal, 'Waiting for Coach…');
      if (!ok || typeof reply.answer !== 'string') {
        status = typeof reply.error === 'string' ? reply.error : 'The Coach could not read the response.';
        failed = {question, mode, messageId};
        return;
      }

      const context = {origin: reply.origin, sharedLearningContext: reply.sharedLearningContext};
      const latestChat = storedChats().chats.find(entry => entry.id === chat.id) || chat;
      const next = [...latestChat.history.map(message => message.id === messageId
        ? {...message, ...context, delivery: 'complete'} : message),
        {
          r: 'c', id: app.id(), m: reply.answer, ...context, sources: reply.sources,
          careerDraft: reply.careerDraft, studyActivities: reply.studyActivities,
        },
      ];
      if (!updateChat(chat, {history: next})) {
        status = 'The Coach conversation could not be saved.';
        failed = {question, mode, messageId};
        return;
      }
      if (reply.studyActivities?.length) {
        availability = studyDefaults(state, question);
        preview = null;
      }
      status = reply.fallback === 'gemini_unavailable' ? 'Cloud AI was unavailable. Answered on this device.' : '';
    } catch (error) {
      status = request.signal.aborted ? 'Stopped waiting. You can retry.'
        : error.name === 'TimeoutError' ? 'The Coach took too long to reply. You can retry.'
        : 'The Coach could not connect. Try again.';
      failed = {question, mode, messageId};
    } finally {
      if (failed) {
        const latestChat = storedChats().chats.find(entry => entry.id === chat.id);
        if (latestChat) updateChat(chat, {
          history: latestChat.history.map(message => message.id === messageId ? {...message, delivery: 'failed'} : message),
        });
      }
      pending = '';
      controller = null;
      refresh();
    }
  }

  function studyDefaults(state, question) {
    const prefs = app.planner();
    const minutes = question.match(/\b(\d{1,3})\s*(?:minutes?|mins?)\b/i);
    const days = /\bweeknights?\b|\bweekdays?\b/i.test(question) ? weekdays
      : /\bweekends?\b/i.test(question) ? [0, 6]
      : /\bevery day\b|\bdaily\b/i.test(question) ? [0, 1, 2, 3, 4, 5, 6]
      : prefs.days?.split(',').map(Number) || [];
    const budget = Math.max(5, Math.min(minutes ? Number(minutes[1]) : Number(state.budget) || 60, 240));
    const preferred = schedule.clockMinutes(prefs.time);
    return {
      date: schedule.dateKey(new Date()), length: 7, days, budget, from: prefs.time || '',
      until: Number.isFinite(preferred) ? schedule.clock(Math.min(1439, preferred + budget)) : '',
    };
  }

  function latest(property) {
    return messages().slice().reverse().find(message => message[property]?.length || message[property]?.role);
  }

  function careerDraft() {
    return latest('careerDraft')?.careerDraft || (adopted?.goal === active().goal ? adopted.draft : null);
  }

  function draftCareer() {
    const draft = careerDraft();
    if (!draft) return '';
    const target = app.knownGoal(draft.role);
    return `<section class="card coach-section"><h2>Career draft · ${escape(draft.role)}</h2>
      ${draft.assumptions.length ? `<ul>${draft.assumptions.map(item => `<li>${escape(item)}</li>`).join('')}</ul>` : ''}
      <ol class="coach-milestones">${draft.milestones.map((step, index) => `<li>
        <strong>${escape(step.title)}</strong>${step.details ? `<p>${escape(step.details)}</p>` : ''}
        ${step.project ? `<p>Practice project · ${escape(step.project)}</p>` : ''}
        <button type="button" class="b g" data-coach-milestone="${index}" ${pending ? 'disabled' : ''}>Plan study for this milestone</button>
      </li>`).join('')}</ol>
      ${target && target !== active().goal ? `<button type="button" class="b" data-coach-adopt ${pending ? 'disabled' : ''}>Use this goal</button>` : ''}
    </section>`;
  }

  function eventRows(rows) {
    return rows.map(row => `<div class="ai-plan-row"><strong>${escape(row.title)}</strong>
      <small>${escape(row.date)} · ${escape(row.time)} · ${row.minutes} min</small></div>`).join('');
  }

  function draftStudy() {
    const answer = latest('studyActivities');
    if (!answer) return '';
    const window = availability || studyDefaults(active(), '');
    const draft = preview?.answerId === answer.id ? preview : null;
    return `<section class="card coach-section"><h2>Study activities</h2>
      <ol>${answer.studyActivities.map(item => `<li>${escape(item.title)} · ${item.minutes} min</li>`).join('')}</ol>
      <form id="coach-availability" class="f2">
        <label>Start date<input name="start" type="date" required min="${schedule.dateKey(new Date())}" value="${escape(window.date)}"></label>
        <label>Days to plan<input name="length" type="number" min="1" max="28" required value="${window.length}"></label>
        <label>Available from<input name="from" type="time" required value="${escape(window.from)}"></label>
        <label>Available until<input name="until" type="time" required value="${escape(window.until)}"></label>
        <label>Daily study minutes<input name="budget" type="number" min="5" max="240" required value="${window.budget}"></label>
        <fieldset class="w2 coach-days"><legend>Study days</legend>
          ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, index) =>
            `<label><input name="day" type="checkbox" value="${index}" ${window.days.includes(index) ? 'checked' : ''}>${day}</label>`).join('')}
        </fieldset>
        <div class="w2"><button type="submit" class="b" ${pending ? 'disabled' : ''}>Preview schedule</button></div>
      </form>
      ${draft ? `<div class="coach-preview"><h3>Calendar preview</h3>
        ${eventRows(draft.rows)}
        ${draft.remaining.length ? `<p>Couldn’t fit in this window</p><ul>${draft.remaining.map(item => `<li>${escape(item.title)}</li>`).join('')}</ul>` : ''}
        ${draft.rows.length ? `<button type="button" class="b" data-coach-save ${pending ? 'disabled' : ''}>Add to calendar</button>` : ''}
      </div>` : ''}
    </section>`;
  }

  function view() {
    const state = active();
    const chat = selectedChat();
    const last = chat?.history.at(-1);
    const interrupted = !pending && last?.r === 'u' && ['pending', 'failed'].includes(last.delivery);
    const transcript = messages().map(message => `<div class="m ${message.r === 'u' ? 'u' : 'c'}"><div class="coach-message">${escape(message.m)}</div>${
      message.sources?.length ? `<ul class="coach-sources">${message.sources.filter(source =>
        typeof source.url === 'string' && /^https:\/\//i.test(source.url)).map(source =>
          `<li><a href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">${escape(source.title)}</a> · ${escape(source.publisher)}</li>`).join('')}</ul>` : ''
    }</div>`).join('');
    return `<div class="head"><div><h1>AI Coach</h1><p>${escape(chat?.goal || state.goal)} · ${escape(state.budget)} min/day</p></div>
      <button type="button" class="b g" data-coach-new ${pending || creating ? 'disabled' : ''}><svg class="ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>New chat</button></div>
      <div class="coach-layout"><section class="card coach-history" aria-labelledby="coach-history-title"><h2 id="coach-history-title">Chat history</h2>
        ${saved.chats.map(entry => `<button type="button" class="b g" data-coach-open="${escape(entry.id)}" aria-current="${entry.id === chat?.id ? 'true' : 'false'}" ${pending || creating ? 'disabled' : ''}>${escape(title(entry))}</button>`).join('') || '<p>Saved chats will appear here.</p>'}
      </section><div class="coach-content">
      ${!chat ? `<section class="card coach-empty"><h2>Start a conversation</h2><p>Choose New chat to ask a question, explore a career, or plan your study time.</p>${status ? `<p role="status">${escape(status)}</p>` : ''}</section>` : `
      <section class="card ai-workspace">
        <p><small>${chat.consent === null ? 'Earlier chat · Read only' : chat.consent ? 'Cloud replies allowed for this chat' : 'This chat stays on this device'}</small></p>
        <div class="chat" id="chat" aria-live="polite">
          ${transcript || '<p>Ask what to learn next, explore a career, or draft a study plan.</p>'}
        </div>
        ${status ? `<p class="ai-status" role="status">${escape(status)}</p>` : ''}
        ${waiting ? '<button type="button" class="b g" data-coach-stop>Stop waiting</button>' : ''}
        ${interrupted && !status ? '<p role="status">Your message is saved. Retry to get a reply.</p>' : ''}
        ${failed || interrupted ? '<button type="button" class="b g" data-coach-retry>Retry last message</button>' : ''}
        ${chat.consent === null ? '' : `<form id="chatform" class="ai-compose">
          <textarea name="m" required maxlength="2000" rows="2" placeholder="Message NOWRA" aria-label="Message NOWRA"></textarea>
          <button type="submit" class="b" ${pending ? 'disabled' : ''}>Send</button>
        </form>`}
      </section>${chat.consent === null ? '' : draftCareer() + draftStudy()}`}</div></div>`;
  }

  function editAvailability(form) {
    const answer = latest('studyActivities');
    if (!answer) return;
    availability = readAvailability(form);
    const state = active();
    const result = schedule.draft(answer.studyActivities, availability, state.events);
    preview = result.error ? null : {...result, answerId: answer.id, goal: state.goal, window: availability};
    status = result.error || (result.rows.length ? '' : 'Choose a wider window or ask the Coach for shorter activities.');
    refresh();
    document.querySelector('.coach-preview')?.scrollIntoView({block: 'nearest'});
  }

  function readAvailability(form) {
    const fields = new FormData(form);
    return {
      date: String(fields.get('start')), length: Number(fields.get('length')), budget: Number(fields.get('budget')),
      from: String(fields.get('from')), until: String(fields.get('until')), days: fields.getAll('day').map(Number),
    };
  }

  function savePreview() {
    if (!preview) return;
    const state = active();
    if (!app.calendarCurrent()) {
      app.toast('The calendar changed in another tab. Reload NOWRA and preview again.');
      return;
    }
    const form = document.querySelector('#coach-availability');
    const currentWindow = form ? readAvailability(form) : availability;
    if (preview.goal !== state.goal || selectedChat()?.goal !== state.goal
      || JSON.stringify(preview.window) !== JSON.stringify(currentWindow)
      || !schedule.canSave(preview.rows, preview.window, state.events)) {
      availability = currentWindow;
      preview = null;
      status = 'The goal or availability changed. Generate a new preview.';
      refresh();
      return;
    }

    const rows = preview.rows;
    if (app.saveCalendar(rows)) {
      preview = null;
      status = rows.length + (rows.length === 1 ? ' session added.' : ' sessions added.');
      app.toast(status);
      refresh();
    }
  }

  function click(button) {
    if (button.hasAttribute('data-coach-stop')) {
      controller?.abort();
      return;
    }
    if (pending || creating) return;
    if (button.hasAttribute('data-coach-new')) {
      newChat();
    } else if (button.dataset.coachOpen) {
      if (saveChats({...storedChats(), selected: button.dataset.coachOpen})) clearDrafts();
      refresh();
    } else if (button.hasAttribute('data-coach-retry')) {
      const last = selectedChat()?.history.at(-1);
      const retry = failed || (last?.r === 'u' && last.delivery !== 'complete'
        ? {question: last.m, mode: last.mode || 'concept', messageId: last.id} : null);
      if (retry) ask(retry.question, retry.mode, retry.messageId);
    } else if (button.hasAttribute('data-coach-save')) {
      savePreview();
    } else if (button.hasAttribute('data-coach-adopt')) {
      const draft = careerDraft();
      const target = app.knownGoal(draft?.role || '');
      if (!target) return;
      if (!app.useGoal(target)) return;
      updateChat(selectedChat(), {goal: target});
      adopted = {goal: target, draft};
      availability = preview = failed = null;
      status = 'Active goal updated.';
      refresh();
    } else if (button.hasAttribute('data-coach-milestone')) {
      const draft = careerDraft();
      const step = draft?.milestones[Number(button.dataset.coachMilestone)];
      if (step) ask(`Create a study plan for the ${draft.role} milestone “${step.title}”. ${step.project}`, 'plan');
    }
  }

  return {view, ask, click, editAvailability};
}
