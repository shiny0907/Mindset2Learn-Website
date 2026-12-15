// Interview booking page (/interview?t=…), opened from the invite email.
// The applicant picks in person or virtual, a day and a time, and books.
// It only talks to Supabase through two functions, using the private token
// from the link: interview_slots() and book_interview() (migration 012).
// Applicants never see who their interviewer is.
(() => {
  'use strict';

  const root = document.querySelector('[data-iv]');
  if (!root) return;

  const TZ = 'America/New_York';
  const OFFICE = '9701 Main Street, Office 17, Fairfax, VA 22031';
  const token = new URLSearchParams(location.search).get('t') || '';
  const $ = (sel) => root.querySelector(sel);

  // ---------- Eastern Time formats ----------
  const fmt = (opts) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts });
  const dayKeyFmt = fmt({ year: 'numeric', month: '2-digit', day: '2-digit' });
  const weekdayFmt = fmt({ weekday: 'long' });
  const longDayFmt = fmt({ weekday: 'long', month: 'long', day: 'numeric' });
  const timeFmt = fmt({ hour: 'numeric', minute: '2-digit' });
  const dayKey = (d) => dayKeyFmt.format(d); // 'MM/DD/YYYY' in Eastern Time
  // Calendar days as plain dates (noon UTC, so no time zone can shift them)
  const keyToDate = (k) => { const [m, d, y] = k.split('/').map(Number); return new Date(Date.UTC(y, m - 1, d, 12)); };
  const dateToKey = (d) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
  const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
  const mondayOf = (d) => addDays(d, -((d.getUTCDay() + 6) % 7));
  const utcFmt = (opts) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts });
  const calMonthFmt = utcFmt({ month: 'short' });
  const calLongFmt = utcFmt({ weekday: 'long', month: 'long', day: 'numeric' });
  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  // "10:15 – 11:00 AM", or "11:45 AM – 12:30 PM" when it crosses noon
  function range(s, e) {
    const a = timeFmt.format(s);
    const b = timeFmt.format(e);
    return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} – ${b}` : `${a} – ${b}`;
  }
  const plus45 = (d) => new Date(d.getTime() + 45 * 60000);

  function show(state) {
    root.querySelectorAll('[data-iv-state]').forEach((n) => { n.hidden = n.dataset.ivState !== state; });
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  let client;
  try {
    const cfg = window.M2L_SUPABASE || {};
    client = window.supabase.createClient(cfg.url, cfg.key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  } catch {
    show('error');
    return;
  }

  const form = $('[data-iv-form]');
  const daysBox = $('[data-iv-days]');
  const timesBox = $('[data-iv-times]');
  const status = $('[data-iv-status]');
  const bookBtn = $('[data-iv-book]');
  let firstName = '';
  let byDay = new Map(); // 'MM/DD/YYYY' → [Date, …]

  function say(text, kind) {
    status.textContent = text || '';
    status.className = 'form-status' + (kind ? ` is-${kind}` : '');
  }

  // ---------- Load ----------
  async function load() {
    if (!/^[A-Za-z0-9_-]{32}$/.test(token)) { show('invalid'); return; }
    const { data, error } = await client.rpc('interview_slots', { p_token: token });
    if (error || !data) { show('error'); return; }
    if (data.status === 'invalid') { show('invalid'); return; }
    firstName = data.name || '';
    if (data.status === 'booked') { showDone(data, false); return; }
    renderPick((data.slots || []).map((s) => new Date(s)));
  }

  // ---------- Pick ----------
  function renderPick(slots) {
    $('[data-iv-title]').textContent = firstName ? `Hi ${firstName}, let’s find a time` : 'Let’s find a time';

    const keepDay = form.elements.day ? form.elements.day.value : '';
    byDay = new Map();
    slots.forEach((d) => {
      const k = dayKey(d);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(d);
    });

    const none = byDay.size === 0;
    $('[data-iv-none]').hidden = !none;
    daysBox.closest('fieldset').hidden = none;
    $('[data-iv-time-step]').hidden = none;
    bookBtn.disabled = none;

    // Whole weeks, Monday to Sunday, from this week to the last open day.
    // Days that are past or have no open times are grayed out.
    daysBox.replaceChildren();
    if (!none) {
      WEEKDAYS.forEach((w) => daysBox.append(el('span', 'iv-dow', w)));
      const today = keyToDate(dayKey(new Date()));
      const last = [...byDay.keys()].map(keyToDate).reduce((a, b) => (b > a ? b : a));
      const end = addDays(mondayOf(last), 6);
      for (let d = mondayOf(today); d <= end; d = addDays(d, 1)) {
        const k = dateToKey(d);
        const open = byDay.has(k);
        const label = el('label', `iv-day${d < today ? ' is-past' : ''}`);
        const input = el('input');
        input.type = 'radio';
        input.name = 'day';
        input.value = k;
        input.disabled = !open;
        input.setAttribute('aria-label', open ? calLongFmt.format(d) : `${calLongFmt.format(d)}, no times`);
        const box = el('span');
        box.append(el('small', null, calMonthFmt.format(d)), el('b', null, String(d.getUTCDate())));
        label.append(input, box);
        daysBox.append(label);
      }
    }

    const first = byDay.has(keepDay) ? keepDay : byDay.keys().next().value;
    if (first) daysBox.querySelector(`input[value="${first}"]`).checked = true;
    renderTimes();
    show('pick');
  }

  function renderTimes() {
    const k = form.elements.day && form.elements.day.value;
    timesBox.replaceChildren();
    (byDay.get(k) || []).forEach((d) => {
      const label = el('label', 'iv-time');
      const input = el('input');
      input.type = 'radio';
      input.name = 'time';
      input.value = d.toISOString();
      label.append(input, el('span', null, timeFmt.format(d)));
      timesBox.append(label);
    });
    updateSummary();
  }

  function picked() {
    const t = form.elements.time && form.elements.time.value;
    const mode = form.elements.mode.value;
    return { start: t ? new Date(t) : null, mode };
  }

  function whereText(mode) {
    if (mode === 'in_person') return `In person: ${OFFICE}`;
    if (mode === 'virtual') return 'Virtual: Google Meet (the link comes in your calendar invite)';
    return '';
  }

  function updateSummary() {
    const { start, mode } = picked();
    $('[data-iv-when]').textContent = start ? `${longDayFmt.format(start)}\n${range(start, plus45(start))}` : 'Pick a day and time';
    $('[data-iv-where]').textContent = whereText(mode) || 'Pick in person or virtual';
  }

  form.addEventListener('change', (e) => {
    if (e.target.name === 'day') renderTimes();
    else updateSummary();
    say('');
  });

  // ---------- Book ----------
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { start, mode } = picked();
    if (!mode) { say('Choose in person or virtual.', 'error'); return; }
    if (!start) { say('Pick a time.', 'error'); return; }

    // While working, the button itself says so (nothing appears under it)
    say('');
    bookBtn.disabled = true;
    bookBtn.textContent = 'Booking…';
    const { data, error } = await client.rpc('book_interview', {
      p_token: token, p_start: start.toISOString(), p_mode: mode,
    });
    bookBtn.disabled = false;
    bookBtn.textContent = 'Book interview';

    if (!error && data) {
      pingEmails();
      showDone({ ...data, name: firstName }, true);
      return;
    }
    const why = (error && error.message) || '';
    if (why.includes('invalid_link')) { show('invalid'); return; }
    if (why.includes('already_booked')) { load(); return; }
    if (why.includes('slot_taken') || why.includes('bad_time')) {
      await load();
      say('Sorry, that time was just taken. Please pick another one.', 'error');
      return;
    }
    say('We couldn’t book that. Check your connection and try again.', 'error');
  });

  // Asks the company email script to send the confirmation now instead of
  // at its next 5-minute check. It sends nothing it wasn't going to send anyway.
  function pingEmails() {
    if (!window.M2L_EMAIL_URL) return;
    fetch(window.M2L_EMAIL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'check' }),
    }).catch(() => {});
  }

  // ---------- Booked ----------
  function showDone(d, justNow) {
    const start = new Date(d.starts_at);
    const end = d.ends_at ? new Date(d.ends_at) : plus45(start);
    $('[data-iv-done-eyebrow]').textContent = justNow ? 'You’re booked' : 'You’re already booked';
    $('[data-iv-done-title]').textContent = `See you ${weekdayFmt.format(start)}${firstName ? `, ${firstName}` : ''}!`;
    $('[data-iv-done-when]').textContent = `${longDayFmt.format(start)}\n${range(start, end)} Eastern Time`;
    $('[data-iv-done-where]').textContent = d.mode === 'in_person'
      ? `In person at our office: ${OFFICE}`
      : 'Virtual, on Google Meet. The link is in your calendar invite.';
    // The interviewer's calendar script invites them (leader-calendar.gs)
    $('[data-iv-done-note]').textContent = 'A Google Calendar invite and a confirmation email are on their way to you (they can take a few minutes, and sometimes land in Spam). Need to change the time? Just reply to the confirmation email.';

    show('done');
    if (justNow) window.scrollTo(0, 0);
  }

  load();
})();
