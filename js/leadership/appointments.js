// Appointments: each leader paints the times they're free on a week grid
// (30-minute boxes, click or drag), and sees everyone's times for that week.
// Everything is in Eastern Time. Changes save on their own.
(async () => {
  'use strict';

  const TZ = 'America/New_York';
  const GRID_START = 8 * 60;   // first box starts 8:00 AM
  const GRID_END = 21 * 60;    // last box ends 9:00 PM
  const CELL = 30;             // minutes per box
  const ROWS = (GRID_END - GRID_START) / CELL;
  const SAVE_DELAY = 500;      // wait this long after the last change, then save

  // ---------- Eastern Time helpers ----------
  // A "day" is 'YYYY-MM-DD' in Eastern Time; a time is minutes after midnight.
  const partsFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  function et(date) {
    const p = {};
    partsFmt.formatToParts(date).forEach((x) => { p[x.type] = x.value; });
    return { day: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
  }
  // Eastern day + minutes → the real moment (handles daylight saving)
  function fromEt(day, min) {
    const [y, m, d] = day.split('-').map(Number);
    const want = Date.UTC(y, m - 1, d, 0, min);
    let t = want;
    for (let i = 0; i < 2; i++) {
      const p = et(new Date(t));
      const [py, pm, pd] = p.day.split('-').map(Number);
      t += want - Date.UTC(py, pm - 1, pd, 0, p.min);
    }
    return new Date(t);
  }
  const noon = (day) => new Date(`${day}T12:00:00Z`);
  const addDays = (day, n) => { const d = noon(day); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const weekday = (day) => noon(day).getUTCDay(); // 0 = Sunday
  const today = () => et(new Date()).day;
  const thisWeek = () => addDays(today(), -weekday(today()));
  const fmt = (opts) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts });
  const dowFmt = fmt({ weekday: 'short' });
  const longDayFmt = fmt({ weekday: 'long', month: 'short', day: 'numeric' });
  const monthDayFmt = fmt({ month: 'short', day: 'numeric' });

  function timeLabel(min, withPeriod = true) {
    const h = Math.floor(min / 60) % 24;
    const m = String(min % 60).padStart(2, '0');
    return withPeriod ? `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}` : `${h % 12 || 12}:${m}`;
  }
  const hourLabel = (min) => { const h = Math.floor(min / 60); return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`; };
  // "5:00 – 7:00 PM", or "11:30 AM – 2:00 PM" when it crosses noon
  function rangeLabel(startMin, endMin) {
    const samePeriod = (startMin < 720) === (endMin < 720);
    return `${timeLabel(startMin, !samePeriod)} – ${timeLabel(endMin)}`;
  }
  // minutes of a block's end on its own day (midnight = 1440)
  const endMinOn = (day, date) => { const p = et(date); return p.day === day ? p.min : 1440; };

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // ---------- Sign in, then load ----------
  const { client, leader } = await window.M2L_APP.start('appointments');
  const me = leader.user_id;

  // Each leader's color (leaders.color, migration 010), used everywhere,
  // including on your own grid boxes. Leaders without one get a free color
  // in name order. Gold is light, so it gets dark text.
  const PALETTE = {
    gold: ['var(--yellow)', 'var(--ink)'],
    orange: ['var(--orange)', '#fff'],
    blue: ['var(--chart-blue)', '#fff'],
    brown: ['#8B5A2B', '#fff'],
    purple: ['#8A4FBF', '#fff'],
    teal: ['#1C8C8C', '#fff'],
    red: ['var(--error)', '#fff'],
    gray: ['var(--muted)', '#fff'],
  };
  const names = new Map();
  let { data: team, error: teamError } = await client.from('leaders').select('user_id, full_name, color');
  if (teamError && teamError.code === '42703') ({ data: team } = await client.from('leaders').select('user_id, full_name')); // before migration 010
  (team || []).forEach((l) => names.set(l.user_id, l.full_name));
  const firstName = (id) => (names.get(id) || 'Leader').split(' ')[0];

  const colors = new Map(); // leader id → [color, text color]
  (team || []).forEach((l) => { if (PALETTE[l.color]) colors.set(l.user_id, PALETTE[l.color]); });
  const spare = Object.keys(PALETTE).filter((k) => ![...colors.values()].includes(PALETTE[k]));
  (team || [])
    .filter((l) => !colors.has(l.user_id))
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
    .forEach((l, i) => colors.set(l.user_id, PALETTE[spare[i % spare.length] || 'gray']));
  const colorOf = (id) => (colors.get(id) || PALETTE.gray)[0];
  const inkOf = (id) => (colors.get(id) || PALETTE.gray)[1];
  // paint something in a leader's color (CSS reads --c and --ci)
  const tint = (node, id) => { node.style.setProperty('--c', colorOf(id)); node.style.setProperty('--ci', inkOf(id)); };
  // my boxes on the grid + the "You're free" key use my color
  const availCard = document.querySelector('.lead-avail');
  availCard.style.setProperty('--me', colorOf(me));

  const grid = document.querySelector('[data-grid]');
  const timeline = document.querySelector('[data-timeline]');
  const legend = document.querySelector('[data-legend]');
  const gridLegend = document.querySelector('[data-grid-legend]');
  const statusEl = document.querySelector('[data-save-status]');
  const copyBtn = document.querySelector('[data-copy-week]');
  const clearBtn = document.querySelector('[data-clear-week]');

  let weekStart = thisWeek();
  let rows = [];               // every leader's blocks this week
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
    const from = fromEt(weekStart, 0).toISOString();
    const to = fromEt(addDays(weekStart, 7), 0).toISOString();
    grid.setAttribute('aria-busy', 'true');
    const { data, error } = await client
      .from('availability')
      .select('id, leader_id, start_at, end_at')
      .gte('start_at', from)
      .lt('start_at', to)
      .order('start_at');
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

  // ---------- The grid ----------
  function build() {
    const end = addDays(weekStart, 6);
    // both week pickers (top of the page and above the grid)
    document.querySelectorAll('[data-week-label]').forEach((n) => { n.textContent = `${monthDayFmt.format(noon(weekStart))} – ${monthDayFmt.format(noon(end))}`; });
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
        box.disabled = start <= now;
        box.setAttribute('aria-label', `${longDayFmt.format(noon(day))}, ${rangeLabel(min, min + CELL)}`);
        const face = el('span');
        const others = [...new Set(rows.filter((x) => x.leader_id !== me && covers(x, start)).map((x) => x.leader_id))];
        others.forEach((id) => { const i = el('i', null, firstName(id)[0]); tint(i, id); face.append(i); });
        // Hover: "Tue, Dec 15" / "6:30 – 7:00 PM" / who else is free
        cell.dataset.tip = [longDayFmt.format(noon(day)), rangeLabel(min, min + CELL), others.length ? `${others.map(firstName).join(', ')} free` : ''].filter(Boolean).join('\n');
        cell.append(box, face);
        grid.append(cell);
        boxes.push(box);
      });
    }
    renderTimeline();
  }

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

  // ---------- Everyone's times: one row per day, hours left to right ----------
  // Each leader with times this week gets a lane (you first), in their color.
  function renderTimeline() {
    const span = GRID_END - GRID_START;
    const pct = (min) => `${((Math.min(Math.max(min, GRID_START), GRID_END) - GRID_START) / span) * 100}%`;
    const label = (id) => (id === me ? 'You' : firstName(id));
    const todayDay = today();
    const now = Date.now();

    legend.replaceChildren();
    [me, ...[...colors.keys()].filter((id) => id !== me && names.has(id))
      .sort((a, b) => names.get(a).localeCompare(names.get(b)))].forEach((id) => {
      const li = el('li');
      const dot = el('i');
      tint(dot, id);
      li.append(dot, label(id));
      legend.append(li);
    });
    // Under the grid: each other leader's initial, as it appears in the boxes
    gridLegend.replaceChildren();
    [...colors.keys()].filter((id) => id !== me && names.has(id))
      .sort((a, b) => names.get(a).localeCompare(names.get(b)))
      .forEach((id) => {
        const key = el('span', 'lead-avail-key');
        const chip = el('i', 'lead-avail-initial', firstName(id)[0]);
        tint(chip, id);
        key.append(chip, `${firstName(id)} is free`);
        gridLegend.append(key);
      });

    timeline.replaceChildren();
    // Hour marks along the top
    const axis = el('div', 'lead-tl-axis');
    const hours = el('div', 'lead-tl-hours');
    for (let min = GRID_START; min <= GRID_END; min += 60) {
      const h = el('span', (min / 60) % 2 ? 'is-odd' : null, hourLabel(min));
      h.style.left = pct(min);
      hours.append(h);
    }
    axis.append(el('span'), hours);
    timeline.append(axis);

    const list = el('ol', 'lead-tl-days');
    for (let i = 0; i < 7; i++) {
      const day = addDays(weekStart, i);
      const li = el('li', `lead-tl-day${day === todayDay ? ' is-today' : ''}${day < todayDay ? ' is-past' : ''}`);
      const head = el('div', 'lead-tl-name');
      head.append(el('span', 'lead-tl-dow', dowFmt.format(noon(day))), el('span', 'lead-tl-date', monthDayFmt.format(noon(day))));
      li.append(head);

      const track = el('div', 'lead-tl-track');
      const from = fromEt(day, 0).getTime();
      const to = fromEt(addDays(day, 1), 0).getTime();
      const dayRows = rows.filter((x) => { const t = new Date(x.start_at).getTime(); return t >= from && t < to; });
      // Pack the bars into as few lanes as the day needs: a bar goes in the
      // first lane where it doesn't overlap (yours first, then by start time)
      const lanes = [];
      const mineFirst = (x) => (x.leader_id === me ? 0 : 1);
      dayRows
        .slice()
        .sort((a, b) => mineFirst(a) - mineFirst(b) || new Date(a.start_at) - new Date(b.start_at))
        .forEach((x) => {
          const s = et(new Date(x.start_at)).min;
          const e = endMinOn(day, new Date(x.end_at));
          let lane = lanes.find((l) => l.spans.every(([ls, le]) => e <= ls || s >= le));
          if (!lane) { lane = { spans: [], el: el('div', 'lead-tl-lane') }; lanes.push(lane); }
          lane.spans.push([s, e]);
          const bar = el('span', `lead-tl-bar${new Date(x.end_at).getTime() <= now ? ' is-past' : ''}`);
          bar.style.left = pct(s);
          bar.style.width = `calc(${pct(e)} - ${pct(s)})`;
          tint(bar, x.leader_id);
          bar.dataset.tip = `${label(x.leader_id)}\n${dowFmt.format(noon(day))}, ${rangeLabel(s, e)}`;
          bar.dataset.name = label(x.leader_id);
          bar.append(el('b', null, label(x.leader_id)), ` ${rangeLabel(s, e)}`);
          lane.el.append(bar);
        });
      if (!lanes.length) track.append(el('span', 'lead-tl-empty', 'No times'));
      lanes.forEach((l) => track.append(l.el));
      li.append(track);
      list.append(li);
    }
    timeline.append(list);
    fitBars();
  }

  // Bars too narrow for their text show just the name, then just the initial
  function fitBars() {
    timeline.querySelectorAll('.lead-tl-bar').forEach((bar) => {
      if (bar.scrollWidth <= bar.clientWidth) return;
      bar.replaceChildren(el('b', null, bar.dataset.name));
      if (bar.scrollWidth > bar.clientWidth) bar.firstChild.textContent = bar.dataset.name[0];
    });
  }
  let fitTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(fitTimer); fitTimer = setTimeout(renderTimeline, 150); });

  // ---------- Invite an applicant ----------
  // Makes their private booking link and emails it to them from the company
  // Gmail (interview-emails Apps Script). The link is also shown here, so it
  // can be copied if the email isn't set up or doesn't go through.
  // The applicant's booking page (/book is the public Get Started page).
  // Live Server on this PC needs the .html.
  const BOOKING_PAGE = ['localhost', '127.0.0.1'].includes(location.hostname) ? '/interview.html' : '/interview';
  const EMAIL_URL = window.M2L_EMAIL_URL || '';
  const inviteForm = document.querySelector('[data-invite-form]');
  const inviteMsg = document.querySelector('[data-invite-msg]');
  const inviteBox = document.querySelector('[data-invite-link]');
  const inviteUrl = document.querySelector('[data-invite-url]');
  const inviteNote = document.querySelector('[data-invite-note]');
  const copyLinkBtn = document.querySelector('[data-invite-copy]');
  const sendBtn = document.querySelector('[data-invite-send]');
  const nameIn = document.querySelector('#invite-name');
  const emailIn = document.querySelector('#invite-email');

  function inviteSay(text, kind) {
    inviteMsg.textContent = text || '';
    inviteMsg.dataset.kind = kind || '';
  }

  // Asks the Apps Script to email the invite. The script checks with Supabase,
  // using this leader's sign-in, that the invite is real before sending.
  async function emailInvite(token) {
    if (!EMAIL_URL) return 'off';
    try {
      const { data } = await client.auth.getSession();
      const jwt = data.session && data.session.access_token;
      if (!jwt) return 'failed';
      // text/plain keeps this a "simple" request, which Apps Script can answer
      const res = await fetch(EMAIL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'invite', access_token: jwt, token }),
      });
      const out = await res.json();
      return out.ok ? 'sent' : 'failed';
    } catch {
      return 'failed';
    }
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
    const { data, error } = await client.rpc('create_interview_invite', { p_name: name, p_email: email });
    if (error || !data || !data.length) {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Send invite';
      inviteSay(error && (error.code === 'PGRST202' || error.code === '42883')
        ? 'Run migration 009 in Supabase to turn this on.'
        : 'Couldn’t create the invite. Check your connection and try again.', 'error');
      return;
    }
    const token = data[0].token;
    const emailed = await emailInvite(token);
    sendBtn.disabled = false;
    sendBtn.textContent = 'Send invite';

    inviteUrl.value = `${location.origin}${BOOKING_PAGE}?t=${encodeURIComponent(token)}`;
    inviteNote.textContent = {
      sent: `Invite emailed to ${email}. Here’s the same link in case they can’t find it. Any older link for this email no longer works.`,
      failed: `The invite for ${name} is ready, but the email didn’t go through. Copy this link and send it to ${email} yourself. Any older link for this email no longer works.`,
      off: `Invite for ${name} is ready. Email isn’t set up yet, so copy this link and send it to ${email} yourself. Any older link for this email no longer works.`,
    }[emailed];
    inviteBox.hidden = false;
    inviteForm.reset();
    window.M2L_APP.refreshNotifications();
  });

  copyLinkBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl.value);
    } catch {
      inviteUrl.select();
      document.execCommand('copy');
    }
    copyLinkBtn.textContent = 'Copied';
    setTimeout(() => { copyLinkBtn.textContent = 'Copy link'; }, 1600);
  });
  inviteUrl.addEventListener('focus', () => inviteUrl.select());

  // ---------- Upcoming interviews ----------
  // Booked on the applicant's /interview page (migration 012). Soonest first.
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

  async function loadInterviews() {
    const { data, error } = await client
      .from('interviews')
      .select('id, leader_id, applicant_name, mode, starts_at, ends_at')
      .is('cancelled_at', null)
      .gte('ends_at', new Date().toISOString())
      .order('starts_at')
      .limit(50);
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
      const who = el('span', 'lead-iv-who');
      const dot = el('i');
      if (iv.leader_id) tint(dot, iv.leader_id);
      who.append(dot, el('span', null, iv.leader_id === me ? 'With you' : `With ${iv.leader_id ? firstName(iv.leader_id) : 'nobody'}`));
      row.append(date, body, who);
      bookedList.append(row);
    });
  }
  loadInterviews();

  // ---------- Week arrows ----------
  const onAll = (sel, fn) => document.querySelectorAll(sel).forEach((n) => n.addEventListener('click', fn));
  onAll('[data-week-prev]', () => { weekStart = addDays(weekStart, -7); disarm(); load(); });
  onAll('[data-week-next]', () => { weekStart = addDays(weekStart, 7); disarm(); load(); });
  onAll('[data-week-today]', () => { weekStart = thisWeek(); disarm(); load(); });
  // Don't lose a change made right before closing the tab
  window.addEventListener('pagehide', () => { if (dirty.size) save(); });

  load();
})();
