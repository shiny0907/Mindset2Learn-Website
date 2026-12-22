// Appointments: each leader paints the times they're free on a week grid
// (30-minute boxes, click or drag), and sees everyone's times for that week.
// Times you're busy show on your grid (interviews dark, tutoring yellow) and can't be painted: your
// booked interviews (as interviewer or note taker), and, if you tutor too,
// your sessions, with the 30 minutes of driving around in-person ones in
// gray (032). Everyone's times shows the week's interviews too. Applicants
// never see any of this.
// Everything is in Eastern Time. Changes save on their own.
(async () => {
  'use strict';

  // Eastern Time helpers, leader colors and the Everyone's times view
  // live in team-times.js (the Dashboard uses them too)
  const {
    TZ, GRID_START, GRID_END, et, fromEt, noon, addDays, today, thisWeek,
    dowFmt, longDayFmt, weekLabel, hourLabel, rangeLabel, endMinOn, el,
  } = window.M2L_TIMES;
  const CELL = 30;             // minutes per box
  const ROWS = (GRID_END - GRID_START) / CELL;
  const SAVE_DELAY = 500;      // wait this long after the last change, then save

  // ---------- Sign in, then load ----------
  const { client, leader } = await window.M2L_APP.start('appointments');
  const me = leader.user_id;

  // The team's names and colors (my own boxes use my color too)
  const team = await window.M2L_TIMES.loadTeam(client);
  const { firstName, tint } = team;
  // my boxes on the grid + the "You're free" key use my color
  const availCard = document.querySelector('.lead-avail');
  availCard.style.setProperty('--me', team.colorOf(me));

  const grid = document.querySelector('[data-grid]');
  const timeline = document.querySelector('[data-timeline]');
  const legend = document.querySelector('[data-legend]');
  const gridLegend = document.querySelector('[data-grid-legend]');
  const statusEl = document.querySelector('[data-save-status]');
  const copyBtn = document.querySelector('[data-copy-week]');
  const clearBtn = document.querySelector('[data-clear-week]');

  let weekStart = thisWeek();
  let rows = [];               // every leader's blocks this week
  let weekIvs = [];            // the week's booked interviews (not cancelled)
  let mySessions = [];         // if you tutor too: your students' weekly sessions
  let boxes = [];              // my checkboxes, in grid order
  const dirty = new Set();     // days with unsaved changes
  let saveTimer = 0;
  let saving = Promise.resolve();

  function setStatus(text, kind) {
    statusEl.textContent = text || '';
    statusEl.dataset.kind = kind || '';
  }

  async function load() {
    clearTimeout(saveTimer);
    await saving;
    if (dirty.size) await save();
    grid.setAttribute('aria-busy', 'true');
    const [{ data, error }] = await Promise.all([window.M2L_TIMES.loadWeek(client, weekStart), loadBusy()]);
    grid.removeAttribute('aria-busy');
    if (error) {
      rows = [];
      build();
      setStatus(error.code === '42P01' || error.code === 'PGRST205'
        ? 'Run migration 008 in Supabase to turn this on.'
        : 'Couldn’t load times. Refresh to try again.', 'error');
      return;
    }
    rows = data.sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
    setStatus('');
    build();
  }

  // ---------- When you're busy ----------
  const DRIVE = 30;
  const busyFrom = () => fromEt(weekStart, 0).toISOString();
  const busyTo = () => fromEt(addDays(weekStart, 7), 0).toISOString();
  async function loadWeekInterviews() {
    const { data, error } = await client.from('interviews')
      .select('id, leader_id, note_taker_id, applicant_name, mode, starts_at, ends_at')
      .is('cancelled_at', null)
      .lt('starts_at', busyTo())
      .gt('ends_at', busyFrom())
      .order('starts_at');
    return error ? null : data;
  }
  async function loadBusy() {
    const ivs = await loadWeekInterviews();
    if (ivs) weekIvs = ivs;
  }
  // Your tutoring, if you're on the Tutors list (sessions repeat every week)
  (async () => {
    const { data: myTutor } = await client.rpc('my_tutor_id');
    if (!myTutor) return;
    const { data } = await client.from('clients').select('name, place, sessions')
      .eq('status', 'current').contains('tutor_ids', [myTutor]);
    mySessions = (data || []).flatMap((c) => (c.sessions || []).filter((x) => x.start)
      .map((x) => ({ ...x, name: c.name, away: c.place !== 'virtual' })));
    if (mySessions.length && boxes.length && painting === null && !dirty.size) build(); // (the grid is drawn already)
  })();
  const hhmm = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const firstOf = (name) => String(name || '').trim().split(' ')[0] || 'Applicant';
  // What a 30-minute box on this day is taken by: an interview, tutoring, or driving
  function busyAt(day, min) {
    const start = fromEt(day, min).getTime();
    const end = start + CELL * 60000;
    const iv = weekIvs.find((x) => (x.leader_id === me || x.note_taker_id === me)
      && new Date(x.starts_at).getTime() < end && new Date(x.ends_at).getTime() > start);
    if (iv) {
      const other = iv.leader_id === me ? iv.note_taker_id : iv.leader_id;
      const role = iv.leader_id === me ? (iv.mode === 'virtual' ? 'you host' : 'you interview') : 'you take notes';
      return { kind: 'interview', id: `iv-${iv.id}`, label: 'Interview',
        tip: `Interview: ${iv.applicant_name} (${role}${other ? `, with ${firstName(other)}` : ''})` };
    }
    const dow = dowFmt.format(noon(day));
    const onDay = mySessions.filter((x) => x.day === dow);
    const session = onDay.find((x) => { const a = hhmm(x.start); const b = x.end ? hhmm(x.end) : a + 60; return a < min + CELL && b > min; });
    if (session) return { kind: 'tutoring', id: `s-${session.name}-${session.start}`, label: 'Tutoring', tip: `Tutoring ${session.name}` };
    const drive = onDay.find((x) => {
      if (!x.away) return false;
      const a = hhmm(x.start); const b = x.end ? hhmm(x.end) : a + 60;
      return (a - DRIVE < min + CELL && a > min) || (b < min + CELL && b + DRIVE > min);
    });
    if (drive) return { kind: 'drive', id: '', label: '', tip: `Driving time (${drive.name})` };
    return null;
  }

  // ---------- The grid ----------
  function build() {
    // both week pickers (top of the page and above the grid)
    document.querySelectorAll('[data-week-label]').forEach((n) => { n.textContent = weekLabel(weekStart); });
    document.querySelectorAll('[data-week-today]').forEach((n) => n.setAttribute('aria-pressed', String(weekStart === thisWeek()))); // orange when showing this week

    const now = Date.now();
    const todayDay = today();
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    const covers = (r, t) => new Date(r.start_at).getTime() <= t && t < new Date(r.end_at).getTime();

    grid.replaceChildren(el('span', 'lead-avail-corner'));
    days.forEach((day) => {
      const head = el('span', `lead-avail-day${day === todayDay ? ' is-today' : ''}`);
      head.append(el('span', null, dowFmt.format(noon(day))), el('b', null, String(Number(day.slice(8)))));
      grid.append(head);
    });

    boxes = [];
    const kinds = new Set();
    const lastLabel = new Map(); // day → the busy block the box above belonged to
    for (let r = 0; r < ROWS; r++) {
      const min = GRID_START + r * CELL;
      grid.append(el('span', 'lead-avail-time', min % 60 === 0 ? hourLabel(min) : ''));
      days.forEach((day) => {
        const start = fromEt(day, min).getTime();
        const cell = el('label', `lead-avail-cell${min % 60 === 0 ? ' is-hour' : ''}`);
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.day = day;
        box.dataset.min = String(min);
        box.checked = rows.some((x) => x.leader_id === me && covers(x, start));
        const busy = busyAt(day, min);
        // An interview or a session: can't be marked free (what's saved stays as it is)
        box.disabled = start <= now || !!(busy && busy.kind !== 'drive');
        box.setAttribute('aria-label', `${longDayFmt.format(noon(day))}, ${rangeLabel(min, min + CELL)}${busy ? `, ${busy.tip}` : ''}`);
        const face = el('span');
        const others = [...new Set(rows.filter((x) => x.leader_id !== me && covers(x, start)).map((x) => x.leader_id))];
        if (busy) {
          kinds.add(busy.kind);
          cell.classList.add(...(busy.kind === 'drive' ? ['is-drive'] : busy.kind === 'tutoring' ? ['is-busy', 'is-tutoring'] : ['is-busy']));
          // The block's first box says what it is
          if (busy.label && lastLabel.get(day) !== busy.id) face.append(el('b', 'lead-avail-busy', busy.label));
        } else {
          others.forEach((id) => { const i = el('i', null, firstName(id)[0]); tint(i, id); face.append(i); });
        }
        lastLabel.set(day, busy ? busy.id : '');
        // Hover: "Tue, Dec 15" / "6:30 – 7:00 PM" / what's on, or who else is free
        cell.dataset.tip = [longDayFmt.format(noon(day)), rangeLabel(min, min + CELL),
          busy ? busy.tip : others.length ? `${others.map(firstName).join(', ')} free` : ''].filter(Boolean).join('\n');
        cell.append(box, face);
        grid.append(cell);
        boxes.push(box);
      });
    }
    busyKinds = kinds;
    renderTimeline();
  }
  let busyKinds = new Set();

  // My boxes for one day → blocks like [{start, end}] (joined when touching)
  function rangesFor(day) {
    const out = [];
    let runStart = null;
    const dayBoxes = boxes.filter((b) => b.dataset.day === day);
    dayBoxes.forEach((b, i) => {
      const min = Number(b.dataset.min);
      if (b.checked && runStart === null) runStart = min;
      const last = i === dayBoxes.length - 1;
      if (runStart !== null && (!b.checked || last)) {
        const endMin = b.checked ? min + CELL : min;
        out.push({ start: fromEt(day, runStart).toISOString(), end: fromEt(day, endMin).toISOString() });
        runStart = null;
      }
    });
    return out;
  }

  function changed(day) {
    dirty.add(day);
    setStatus('Saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_DELAY);
  }

  // Save each changed day, one after another
  function save() {
    const days = [...dirty];
    dirty.clear();
    saving = saving.then(async () => {
      for (const day of days) {
        const { data, error } = await client.rpc('set_my_availability', { p_day: day, p_ranges: rangesFor(day) });
        if (error) {
          setStatus('Couldn’t save. Check your connection, then refresh.', 'error');
          return;
        }
        const from = fromEt(day, 0).getTime();
        const to = fromEt(addDays(day, 1), 0).getTime();
        rows = rows.filter((x) => !(x.leader_id === me && new Date(x.start_at).getTime() >= from && new Date(x.start_at).getTime() < to))
          .concat(data)
          .sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
      }
      if (!dirty.size) setStatus('Saved', 'ok');
      renderTimeline();
    });
    return saving;
  }

  // Mouse/pen: click, or press and drag to paint (starting on an orange box
  // clears instead). Touch: tap boxes, so the page still scrolls.
  // Keyboard: Tab to a box, Space toggles it.
  let painting = null;
  let lastPointer = '';
  const boxAt = (x, y) => {
    const hit = document.elementFromPoint(x, y);
    const cell = hit && hit.closest('.lead-avail-cell');
    const box = cell && grid.contains(cell) ? cell.querySelector('input') : null;
    return box && !box.disabled ? box : null;
  };
  grid.addEventListener('pointerdown', (e) => {
    lastPointer = e.pointerType;
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const box = boxAt(e.clientX, e.clientY);
    if (!box) return;
    e.preventDefault();
    painting = !box.checked;
    box.checked = painting;
    box.focus({ preventScroll: true });
    changed(box.dataset.day);
  });
  grid.addEventListener('pointermove', (e) => {
    if (painting === null) return;
    const box = boxAt(e.clientX, e.clientY);
    if (box && box.checked !== painting) {
      box.checked = painting;
      changed(box.dataset.day);
    }
  });
  const stopPainting = () => { painting = null; };
  window.addEventListener('pointerup', stopPainting);
  window.addEventListener('pointercancel', stopPainting);
  // Mouse clicks were handled on pointerdown; stop the label toggling it back
  grid.addEventListener('click', (e) => {
    if (e.detail !== 0 && lastPointer && lastPointer !== 'touch' && e.target.closest('.lead-avail-cell')) e.preventDefault();
  });
  // Taps and the keyboard
  grid.addEventListener('change', (e) => { if (e.target.dataset.day) changed(e.target.dataset.day); });

  // ---------- Copy last week / clear this week ----------
  copyBtn.addEventListener('click', async () => {
    copyBtn.disabled = true;
    const from = fromEt(addDays(weekStart, -7), 0).toISOString();
    const to = fromEt(weekStart, 0).toISOString();
    const { data, error } = await client
      .from('availability')
      .select('start_at, end_at')
      .eq('leader_id', me)
      .gte('start_at', from)
      .lt('start_at', to);
    copyBtn.disabled = false;
    if (error) { setStatus('Couldn’t load last week. Try again.', 'error'); return; }
    if (!data.length) { setStatus('You had no times last week to copy.'); return; }
    let added = 0;
    data.forEach((x) => {
      const s = et(new Date(x.start_at));
      const day = addDays(s.day, 7); // same weekday and clock time, a week later
      const endMin = endMinOn(s.day, new Date(x.end_at));
      boxes.forEach((b) => {
        const min = Number(b.dataset.min);
        if (b.dataset.day === day && min >= s.min && min < endMin && !b.checked && !b.disabled) {
          b.checked = true;
          dirty.add(day);
          added++;
        }
      });
    });
    if (!added) { setStatus('This week already has all of last week’s times.'); return; }
    changed([...dirty][0]);
  });

  let clearArmed = 0;
  clearBtn.addEventListener('click', () => {
    const mine = boxes.filter((b) => b.checked && !b.disabled);
    if (!mine.length) { setStatus('Nothing to clear this week.'); return; }
    if (!clearArmed) {
      clearBtn.textContent = 'Click again to clear';
      clearBtn.classList.add('is-armed');
      clearArmed = setTimeout(disarm, 4000);
      return;
    }
    disarm();
    mine.forEach((b) => { b.checked = false; dirty.add(b.dataset.day); });
    changed(mine[0].dataset.day);
  });
  function disarm() {
    clearTimeout(clearArmed);
    clearArmed = 0;
    clearBtn.textContent = 'Clear week';
    clearBtn.classList.remove('is-armed');
  }

  // ---------- Everyone's times (drawn by team-times.js) ----------
  const view = window.M2L_TIMES.timesView({ timeline, legend, team, me });
  function renderTimeline() {
    // Under the grid: each other leader's initial, as it appears in the boxes
    gridLegend.replaceChildren();
    team.others(me).forEach((id) => {
      const key = el('span', 'lead-avail-key');
      const chip = el('i', 'lead-avail-initial', firstName(id)[0]);
      tint(chip, id);
      key.append(chip, `${firstName(id)} is free`);
      gridLegend.append(key);
    });
    // What the dark, yellow and gray boxes are (only when this week has them)
    [['interview', 'is-busy', 'Your interviews'], ['tutoring', 'is-tutoring', 'Your tutoring'], ['drive', 'is-drive', 'Driving time']]
      .filter(([kind]) => busyKinds.has(kind))
      .forEach(([, cls, text]) => {
        const key = el('span', 'lead-avail-key');
        key.append(el('i', `lead-avail-swatch ${cls}`), text);
        gridLegend.append(key);
      });
    view.render(rows, weekStart, weekIvs);
  }

  // ---------- Invite an applicant ----------
  // Makes their private booking link and emails it to them (invites.js, also
  // used by the invite button on Applications). The link is shown here too.
  const inviteForm = document.querySelector('[data-invite-form]');
  const inviteMsg = document.querySelector('[data-invite-msg]');
  const inviteBox = document.querySelector('[data-invite-link]');
  const inviteUrl = document.querySelector('[data-invite-url]');
  const inviteNote = document.querySelector('[data-invite-note]');
  const sendBtn = document.querySelector('[data-invite-send]');
  const nameIn = document.querySelector('#invite-name');
  const emailIn = document.querySelector('#invite-email');

  function inviteSay(text, kind) {
    inviteMsg.textContent = text || '';
    inviteMsg.dataset.kind = kind || '';
  }

  inviteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = nameIn.value.trim();
    const email = emailIn.value.trim();
    inviteBox.hidden = true;
    if (!name) { inviteSay('Enter the applicant’s first name.', 'error'); nameIn.focus(); return; }
    if (!emailIn.checkValidity() || !email) { inviteSay('Enter a valid email.', 'error'); emailIn.focus(); return; }

    sendBtn.disabled = true;
    sendBtn.textContent = 'Sending…';
    inviteSay('');
    const sent = await window.M2L_INVITES.send(client, name, email);
    sendBtn.disabled = false;
    sendBtn.textContent = 'Send invite';
    if (sent.error) { inviteSay(sent.error, 'error'); return; }

    inviteUrl.value = sent.link;
    inviteNote.textContent = sent.note;
    inviteBox.hidden = false;
    inviteForm.reset();
  });
  window.M2L_INVITES.copyButton(document.querySelector('[data-invite-copy]'), inviteUrl);

  // ---------- Upcoming interviews ----------
  // Booked on the applicant's /interview page (migration 012). Soonest first.
  // Each one can be rescheduled, cancelled or given other leaders (024).
  const bookedList = document.querySelector('[data-booked-list]');
  const bookedEmpty = document.querySelector('[data-booked-empty]');
  const ivDow = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' });
  const ivDate = new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric' });
  const ivTime = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  const ivRange = (s, e) => {
    const a = ivTime.format(s);
    const b = ivTime.format(e);
    return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} – ${b}` : `${a} – ${b}`;
  };

  // Who does what, from your side (migration 020). The interviewer hosts the
  // Meet and is the only one who can let the applicant in; the note taker
  // goes straight in. Leaders aren't technical, so each row spells it out.
  const hostVerb = (iv) => (iv.mode === 'virtual' ? 'host' : 'interview');
  const roleText = (iv) => {
    if (iv.leader_id === me) return `You ${hostVerb(iv)}`;
    if (iv.note_taker_id === me) return 'You take notes';
    return iv.leader_id ? `${firstName(iv.leader_id)} ${hostVerb(iv)}s` : 'Nobody yet';
  };
  // "Open the Meet a few minutes early and let Jane in. Tori takes notes."
  const roleHelp = (iv) => {
    const who = (iv.applicant_name || '').trim().split(' ')[0] || 'them';
    const notes = iv.note_taker_id && iv.note_taker_id !== me ? `${firstName(iv.note_taker_id)} takes notes.` : '';
    const virtual = iv.mode === 'virtual';
    if (iv.leader_id === me) return virtual ? `Open the Meet a few minutes early and let ${who} in. ${notes}`.trim() : notes;
    const host = iv.leader_id ? firstName(iv.leader_id) : 'The interviewer';
    if (iv.note_taker_id === me) return virtual ? `${host} hosts and lets ${who} in. You go straight in.` : `${host} interviews.`;
    return notes;
  };

  async function loadInterviews() {
    const { data, error } = await client
      .from('interviews')
      .select('id, leader_id, note_taker_id, applicant_name, applicant_email, mode, starts_at, ends_at')
      .is('cancelled_at', null)
      .gte('ends_at', new Date().toISOString())
      .order('starts_at')
      .limit(50);
    const scrolled = bookedList.scrollTop; // a live redraw keeps your place
    bookedList.replaceChildren();
    if (error) {
      bookedEmpty.textContent = error.code === '42P01' || error.code === 'PGRST205'
        ? 'Run migration 012 in Supabase to turn this on.'
        : 'Couldn’t load interviews. Refresh to try again.';
      bookedEmpty.hidden = false;
      return;
    }
    bookedEmpty.textContent = 'No interviews booked yet. They show up here as soon as an applicant picks a time.';
    bookedEmpty.hidden = data.length > 0;
    data.forEach((iv) => {
      const s = new Date(iv.starts_at);
      const e = new Date(iv.ends_at);
      const row = el('li', 'lead-iv');
      const date = el('span', 'lead-iv-date');
      date.append(el('small', null, ivDow.format(s)), el('b', null, ivDate.format(s)));
      const body = el('div', 'lead-iv-body');
      body.append(
        el('p', 'lead-iv-name', iv.applicant_name),
        el('p', 'lead-iv-detail', `${ivRange(s, e)} · ${iv.mode === 'virtual' ? 'Virtual (Google Meet)' : 'In person at the office'}`),
      );
      const help = roleHelp(iv);
      if (help) body.append(el('p', 'lead-iv-detail', help));
      const who = el('span', 'lead-iv-who');
      const dot = el('i');
      if (iv.leader_id) tint(dot, iv.leader_id);
      who.append(dot, el('span', null, roleText(iv)));
      row.append(date, body, who);
      // Reschedule / Change who / Cancel (interview-actions.js, migration 024), until it starts
      if (s > new Date()) {
        row.append(window.M2L_IVACT.buttons(client, iv, {
          team,
          done: () => { loadInterviews(); window.M2L_APP.refreshNotifications(); },
        }));
      }
      bookedList.append(row);
    });
    fitInterviews();
    bookedList.scrollTop = scrolled;
  }
  // More than 4 interviews: the list is as tall as the first 4 and scrolls
  const SHOW_INTERVIEWS = 4;
  function fitInterviews() {
    const fourth = bookedList.children[SHOW_INTERVIEWS - 1];
    const scroll = bookedList.children.length > SHOW_INTERVIEWS;
    bookedList.classList.toggle('is-scroll', scroll);
    bookedList.style.maxHeight = scroll ? `${fourth.offsetTop + fourth.offsetHeight}px` : '';
  }
  window.addEventListener('resize', fitInterviews); // rows get taller on phones
  document.fonts.ready.then(fitInterviews); // and change height once the font loads
  window.M2L_APP.skeleton(bookedList, { rows: 2, lead: 'box', cls: 'lead-iv' });
  loadInterviews();
  // New bookings and cancellations show up on their own (app.js checks every 20 seconds)
  window.M2L_APP.onActivity(loadInterviews);
  // ... and on the grid, unless you're in the middle of changing it
  window.M2L_APP.onActivity(async () => {
    const before = JSON.stringify(weekIvs);
    await loadBusy();
    if (JSON.stringify(weekIvs) !== before && painting === null && !dirty.size) build();
  });

  // ---------- Week arrows ----------
  const onAll = (sel, fn) => document.querySelectorAll(sel).forEach((n) => n.addEventListener('click', fn));
  onAll('[data-week-prev]', () => { weekStart = addDays(weekStart, -7); disarm(); load(); });
  onAll('[data-week-next]', () => { weekStart = addDays(weekStart, 7); disarm(); load(); });
  onAll('[data-week-today]', () => { weekStart = thisWeek(); disarm(); load(); });
  // Don't lose a change made right before closing the tab
  window.addEventListener('pagehide', () => { if (dirty.size) save(); });

  load();
})();
