const nowraCoachSchedule = (() => {
  const minute = 60000;
  const clock = value => String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
  const dateKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');

  function clockMinutes(value) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
    const [hours, minutes] = value.split(':').map(Number);
    return hours * 60 + minutes;
  }

  function dayAt(date, offset) {
    const day = new Date(date + 'T12:00:00');
    day.setDate(day.getDate() + offset);
    return day;
  }

  function interval(event) {
    const start = Date.parse(event.date + 'T' + event.time);
    const duration = Number(event.minutes) || 60;
    return {start, end: start + duration * minute, study: event.study};
  }

  function openDays(window) {
    return Array.from({length: window.length}, (_, index) => dayAt(window.date, index))
      .filter(day => window.days.includes(day.getDay())).map(dateKey);
  }

  function validWindow(window, now) {
    return /^\d{4}-\d{2}-\d{2}$/.test(window.date) && dateKey(dayAt(window.date, 0)) === window.date
      && window.date >= dateKey(now) && Number.isInteger(window.length) && window.length >= 1 && window.length <= 28
      && window.days.some(day => Number.isInteger(day) && day >= 0 && day <= 6)
      && clockMinutes(window.until) > clockMinutes(window.from)
      && Number.isInteger(window.budget) && window.budget >= 5 && window.budget <= 240;
  }

  function fits(row, window, occupied, now) {
    const startMinute = clockMinutes(row.time);
    const duration = row.minutes;
    if (!Number.isInteger(duration) || duration < 5 || duration > window.budget || !Number.isFinite(startMinute)
      || startMinute < clockMinutes(window.from) || startMinute + duration > clockMinutes(window.until)) return false;
    const {start, end} = interval(row);
    if (start < now.valueOf() || !Number.isFinite(start)) return false;
    // Skip nonexistent wall-clock times and sessions spanning a daylight-saving jump.
    const actualStart = new Date(start);
    const actualEnd = new Date(end);
    if (actualStart.getHours() * 60 + actualStart.getMinutes() !== startMinute
      || actualEnd.getHours() * 60 + actualEnd.getMinutes() !== startMinute + duration) return false;
    const dayStart = Date.parse(row.date + 'T00:00');
    const dayEnd = Date.parse(dateKey(dayAt(row.date, 1)) + 'T00:00');
    const used = occupied.filter(event => event.study)
      .reduce((total, event) => total + Math.max(0, Math.min(event.end, dayEnd) - Math.max(event.start, dayStart)) / minute, 0);
    return used + duration <= window.budget
      && !occupied.some(event => start < event.end && event.start < end);
  }

  function draft(activities, window, events, now = new Date()) {
    if (!validWindow(window, now)) return {error: 'Choose a future date, study days, and a same-day window.', rows: [], remaining: activities};
    const dates = openDays(window);
    const occupied = events.map(interval).filter(event => Number.isFinite(event.start));
    const rows = [];
    let earliest = now.valueOf();

    for (const activity of activities.slice(0, 7)) {
      let selected;
      for (const date of dates) {
        const latest = clockMinutes(window.until) - activity.minutes;
        for (let start = clockMinutes(window.from); start <= latest; start++) {
          const row = {...activity, date, time: clock(start), study: true};
          if (interval(row).start >= earliest && fits(row, window, occupied, now)) {
            selected = row;
            break;
          }
        }
        if (selected) break;
      }
      if (!selected) break;
      const slot = interval(selected);
      rows.push(selected);
      occupied.push(slot);
      earliest = slot.end;
    }
    return {rows, remaining: activities.slice(rows.length)};
  }

  function canSave(rows, window, events, now = new Date()) {
    if (!validWindow(window, now) || !rows.length || rows.length > 7) return false;
    const dates = openDays(window);
    const occupied = events.map(interval).filter(event => Number.isFinite(event.start));
    return rows.every(row => {
      if (!dates.includes(row.date) || !fits(row, window, occupied, now)) return false;
      occupied.push(interval({...row, study: true}));
      return true;
    });
  }

  return {draft, canSave, dateKey, clockMinutes, clock};
})();
