// Interview booking page (/interview?t=…), opened from the invite email.
// The applicant picks in person or virtual, a day and a time, and books.
// Once booked, the same page lets them pick a different time or cancel,
// until 12 hours before (migration 024). The confirmation email links here
// with &do=change or &do=cancel to start one of those right away.
// It only talks to Supabase through functions, using the private token
// from the link: interview_slots(), book_interview(), move_my_interview()
// and cancel_my_interview(). Applicants never see who their interviewer is.
(() => {
  'use strict';

  const root = document.querySelector('[data-iv]');
  if (!root) return;

  const TZ = 'America/New_York';
  const OFFICE = '9701 Main Street, Office 17, Fairfax, VA 22031';
  const params = new URLSearchParams(location.search);
  const token = params.get('t') || '';
  let action = params.get('do') || ''; // 'change' or 'cancel', from the confirmation email (used once)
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
  let current = null;    // their booking, when they have one
  let changing = false;  // picking a different time for it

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
    if (data.status === 'expired') { show('expired'); return; } // not booked within 7 days (migration 035)
    firstName = data.name || '';
    if (data.status === 'cancelled') { showCancelled(data.rebook ? 'rebook' : 'cancelled'); return; }
    if (data.status === 'booked') {
      current = data;
      // Still picking a different time (e.g. the one they chose was just taken): fresh times
      if (changing && data.can_change) { renderPick(data); return; }
      changing = false;
      const ask = action;
      action = '';
      if (ask === 'change' && data.can_change) { startChange(); return; }
      showDone(data, false);
      if (ask === 'cancel' && data.can_change) askCancel();
      return;
    }
    current = null;
    changing = false;
    renderPick(data);
  }

  // ---------- Pick ----------
  // In person only during office hours (Mon, Thu, Fri 5–7 PM and weekends,
  // migration 024): picking "In person" shows just those times.
  let allSlots = [];
  let inPerson = new Set(); // ms of the times that can be in person
  function renderPick(data) {
    allSlots = (data.slots || []).map((x) => new Date(x));
    inPerson = new Set((data.in_person_slots || data.slots || []).map((x) => new Date(x).getTime()));
    drawPick();
  }
  const shownSlots = () => (form.elements.mode.value === 'in_person'
    ? allSlots.filter((d) => inPerson.has(d.getTime()))
    : allSlots);

  function drawPick() {
    const slots = shownSlots();
    // Picking a different time for a booking: say what they have now (it stays until they move it)
    $('[data-iv-title]').textContent = changing ? 'Pick a different time'
      : firstName ? `Hi ${firstName}, let’s find a time` : 'Let’s find a time';
    $('[data-iv-sub]').textContent = changing
      ? `You’re booked for ${longDayFmt.format(new Date(current.starts_at))} at ${timeFmt.format(new Date(current.starts_at))}. That stays booked until you pick a new time. All times are Eastern Time.`
      : 'Your interview takes 45 minutes. All times are Eastern Time.';
    bookBtn.textContent = changing ? 'Move my interview' : 'Book interview';
    $('[data-iv-keep]').hidden = !changing;

    const keepDay = form.elements.day ? form.elements.day.value : '';
    byDay = new Map();
    slots.forEach((d) => {
      const k = dayKey(d);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(d);
    });

    const none = byDay.size === 0;
    $('[data-iv-none]').hidden = !none;
    $('[data-iv-none]').textContent = none && allSlots.length
      ? 'There are no in-person times right now. In person is Monday, Thursday and Friday 5–7 PM, and weekends. Please pick Virtual, or check back soon.'
      : 'There are no open times right now. Please check back soon, or reply to your invite email and we’ll find a time together.';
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
    const keepTime = form.elements.time ? form.elements.time.value : ''; // still there after switching in person / virtual
    timesBox.replaceChildren();
    (byDay.get(k) || []).forEach((d) => {
      const label = el('label', 'iv-time');
      const input = el('input');
      input.type = 'radio';
      input.name = 'time';
      input.value = d.toISOString();
      input.checked = input.value === keepTime;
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
    if (mode === 'virtual') return 'Virtual: Google Meet (the link comes in your confirmation email)';
    return '';
  }

  function updateSummary() {
    const { start, mode } = picked();
    $('[data-iv-when]').textContent = start ? `${longDayFmt.format(start)}\n${range(start, plus45(start))}` : 'Pick a day and time';
    $('[data-iv-where]').textContent = whereText(mode) || 'Pick in person or virtual';
  }

  form.addEventListener('change', (e) => {
    if (e.target.name === 'day') renderTimes();
    else if (e.target.name === 'mode') drawPick(); // in person: office-hours times only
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
    const moving = changing;
    const label = bookBtn.textContent;
    bookBtn.disabled = true;
    bookBtn.textContent = moving ? 'Moving…' : 'Booking…';
    const { data, error } = await client.rpc(moving ? 'move_my_interview' : 'book_interview', {
      p_token: token, p_start: start.toISOString(), p_mode: mode,
    });
    bookBtn.disabled = false;
    bookBtn.textContent = label;

    if (!error && data) {
      pingEmails();
      changing = false;
      current = { ...data, can_change: canChange(data.starts_at) };
      showDone(current, moving ? 'moved' : 'booked');
      return;
    }
    const why = (error && error.message) || '';
    if (why.includes('invalid_link')) { show('invalid'); return; }
    if (why.includes('link_expired')) { show('expired'); return; }
    if (why.includes('already_booked') || why.includes('not_booked')) { changing = false; load(); return; }
    if (why.includes('in_person_closed')) {
      say('In person isn’t available at that time. Pick another time, or choose Virtual.', 'error');
      return;
    }
    if (why.includes('too_late')) {
      changing = false;
      await load();
      return;
    }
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
  // More than 12 hours away: they can still change or cancel it here
  const canChange = (iso) => new Date(iso).getTime() - Date.now() > 12 * 3600e3;

  // how: 'booked' or 'moved' just now; false = they opened the link again later
  function showDone(d, how) {
    const justNow = Boolean(how);
    const start = new Date(d.starts_at);
    const end = d.ends_at ? new Date(d.ends_at) : plus45(start);
    $('[data-iv-done-eyebrow]').textContent = how === 'moved' ? 'Your new time is booked' : justNow ? 'You’re booked' : 'You’re booked';
    $('[data-iv-done-title]').textContent = `See you ${weekdayFmt.format(start)}${firstName ? `, ${firstName}` : ''}!`;
    $('[data-iv-done-when]').textContent = `${longDayFmt.format(start)}\n${range(start, end)} Eastern Time`;
    $('[data-iv-done-where]').textContent = d.mode === 'in_person'
      ? `In person at our office: ${OFFICE}`
      : 'Virtual, on Google Meet. The link is in your confirmation email.';
    // The confirmation email has the Meet link (or the address) and an "Add to my calendar" link
    $('[data-iv-done-note]').textContent = justNow
      ? `A confirmation email is on its way${d.mode === 'virtual' ? ' with your Google Meet link' : ''} (it can take a few minutes, and sometimes lands in Spam).`
      : `Your confirmation email has ${d.mode === 'virtual' ? 'your Google Meet link' : 'all the details'} and a link to add it to your calendar.`;

    // Change or cancel, until 12 hours before; after that, they reply to the email
    const open = d.can_change != null ? d.can_change : canChange(d.starts_at);
    $('[data-iv-manage]').hidden = !open;
    $('[data-iv-confirm]').hidden = true;
    $('[data-iv-late]').hidden = open;
    sayCancel('');

    show('done');
    if (justNow) window.scrollTo(0, 0);
  }

  // ---------- Pick a different time ----------
  function startChange() {
    changing = true;
    form.reset();
    const modeInput = form.querySelector(`input[name="mode"][value="${current.mode}"]`);
    if (modeInput) modeInput.checked = true; // same way to meet unless they change it
    say('');
    renderPick(current);
    window.scrollTo(0, 0);
  }
  $('[data-iv-change]').addEventListener('click', async () => {
    // Fresh times (some may have been taken since the page opened)
    const btn = $('[data-iv-change]');
    btn.disabled = true;
    btn.textContent = 'Loading times…';
    const { data, error } = await client.rpc('interview_slots', { p_token: token });
    btn.disabled = false;
    btn.textContent = 'Pick a different time';
    if (error || !data) { sayCancel('We couldn’t load the times. Check your connection and try again.', 'error'); return; }
    if (data.status !== 'booked') { load(); return; }
    current = data;
    if (!data.can_change) { showDone(data, false); return; }
    startChange();
  });
  $('[data-iv-keep]').addEventListener('click', () => {
    changing = false;
    showDone(current, false);
    window.scrollTo(0, 0);
  });

  // ---------- Cancel ----------
  const cancelStatus = $('[data-iv-cancel-status]');
  function sayCancel(text, kind) {
    cancelStatus.textContent = text || '';
    cancelStatus.className = 'form-status' + (kind ? ` is-${kind}` : '');
  }
  function askCancel() {
    const start = new Date(current.starts_at);
    $('[data-iv-confirm-text]').textContent = `Cancel your interview on ${longDayFmt.format(start)} at ${timeFmt.format(start)}?`;
    $('[data-iv-manage]').hidden = true;
    $('[data-iv-confirm]').hidden = false;
    sayCancel('');
    $('[data-iv-confirm-keep]').focus();
  }
  $('[data-iv-cancel]').addEventListener('click', askCancel);
  $('[data-iv-confirm-keep]').addEventListener('click', () => {
    $('[data-iv-confirm]').hidden = true;
    $('[data-iv-manage]').hidden = false;
    sayCancel('');
  });
  $('[data-iv-confirm-yes]').addEventListener('click', async () => {
    const yes = $('[data-iv-confirm-yes]');
    const keep = $('[data-iv-confirm-keep]');
    yes.disabled = true;
    keep.disabled = true;
    yes.textContent = 'Cancelling…';
    const { error } = await client.rpc('cancel_my_interview', { p_token: token });
    yes.disabled = false;
    keep.disabled = false;
    yes.textContent = 'Yes, cancel it';
    if (!error) {
      pingEmails();
      showCancelled('just');
      return;
    }
    const why = error.message || '';
    if (why.includes('too_late') || why.includes('not_booked') || why.includes('invalid_link')) { load(); return; }
    sayCancel('We couldn’t cancel it. Check your connection and try again.', 'error');
  });

  // ---------- Cancelled ----------
  // why: 'just' (they cancelled now), 'cancelled' (earlier), 'rebook' (we sent a new link)
  function showCancelled(why) {
    current = null;
    $('[data-iv-off-title]').textContent = why === 'rebook' ? 'This time was cancelled' : 'Your interview is cancelled';
    $('[data-iv-off-text]').textContent = why === 'rebook'
      ? 'We emailed you a new link to pick another time. Please use that one (check Spam if you can’t find it).'
      : why === 'just'
        ? 'Thanks for letting us know. We’ll email you a confirmation. If you change your mind, just reply to it.'
        : 'If you’d like to find a new time, just reply to one of our emails.';
    show('cancelled');
    window.scrollTo(0, 0);
  }

  load();
})();
