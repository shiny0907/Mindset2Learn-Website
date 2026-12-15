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
  const dowFmt = fmt({ weekday: 'short' });
  const weekdayFmt = fmt({ weekday: 'long' });
  const monthDayFmt = fmt({ month: 'short', day: 'numeric' });
  const longDayFmt = fmt({ weekday: 'long', month: 'long', day: 'numeric' });
  const timeFmt = fmt({ hour: 'numeric', minute: '2-digit' });
  const dayKey = (d) => dayKeyFmt.format(d);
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

    daysBox.replaceChildren();
    byDay.forEach((list, k) => {
      const label = el('label', 'iv-day');
      const input = el('input');
      input.type = 'radio';
      input.name = 'day';
      input.value = k;
      const box = el('span');
      box.append(el('small', null, dowFmt.format(list[0])), el('b', null, monthDayFmt.format(list[0])));
      label.append(input, box);
      daysBox.append(label);
    });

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
    if (mode === 'virtual') return 'Virtual: Google Meet (we’ll email you the link)';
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

    bookBtn.disabled = true;
    say('Booking…', 'sending');
    const { data, error } = await client.rpc('book_interview', {
      p_token: token, p_start: start.toISOString(), p_mode: mode,
    });
    bookBtn.disabled = false;

    if (!error && data) {
      say('');
      showDone({ ...data, name: firstName }, true);
      pingEmails();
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
      : 'Virtual, on Google Meet. We’ll email you the link before your interview.';
    $('[data-iv-done-note]').textContent = 'Need to change it? Just reply to your invite email.';

    const stamp = (x) => x.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const cal = new URL('https://calendar.google.com/calendar/render');
    cal.searchParams.set('action', 'TEMPLATE');
    cal.searchParams.set('text', 'Mindset2Learn tutor interview');
    cal.searchParams.set('dates', `${stamp(start)}/${stamp(end)}`);
    cal.searchParams.set('details', d.mode === 'in_person'
      ? 'Your 45-minute tutor interview with Mindset2Learn.'
      : 'Your 45-minute tutor interview with Mindset2Learn, on Google Meet. We’ll email you the link.');
    if (d.mode === 'in_person') cal.searchParams.set('location', OFFICE);
    $('[data-iv-calendar]').href = cal.toString();

    show('done');
    if (justNow) window.scrollTo(0, 0);
  }

  load();
})();
