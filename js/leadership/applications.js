// Applications: totals, search, status filter and the applicant table.
// Click a column heading to sort. Each row has an invite button; Edit swaps
// it for a delete button. Both ask first, in a popup.
// Click a row to open everything they sent right under it, who invited them,
// their interview time, and shared notes (save on their own). Opening one, or
// pointing at it, marks it seen for you (migration 018), and seen rows grey a
// little, like read mail.
// The Invite button turns into "Invited" / "Booked" so nobody invites twice.
(async () => {
  'use strict';

  const { client, leader } = await window.M2L_APP.start('applications');
  const me = leader.user_id;

  // Order = the order in the status dropdown. Colors live in leadership.css.
  const STATUSES = [
    'New', 'Interview Scheduled', 'Interviewed', 'Offer Sent', 'Hired',
    'Not Selected', 'Withdrew', 'Offer Declined', 'No Show', 'Former Tutor',
  ];
  const IN_PROGRESS = ['New', 'Interview Scheduled', 'Interviewed', 'Offer Sent'];
  const HIRED = ['Hired', 'Former Tutor'];   // former tutors were hired once
  const REJECTED = ['Not Selected'];

  const rowsEl = document.querySelector('[data-rows]');
  const filterWrap = document.querySelector('[data-filter]');
  const filterBtn = document.querySelector('[data-filter-btn]');
  const filterMenu = document.querySelector('[data-filter-menu]');
  const filterOpts = document.querySelector('[data-filter-opts]');
  const filterBadge = document.querySelector('[data-filter-badge]');
  const searchEl = document.querySelector('[data-search]');
  const countEl = document.querySelector('[data-count]');
  const emptyEl = document.querySelector('[data-empty]');
  const tableEl = document.querySelector('.lead-table-wrap');

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  window.M2L_APP.skeleton(rowsEl, { rows: 5, cols: tableEl.querySelectorAll('thead th').length });

  // ---------- Load ----------
  const COLS = 'id, created_at, first_name, last_name, email, phone, town, subjects, math_grades, reading_grades, availability, hours_per_week, drive_time, heard_from, resume_path, resume_name, status, notes';
  const load = (cols) => client
    .from('applications')
    .select(cols)
    .order('created_at', { ascending: false });
  // the job they applied for (migration 015), when the resume was auto-deleted (017)
  async function loadApps() {
    let res = await load(`${COLS}, role, resume_deleted_at`);
    if (res.error && res.error.code === '42703') res = await load(`${COLS}, role`); // before migration 017
    if (res.error && res.error.code === '42703') res = await load(COLS); // before migration 015
    return res;
  }
  // Hired applicants on the Tutors list (migration 028 adds them when marked Hired):
  // application id → tutor id, and email → tutor id for people hired before that
  const asTutor = new Map();
  const tutorByEmail = new Map();
  async function loadTutorLinks() {
    const { data: rows, error: linkError } = await client.from('tutors').select('id, email, application_id');
    if (linkError) return;
    asTutor.clear();
    tutorByEmail.clear();
    rows.forEach((t) => {
      if (t.application_id) asTutor.set(t.application_id, t.id);
      if (t.email) tutorByEmail.set(t.email.trim().toLowerCase(), t.id);
    });
  }
  const tutorOf = (app) => asTutor.get(app.id) || (app.email ? tutorByEmail.get(app.email.trim().toLowerCase()) : null);

  const [{ data, error }] = await Promise.all([loadApps(), loadTutorLinks()]);

  if (error) {
    document.querySelectorAll('[data-stat]').forEach((n) => { n.textContent = '–'; });
    rowsEl.replaceChildren();
    tableEl.hidden = true;
    emptyEl.textContent = 'Couldn’t load applications. Refresh the page to try again.';
    emptyEl.hidden = false;
    return;
  }

  const apps = data;

  const picked = new Set(); // statuses ticked in the Filter menu; none = everyone

  // Applications YOU have opened (each leader has their own; migration 018).
  // Before that migration runs, nothing is marked and opening still works.
  const { data: seenRows, error: seenError } = await client.from('application_views').select('application_id');
  const canMarkSeen = !seenError;
  const seen = new Set((seenRows || []).map((r) => r.application_id));
  const openIds = new Set(); // rows open right now (kept when sorting or filtering)

  // ---------- Invites and interviews for each applicant ----------
  // Matched to the application by its id (set when the invite was sent) or
  // by email. Shows on the Invite button ("Invited", "Booked") and in the
  // opened row, so two leaders don't invite the same person.
  const loadInvites = () => client.from('interview_invites')
    .select('applicant_id, applicant_email, sent_by, created_at, used_at, revoked_at, expires_at')
    .is('revoked_at', null)
    .order('created_at', { ascending: false });
  const loadInterviews = () => client.from('interviews')
    .select('id, applicant_name, applicant_email, leader_id, note_taker_id, mode, starts_at, ends_at')
    .is('cancelled_at', null)
    .order('starts_at', { ascending: false });
  const [{ data: inviteRows }, { data: interviewRows }, team] = await Promise.all([
    loadInvites(), loadInterviews(), window.M2L_APP.team(),
  ]);
  const invites = inviteRows || [];
  const interviews = interviewRows || [];
  const sameEmail = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  // The newest invite still in use, and their newest interview (upcoming or past)
  const inviteFor = (app) => invites.find((i) => i.applicant_id === app.id || sameEmail(i.applicant_email, app.email)) || null;
  const interviewFor = (app) => interviews.find((iv) => sameEmail(iv.applicant_email, app.email)) || null;
  const byWho = (id) => (id === me ? 'you' : id ? team.firstName(id) : 'a leader');
  // Interviewer and note taker as "you and Neena" / "Jerome and Neena" (you first)

  // ---------- Formatting ----------
  const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  const DAY_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const FULL = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  // Invites and interviews: Eastern Time, like the Interviews page
  const ET = 'America/New_York';
  const ET_DAY = new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'short', day: 'numeric' });
  const ET_WHEN = new Intl.DateTimeFormat('en-US', { timeZone: ET, weekday: 'short', month: 'short', day: 'numeric' });
  const ET_TIME = new Intl.DateTimeFormat('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' });
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  // "Thu, Dec 18, 4:00 PM · Virtual · Jerome hosts, Neena takes notes" (the host lets the applicant in)
  const roles = (iv) => [
    iv.leader_id && `${byWho(iv.leader_id)} ${iv.mode === 'virtual' ? 'host' : 'interview'}${iv.leader_id === me ? '' : 's'}`,
    iv.note_taker_id && `${byWho(iv.note_taker_id)} take${iv.note_taker_id === me ? '' : 's'} notes`,
  ].filter(Boolean).join(', ') || 'no leader yet';
  const interviewText = (iv) => {
    const s = new Date(iv.starts_at);
    return `${ET_WHEN.format(s)}, ${ET_TIME.format(s)} · ${iv.mode === 'virtual' ? 'Virtual' : 'In person'} · ${cap(roles(iv))}`;
  };
  const isPast = (iv) => new Date(iv.ends_at) < new Date();
  // An invite link stops working 7 days after its email (migration 035); empty = never
  const expired = (inv) => Boolean(inv && !inv.used_at && inv.expires_at && new Date(inv.expires_at) <= new Date());
  const lastDay = (inv) => ET_WHEN.format(new Date(new Date(inv.expires_at).getTime() - 1)); // it ends at midnight
  const linkText = (inv) => (!inv.used_at && inv.expires_at ? ` · Link ${expired(inv) ? 'expired after' : 'works until'} ${lastDay(inv)}` : '');
  const invitedText = (inv) => `${ET_DAY.format(new Date(inv.created_at))} by ${byWho(inv.sent_by)}`;
  // "Today", "Yesterday", then "Dec 15" (hover shows the exact time)
  const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const applied = (iso) => {
    const d = new Date(iso);
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (dayKey(d) === dayKey(now)) return 'Today';
    if (dayKey(d) === dayKey(yesterday)) return 'Yesterday';
    return (d.getFullYear() === now.getFullYear() ? DAY : DAY_YEAR).format(d);
  };
  const grades = (text) => String(text || '').replace(/ to /, '–');
  const hours = (n) => (n ? `${n} hr${n === '1' ? '' : 's'}` : '—');
  // Minutes from the Apply page; old Google Form answers ("0–10 miles") show as written
  const drive = (n) => (n === '0' ? 'Online only' : /^\d+$/.test(n || '') ? `${n} min` : n || '—');
  const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);
  const name = (a) => `${a.first_name} ${a.last_name}`.trim();

  // ---------- Totals ----------
  // The old Google Form's applicants are rows now too (migration 021), so they count like everyone else
  function renderStats() {
    const count = (list) => data.filter((a) => list.includes(a.status)).length;
    const total = data.length;
    const hired = count(HIRED);
    const rejected = count(REJECTED);
    const { countUp } = window.M2L_APP;
    const set = (key, n) => countUp(document.querySelector(`[data-stat="${key}"]`), n);
    set('total', total);
    set('progress', count(IN_PROGRESS));
    set('hired', hired);
    set('rejected', rejected);

    const weekAgo = Date.now() - 7 * 864e5;
    const thisWeek = data.filter((a) => new Date(a.created_at).getTime() > weekAgo).length;
    document.querySelector('[data-stat-sub="total"]').textContent = `${thisWeek} in the last 7 days`;
    const ofApplicants = (n) => `${n}% of applicants`;
    countUp(document.querySelector('[data-stat-sub="hired"]'), pct(hired, total), ofApplicants);
    countUp(document.querySelector('[data-stat-sub="rejected"]'), pct(rejected, total), ofApplicants);
  }

  // ---------- Filter button: a menu of statuses to tick ----------
  function renderFilters() {
    const counts = {};
    apps.forEach((a) => { counts[a.status] = (counts[a.status] || 0) + 1; });
    filterOpts.replaceChildren();
    STATUSES.forEach((status) => {
      const label = el('label', 'lead-filter-opt');
      const input = el('input');
      input.type = 'checkbox';
      input.value = status;
      input.checked = picked.has(status);
      input.addEventListener('change', () => {
        if (input.checked) picked.add(status); else picked.delete(status);
        updateFilterButton();
        renderRows();
      });
      const dot = el('i', 'lead-dot');
      dot.dataset.status = status;
      label.append(input, dot, el('span', 'lead-filter-name', status), el('span', 'lead-filter-n', String(counts[status] || 0)));
      filterOpts.append(label);
    });
    updateFilterButton();
  }

  function updateFilterButton() {
    filterBadge.textContent = String(picked.size);
    filterBadge.hidden = picked.size === 0;
    filterBtn.classList.toggle('is-on', picked.size > 0);
    filterBtn.setAttribute('aria-label', picked.size ? `Filter: ${picked.size} status${picked.size === 1 ? '' : 'es'} picked` : 'Filter by status');
  }

  const setMenu = (open) => {
    filterMenu.hidden = !open;
    filterBtn.setAttribute('aria-expanded', String(open));
  };
  filterBtn.addEventListener('click', () => setMenu(filterMenu.hidden));
  document.querySelector('[data-filter-clear]').addEventListener('click', () => {
    picked.clear();
    renderFilters();
    renderRows();
  });
  document.addEventListener('click', (e) => { if (!filterWrap.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !filterMenu.hidden) { setMenu(false); filterBtn.focus(); }
  });

  // ---------- Rows ----------
  function statusSelect(app) {
    const select = el('select', 'lead-status-pick');
    select.dataset.dropdownDots = ''; // round color dot on each status
    select.setAttribute('aria-label', `Status for ${name(app)}`);
    const options = STATUSES.includes(app.status) ? STATUSES : [app.status, ...STATUSES];
    options.forEach((s) => {
      const opt = el('option', null, s);
      opt.value = s;
      opt.selected = s === app.status;
      select.append(opt);
    });
    const dd = window.M2L_DROPDOWN.enhance(select); // the site's dropdown (js/dropdown.js)
    select.addEventListener('change', async () => {
      const before = app.status;
      const next = select.value;
      app.status = next;
      select.disabled = true;
      const { error: saveError } = await client.from('applications').update({ status: next }).eq('id', app.id);
      select.disabled = false;
      if (saveError) {
        app.status = before;
        select.value = before;
        dd.sync();
        window.alert('Couldn’t save the new status. Please try again.');
        return;
      }
      renderStats();
      renderFilters();
      // Hired: the database just added them to Tutors. Say so for a moment,
      // and the open row gets a Tutor profile button.
      if (next === 'Hired' || HIRED.includes(before) !== HIRED.includes(next)) {
        await loadTutorLinks();
        tutorLink(app);
      }
      if (next === 'Hired' && before !== 'Hired' && tutorOf(app)) {
        const flash = el('span', 'lead-app-flash', 'Added to Tutors');
        flash.setAttribute('role', 'status');
        dd.wrap.after(flash);
        setTimeout(() => flash.remove(), 5000);
      }
    });
    return dd.wrap;
  }

  function resumeLink(app) {
    const btn = el('button', 'lead-resume');
    btn.type = 'button';
    btn.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg>';
    // The old Google Form didn't take resumes (migration 021)
    if (!app.resume_path) {
      btn.append('View');
      btn.disabled = true;
      btn.title = 'No resume: this person applied on the old Google Form';
      return btn;
    }
    // Resumes delete themselves 3 months after the application (migration 017)
    if (app.resume_deleted_at) {
      btn.append('Deleted');
      btn.disabled = true;
      btn.title = 'Resumes are deleted 3 months after the application';
      return btn;
    }
    btn.append('View');
    btn.title = app.resume_name ? `Open ${app.resume_name}` : 'Open resume';
    btn.addEventListener('click', async () => {
      // Open the tab right away (so it isn't blocked), then point it at the file
      const tab = window.open('', '_blank');
      const { data: link, error: linkError } = await client.storage
        .from('resumes')
        .createSignedUrl(app.resume_path, 60 * 5);
      if (linkError || !link) {
        if (tab) tab.close();
        window.alert('Couldn’t open the resume. Please try again.');
        return;
      }
      // Browsers download Word files instead of showing them, so .doc/.docx open in
      // Microsoft's free Office viewer (it fetches the file through this 5-minute link).
      // PDFs open as they are.
      const word = /\.docx?$/i.test(app.resume_path || '');
      const url = word
        ? `https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(link.signedUrl)}`
        : link.signedUrl;
      if (tab) { tab.opener = null; tab.location = url; } else { location.href = url; }
    });
    return btn;
  }

  function cell(label, ...children) {
    const td = el('td');
    td.dataset.label = label;
    td.append(...children);
    return td;
  }

  function row(app) {
    const tr = el('tr', 'lead-app-row');
    tr.classList.toggle('is-seen', seen.has(app.id));
    // Not opened yet: an orange bar down its left edge (CSS). Pointing at it
    // marks it seen, like Notifications, and the bar fades
    if (canMarkSeen && !seen.has(app.id)) {
      tr.classList.add('is-unread');
      tr.addEventListener('mouseenter', () => { tr.classList.add('is-seen'); markSeen(app); }, { once: true });
    }

    // The name is the open/close button (for the keyboard); clicking anywhere
    // on the row that isn't a button, link or the status dropdown does the same
    const who = el('div', 'lead-app-who');
    const nameEl = el('button', 'lead-app-name', name(app));
    nameEl.type = 'button';
    // Arrow after the name: down = "opens", turns up while open
    nameEl.insertAdjacentHTML('beforeend', '<svg class="icon lead-app-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
    nameEl.setAttribute('aria-expanded', 'false');
    // Screen readers hear "Not opened yet" while the bar shows
    if (canMarkSeen) who.append(el('span', 'sr-only lead-unread-text', 'Not opened yet. '));
    who.append(nameEl, el('span', 'lead-app-email', app.email));
    tr.addEventListener('click', (e) => {
      const hit = e.target.closest('button, a, input, select, .dd');
      if (hit && hit !== nameEl) return; // their own buttons do their own thing
      if (String(window.getSelection()).trim()) return; // they were selecting text to copy
      toggle(app, tr);
    });

    // Applied: the day, and the time under it in gray (like Notifications)
    const when = el('time', 'lead-app-when');
    when.append(el('span', null, applied(app.created_at)), el('span', 'lead-app-muted', ET_TIME.format(new Date(app.created_at))));
    when.dateTime = app.created_at;
    when.title = FULL.format(new Date(app.created_at));

    // Grades column: just the grade ranges ("Math 6–12", "Reading K–5"); hover for the full list
    const subjects = el('div', 'lead-app-subjects');
    const list = app.subjects || [];
    const levels = [
      app.math_grades && `Math ${grades(app.math_grades)}`,
      app.reading_grades && `Reading ${grades(app.reading_grades)}`,
    ].filter(Boolean);
    if (levels.length) levels.forEach((text) => subjects.append(el('span', null, text)));
    else subjects.append(el('span', null, list.length ? list.slice(0, 2).join(', ') + (list.length > 2 ? ` +${list.length - 2}` : '') : '—'));
    if (list.length) subjects.title = list.join(', ');

    tr.append(
      cell('Name', who),
      cell('Role', app.role || '—'), // which job they applied for
      cell('Applied', when),
      cell('Grades', subjects),
      cell('Hours/week', hours(app.hours_per_week)),
      cell('Travel', drive(app.drive_time)),
      cell('Resume', resumeLink(app)),
      cell('Status', statusSelect(app)),
      cell('Actions', rowActions(app)),
    );
    tr.dataset.id = app.id; // a notification's link opens this row
    tr.dataset.search = [name(app), app.role, app.email, app.town, app.phone, (app.phone || '').replace(/\D/g, ''), ...(app.subjects || []), app.notes || '']
      .join(' ').toLowerCase();
    return tr;
  }

  // ---------- Open a row: everything they sent, right under it ----------
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function toggle(app, tr) {
    const btn = tr.querySelector('.lead-app-name');
    const open = tr.nextElementSibling && tr.nextElementSibling.classList.contains('lead-app-detail')
      ? tr.nextElementSibling : null;
    if (open && open.classList.contains('is-open')) {
      if (unsavedNotes.has(app.id)) unsavedNotes.get(app.id)(); // closing right after typing
      openIds.delete(app.id);
      tr.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
      open.classList.remove('is-open');
      if (reduceMotion.matches) open.remove();
      else {
        open.addEventListener('transitionend', () => open.remove(), { once: true });
        setTimeout(() => open.remove(), 500); // in case the slide never runs
      }
      tr.classList.toggle('is-seen', seen.has(app.id));
      return;
    }
    if (open) open.remove(); // was still closing
    openIds.add(app.id);
    tr.classList.add('is-open');
    if (canMarkSeen) tr.classList.add('is-seen'); // the dot goes right away
    btn.setAttribute('aria-expanded', 'true');
    const panel = detail(app, tr);
    tr.after(panel);
    panel.getBoundingClientRect(); // start closed, so it slides open
    panel.classList.add('is-open');
    markSeen(app);
  }

  async function markSeen(app) {
    if (!canMarkSeen || seen.has(app.id)) return;
    seen.add(app.id);
    const { error: markError } = await client.from('application_views').insert({ application_id: app.id });
    if (markError && markError.code !== '23505') seen.delete(app.id); // 23505: already marked
  }

  // Availability arrives as one entry per free hour: "Mon 3 PM" = 3–4 PM
  const WEEK = [['Sun', 'Sunday'], ['Mon', 'Monday'], ['Tue', 'Tuesday'], ['Wed', 'Wednesday'], ['Thu', 'Thursday'], ['Fri', 'Friday'], ['Sat', 'Saturday']];
  const FIRST_HOUR = 8;  // same hours as the Apply page: 8 AM to 9 PM
  const LAST_HOUR = 20;
  const hourText = (h) => `${h % 12 || 12} ${h < 12 || h === 24 ? 'AM' : 'PM'}`;

  const SPAN = LAST_HOUR + 1 - FIRST_HOUR; // 13 hours across each day's bar
  const atHour = (h) => `${((h - FIRST_HOUR) / SPAN) * 100}%`;

  // A day's free hours joined into blocks: [[14, 21]] = 2 PM to 9 PM
  function freeBlocks(free, day) {
    const blocks = [];
    let start = null;
    for (let h = FIRST_HOUR; h <= LAST_HOUR + 1; h++) {
      const on = h <= LAST_HOUR && free.has(`${day} ${hourText(h)}`);
      if (on && start === null) start = h;
      if (!on && start !== null) { blocks.push([start, h]); start = null; }
    }
    return blocks;
  }
  // "2–9 PM", or "11 AM – 2 PM" when it crosses noon
  const blockText = ([a, b]) => {
    const x = hourText(a);
    const y = hourText(b);
    return x.slice(-2) === y.slice(-2) ? `${x.slice(0, -3)}–${y}` : `${x} – ${y}`;
  };

  // One line per day: a bar from 8 AM to 9 PM with their free hours in
  // orange, and the same hours in words next to it
  function availabilityWeek(list) {
    const free = new Set(list);
    const week = el('div', 'lead-week-mini');
    WEEK.forEach(([short, long]) => {
      const blocks = freeBlocks(free, short);
      if (!blocks.length) return; // not free at all that day: leave the day out
      const day = el('div', 'lead-week-mini-day');
      const name = el('span', 'lead-week-mini-name', short);
      name.title = long;
      const track = el('span', 'lead-week-mini-track');
      track.setAttribute('aria-hidden', 'true');
      blocks.forEach(([a, b]) => {
        const bar = el('i');
        bar.style.left = atHour(a);
        bar.style.width = `${((b - a) / SPAN) * 100}%`;
        track.append(bar);
      });
      day.append(name, track, el('span', 'lead-week-mini-text', blocks.map(blockText).join(', ')));
      week.append(day);
    });
    const axis = el('div', 'lead-week-mini-day lead-week-mini-axis');
    axis.setAttribute('aria-hidden', 'true');
    const hours = el('span', 'lead-week-mini-hours');
    [8, 12, 16, 20].forEach((h) => {
      const tick = el('span', null, hourText(h));
      tick.style.left = atHour(h);
      hours.append(tick);
    });
    axis.append(el('span'), hours, el('span'));
    week.append(axis);
    return week;
  }

  const phoneText = (p) => {
    const d = String(p || '').replace(/\D/g, '');
    return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : p;
  };

  // ---------- Notes: one shared box per applicant, saves on its own ----------
  const NOTES_DELAY = 800; // save this long after the last key
  const unsavedNotes = new Map(); // application id → save now
  function notesBox(app) {
    const wrap = el('section', 'lead-app-sec lead-app-notes');
    const head = el('div', 'lead-app-notes-head');
    const label = el('label', 'lead-app-sec-title', 'Notes');
    label.htmlFor = `notes-${app.id}`;
    const state = el('span', 'lead-app-notes-state');
    state.setAttribute('aria-live', 'polite');
    head.append(label, state);

    const box = el('textarea', 'lead-app-notes-box');
    box.id = label.htmlFor;
    box.rows = 3;
    box.maxLength = 4000;
    box.placeholder = 'For the whole team: how the interview went, anything to remember…';
    box.value = app.draft != null ? app.draft : (app.notes || ''); // what they typed survives a redraw

    let timer = null;
    let queue = Promise.resolve(); // one save at a time, in order
    const save = () => {
      clearTimeout(timer);
      unsavedNotes.delete(app.id);
      queue = queue.then(async () => {
        const text = box.value.trim() ? box.value : null;
        if (text === (app.notes || null)) return;
        state.textContent = 'Saving…';
        state.classList.remove('is-error');
        const { error: saveError } = await client.from('applications').update({ notes: text }).eq('id', app.id);
        if (saveError) {
          state.textContent = 'Couldn’t save. It tries again when you click outside the box.';
          state.classList.add('is-error');
          return;
        }
        app.notes = text;
        if (app.draft === box.value) app.draft = null; // nothing newer typed meanwhile
        state.textContent = 'Saved';
      });
      return queue;
    };
    box.addEventListener('input', () => {
      app.draft = box.value;
      clearTimeout(timer);
      state.textContent = '';
      unsavedNotes.set(app.id, save);
      timer = setTimeout(save, NOTES_DELAY);
    });
    box.addEventListener('blur', save);

    wrap.append(head, box);
    return wrap;
  }
  // Closing the tab right after typing still saves
  window.addEventListener('pagehide', () => unsavedNotes.forEach((save) => save()));

  function detail(app, row) {
    const tr = el('tr', 'lead-app-detail');
    const td = el('td');
    td.colSpan = [...tableEl.querySelectorAll('thead th')].filter((th) => getComputedStyle(th).display !== 'none').length;
    const slide = el('div', 'lead-app-slide'); // grows from 0 to its full height
    const more = el('div', 'lead-app-more');

    const section = (title, ...kids) => {
      const s = el('section', 'lead-app-sec');
      s.append(el('h3', 'lead-app-sec-title', title), ...kids);
      return s;
    };
    const facts = (pairs) => {
      const dl = el('dl', 'lead-app-facts');
      pairs.forEach(([label, value]) => {
        const dd = el('dd');
        dd.append(value || '—');
        dl.append(el('dt', null, label), dd);
      });
      return dl;
    };
    const link = (href, text) => {
      const a = el('a', null, text);
      a.href = href;
      return a;
    };

    const subjects = el('ul', 'tags lead-app-tags');
    (app.subjects || []).forEach((s) => subjects.append(el('li', null, s)));
    if (!subjects.children.length) subjects.append(el('li', null, 'None picked'));

    const list = app.availability || [];
    const hoursFree = list.length;

    // Interview: who invited them and when, and the time they booked
    const inv = inviteFor(app);
    const iv = interviewFor(app);
    const interview = iv || inv
      ? facts([
        ['Invited', inv ? invitedText(inv) + (iv && !isPast(iv) ? '' : linkText(inv)) : 'Yes'],
        [iv && isPast(iv) ? 'Interviewed' : 'Interview', iv ? interviewText(iv) : 'Not booked yet'],
      ])
      : el('p', 'lead-app-muted', 'Not invited yet.');
    // Reschedule / Change who / Cancel, until it starts (interview-actions.js, migration 024)
    const ivActions = iv && new Date(iv.starts_at) > new Date()
      ? window.M2L_IVACT.buttons(client, iv, { team, done: () => { refresh(); window.M2L_APP.refreshNotifications(); } })
      : null;

    // "Availability", the weekly total under it, then only the days they're free
    const week = hoursFree
      ? section('Availability', el('p', 'lead-app-week-total', `${hoursFree} hour${hoursFree === 1 ? '' : 's'} a week`), availabilityWeek(list))
      : section('Availability', el('p', 'lead-app-muted', 'No hours picked.'));
    week.classList.add('lead-app-avail'); // full width on medium screens

    const first = el('div', 'lead-app-col'); // Contact with Interview under it
    first.append(
      section('Contact', facts([
        ['Email', link(`mailto:${app.email}`, app.email)],
        ['Phone', app.phone ? link(`tel:${String(app.phone).replace(/[^\d+]/g, '')}`, phoneText(app.phone)) : null],
        ['Lives in', app.town],
        ['Applied', FULL.format(new Date(app.created_at))],
        ['Heard about us', app.heard_from],
      ])),
      ivActions ? section('Interview', interview, ivActions) : section('Interview', interview),
    );

    more.append(
      first,
      section('Teaching',
        subjects,
        facts([
          ['Math grades', app.math_grades ? grades(app.math_grades) : null],
          ['Reading/writing', app.reading_grades ? grades(app.reading_grades) : null],
          ['Hours a week', hours(app.hours_per_week)],
          ['Max travel time', drive(app.drive_time)],
        ])),
      week,
      notesBox(app),
    );

    // A plain Close button at the end, so nobody has to know the row itself closes it
    const foot = el('div', 'lead-app-foot');
    const close = el('button', 'lead-resume lead-app-close');
    close.type = 'button';
    close.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>';
    close.append('Close');
    close.setAttribute('aria-label', `Close ${name(app)}’s details`);
    close.addEventListener('click', () => {
      toggle(app, row);
      // A long panel may have scrolled the row off the top: bring it back
      if (row.getBoundingClientRect().top < 0) row.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      row.querySelector('.lead-app-name').focus({ preventScroll: true });
    });
    // Hired: a button to their Tutor profile, before Close
    const holder = el('span', 'lead-inq-client');
    holder.dataset.tutorLink = app.id;
    tutorLink(app, holder);
    foot.append(holder, close);
    more.append(foot);

    slide.append(more);
    td.append(slide);
    tr.append(td);
    return tr;
  }

  // Tutor profile button in the open row (hired applicants who are on the Tutors list)
  function tutorLink(app, holder = rowsEl.querySelector(`[data-tutor-link="${CSS.escape(app.id)}"]`)) {
    if (!holder) return;
    holder.replaceChildren();
    const tutorId = HIRED.includes(app.status) ? tutorOf(app) : null;
    if (!tutorId) return;
    const a = el('a', 'lead-resume');
    a.href = `/leadership/tutor?id=${tutorId}`;
    a.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
    a.append('Tutor profile');
    holder.append(a);
  }

  // ---------- Row buttons: invite to an interview, delete ----------
  function iconButton(cls, label, tip, paths) {
    const btn = el('button', `lead-row-btn ${cls}`);
    btn.type = 'button';
    btn.setAttribute('aria-label', label);
    btn.dataset.tip = tip;
    btn.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
    return btn;
  }
  function rowActions(app) {
    const wrap = el('div', 'lead-row-actions');
    wrap.append(inviteButton(app), deleteButton(app));
    return wrap;
  }

  // ---------- Invite to an interview (same as on the Interviews page; asks first) ----------
  const ivDialog = document.querySelector('[data-invite-dialog]');
  const ivTitle = document.querySelector('[data-invite-title]');
  const ivText = document.querySelector('[data-invite-text]');
  const ivError = document.querySelector('[data-invite-error]');
  const ivAsk = document.querySelector('[data-invite-ask]');
  const ivDone = document.querySelector('[data-invite-done]');
  const ivSend = document.querySelector('[data-invite-send]');
  const ivCancel = document.querySelector('[data-invite-cancel]');
  const ivNote = document.querySelector('[data-invite-note]');
  const ivUrl = document.querySelector('[data-invite-url]');
  let inviting = null;
  let ivBusy = false;
  const firstName = (app) => (app.first_name || '').trim() || name(app);

  function inviteButton(app) {
    // A pill with a word, like "View": the envelope alone read as "send an email"
    // Five states:
    //   Invite       never invited
    //   Invited      invited, no time picked yet: can re-send (popup warns; old link stops)
    //   Expired      invited, but they didn't book within 7 days: can re-send
    //   Booked       an interview is coming up: no new invite (that would let them
    //                book twice); clicking opens their row, which shows the time
    //   Invite       (again) their interview is over, or the booking was cancelled;
    //                the popup says so
    const inv = inviteFor(app);
    const iv = interviewFor(app);
    const upcoming = iv && !isPast(iv) ? iv : null;
    const waiting = !upcoming && inv && !inv.used_at ? inv : null; // invited, not booked
    const late = expired(waiting); // their link ran out
    const again = !upcoming && !waiting && (iv || inv);
    const btn = el('button', 'lead-resume lead-row-invite');
    btn.type = 'button';
    const ENVELOPE = '<path d="M3 6h18v12H3z"/><path d="m3 7 9 6 9-6"/>';
    const CHECK = '<path d="m5 12.5 4.5 4.5L19 7.5"/>';
    btn.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${upcoming || (waiting && !late) ? CHECK : ENVELOPE}</svg>`;
    btn.append(upcoming ? 'Booked' : late ? 'Expired' : waiting ? 'Invited' : 'Invite'); // short words keep the rows tidy
    btn.classList.toggle('is-done', Boolean(upcoming || (waiting && !late)));
    const status = upcoming ? `Interview ${interviewText(upcoming)}`
      : waiting ? `Invited ${invitedText(waiting)}, not booked yet${linkText(waiting)}`
        : iv ? `Interviewed ${interviewText(iv)}` : '';
    if (status) btn.dataset.tip = status;

    if (upcoming) {
      btn.setAttribute('aria-label', `${status}. Show ${name(app)}’s details`);
      btn.addEventListener('click', () => {
        const tr = btn.closest('tr');
        if (!tr.classList.contains('is-open')) toggle(app, tr);
      });
      return btn;
    }

    btn.setAttribute('aria-label', status ? `${status}. Invite ${name(app)} again` : `Invite ${name(app)} to an interview`);
    btn.addEventListener('click', () => {
      inviting = app;
      ivTitle.textContent = waiting || again ? `Invite ${firstName(app)} again?` : `Invite ${firstName(app)} to an interview?`;
      ivText.textContent = late
        ? `${firstName(app)}’s link expired after ${lastDay(waiting)}, and they hadn’t booked. A new invite emails ${app.email} a fresh link.`
        : waiting
        ? `${cap(byWho(waiting.sent_by))} already invited ${firstName(app)} on ${ET_DAY.format(new Date(waiting.created_at))}. A new invite emails ${app.email} a fresh link, and the old link stops working.`
        : iv
          ? `${firstName(app)} had an interview on ${ET_WHEN.format(new Date(iv.starts_at))}. A new invite emails ${app.email} a link to book another time.`
          : again
            ? `${firstName(app)}’s booking was cancelled. A new invite emails ${app.email} a link to pick a new time.`
            : `We’ll email ${app.email} a private link to pick one of the open interview times.`;
      ivError.textContent = '';
      ivAsk.hidden = false;
      ivDone.hidden = true;
      ivDialog.showModal();
      ivCancel.focus();
    });
    return btn;
  }

  const closeInvite = () => { if (!ivBusy) ivDialog.close(); };
  ivCancel.addEventListener('click', closeInvite);
  document.querySelector('[data-invite-close]').addEventListener('click', closeInvite);
  ivDialog.addEventListener('cancel', (e) => { if (ivBusy) e.preventDefault(); }); // Escape
  ivDialog.addEventListener('click', (e) => { if (e.target === ivDialog) closeInvite(); }); // click outside the box
  window.M2L_INVITES.copyButton(document.querySelector('[data-invite-copy]'), ivUrl);

  ivSend.addEventListener('click', async () => {
    if (!inviting || ivBusy) return;
    const app = inviting;
    ivBusy = true;
    ivSend.disabled = true;
    ivCancel.disabled = true;
    ivSend.textContent = 'Sending…';
    ivError.textContent = '';
    const sent = await window.M2L_INVITES.send(client, firstName(app), app.email);
    ivBusy = false;
    ivSend.disabled = false;
    ivCancel.disabled = false;
    ivSend.textContent = 'Send invite';
    if (sent.error) { ivError.textContent = sent.error; return; }
    // The row now says "Invited" (and the opened row who sent it), without a reload
    invites.unshift({ applicant_id: app.id, applicant_email: app.email, sent_by: me, created_at: new Date().toISOString(), used_at: null, revoked_at: null });
    renderRows();
    ivTitle.textContent = sent.emailed === 'sent' ? 'Invite sent' : 'Invite ready';
    ivNote.textContent = sent.note;
    ivUrl.value = sent.link;
    ivAsk.hidden = true;
    ivDone.hidden = false;
    document.querySelector('[data-invite-close]').focus();
  });

  // ---------- Edit mode: each row's invite button becomes a delete button ----------
  const editBtn = document.querySelector('[data-edit-btn]');
  const appsSection = document.querySelector('.lead-apps');
  editBtn.addEventListener('click', () => {
    const on = !appsSection.classList.contains('is-editing');
    appsSection.classList.toggle('is-editing', on);
    editBtn.setAttribute('aria-pressed', String(on));
    document.querySelector('[data-edit-label]').textContent = on ? 'Done' : 'Edit';
  });

  // ---------- Delete (asks first, in a popup) ----------
  const dialog = document.querySelector('[data-delete-dialog]');
  const dialogTitle = document.querySelector('[data-delete-title]');
  const dialogError = document.querySelector('[data-delete-error]');
  const confirmBtn = document.querySelector('[data-delete-confirm]');
  const cancelBtn = document.querySelector('[data-delete-cancel]');
  let deleting = null; // the application the popup is about
  let busy = false;

  function deleteButton(app) {
    const btn = iconButton('lead-row-delete', `Delete ${name(app)}’s application`, 'Delete',
      '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>');
    btn.addEventListener('click', () => {
      deleting = app;
      dialogTitle.textContent = `Delete ${name(app)}’s application?`;
      dialogError.textContent = '';
      dialog.showModal();
      cancelBtn.focus(); // the safe choice is the default
    });
    return btn;
  }

  const closeDialog = () => { if (!busy) dialog.close(); };
  cancelBtn.addEventListener('click', closeDialog);
  dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); }); // Escape
  dialog.addEventListener('click', (e) => { if (e.target === dialog) closeDialog(); }); // click outside the box

  confirmBtn.addEventListener('click', async () => {
    if (!deleting || busy) return;
    const app = deleting;
    busy = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    confirmBtn.textContent = 'Deleting…';
    dialogError.textContent = '';

    const { data: gone, error: delError } = await client.from('applications').delete().eq('id', app.id).select('id');
    if (!delError && gone && gone.length && app.resume_path) {
      // The file is private and nothing else points at it; if this fails it just stays hidden in storage
      await client.storage.from('resumes').remove([app.resume_path]);
    }

    busy = false;
    confirmBtn.disabled = false;
    cancelBtn.disabled = false;
    confirmBtn.textContent = 'Delete';
    if (delError || !gone || !gone.length) {
      dialogError.textContent = delError && delError.code !== '42501'
        ? 'Couldn’t delete it. Please try again.'
        : 'Couldn’t delete it. Run migration 016 in Supabase first.';
      return;
    }
    // Found by id: a live update may have swapped the list meanwhile
    const at = apps.findIndex((x) => x.id === app.id);
    if (at !== -1) apps.splice(at, 1);
    dialog.close();
    renderStats();
    renderFilters();
    renderRows();
  });

  // ---------- Sorting: click a column heading; click again to flip ----------
  const num = (v) => (v == null || v === '' || Number.isNaN(parseFloat(v)) ? null : parseFloat(v));
  const SORTS = {
    name: { first: 'asc', value: (a) => name(a).toLowerCase() },
    role: { first: 'asc', value: (a) => (a.role || '').toLowerCase() || null },
    applied: { first: 'desc', value: (a) => new Date(a.created_at).getTime() },
    hours: { first: 'asc', value: (a) => num(a.hours_per_week) },
    drive: { first: 'asc', value: (a) => num(a.drive_time) },
    status: { first: 'asc', value: (a) => (STATUSES.includes(a.status) ? STATUSES.indexOf(a.status) : STATUSES.length) },
  };
  let sortKey = 'applied';
  let sortDir = 'desc'; // newest first, like before

  function sorted(list) {
    const { value } = SORTS[sortKey];
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1; // blanks always last
      if (vb == null) return -1;
      if (va < vb) return -dir;
      if (va > vb) return dir;
      return new Date(b.created_at) - new Date(a.created_at); // ties: newest first
    });
  }

  const sortHeads = [...document.querySelectorAll('th[data-sort]')];
  sortHeads.forEach((th) => {
    const btn = el('button', 'lead-sort');
    btn.type = 'button';
    btn.append(th.textContent);
    btn.insertAdjacentHTML('beforeend', '<svg class="icon lead-sort-icon" viewBox="0 0 24 24" aria-hidden="true"><path class="lead-sort-up" d="m8 10 4-4 4 4"/><path class="lead-sort-down" d="m8 14 4 4 4-4"/></svg>');
    th.replaceChildren(btn);
    btn.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (key === sortKey) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      else { sortKey = key; sortDir = SORTS[key].first; }
      renderRows();
    });
  });
  function updateSortHeads() {
    sortHeads.forEach((th) => {
      if (th.dataset.sort === sortKey) th.setAttribute('aria-sort', sortDir === 'asc' ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
  }

  function renderRows() {
    const q = searchEl.value.trim().toLowerCase();
    rowsEl.replaceChildren();
    updateSortHeads();
    // Only one job so far: the Role column would say the same on every row
    tableEl.querySelector('table').classList.toggle('no-role', new Set(apps.map((a) => a.role || '')).size <= 1);
    const shown = sorted(apps.filter((a) => picked.size === 0 || picked.has(a.status)))
      .map((app) => [app, row(app)])
      .filter(([, tr]) => !q || tr.dataset.search.includes(q));
    shown.forEach(([app, tr]) => {
      rowsEl.append(tr);
      if (!openIds.has(app.id)) return;
      // Was open before sorting / filtering: stays open (no slide this time)
      const panel = detail(app, tr);
      panel.classList.add('is-open');
      tr.classList.add('is-open');
      tr.querySelector('.lead-app-name').setAttribute('aria-expanded', 'true');
      rowsEl.append(panel);
    });

    tableEl.hidden = shown.length === 0;
    emptyEl.hidden = shown.length > 0;
    emptyEl.textContent = apps.length === 0 ? 'No applications yet. They show up here as soon as someone applies on the Apply page.' : 'No applicants match.';
    countEl.textContent = shown.length === apps.length
      ? `${apps.length} total`
      : `${shown.length} of ${apps.length}`;
  }

  searchEl.addEventListener('input', renderRows);
  renderStats();
  renderFilters();
  renderRows();

  // ---------- Opened from a notification: /leadership/applications?open=ID ----------
  // That person's row opens (and counts as seen), even if a search or filter would hide it
  (function openFromLink() {
    const id = new URLSearchParams(location.search).get('open');
    if (!id) return;
    history.replaceState(null, '', location.pathname); // only once, not on every refresh
    const app = apps.find((a) => a.id === id);
    if (!app) return;
    searchEl.value = '';
    if (picked.size && !picked.has(app.status)) { picked.clear(); renderFilters(); }
    renderRows();
    const tr = rowsEl.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
    if (!tr) return;
    if (!tr.classList.contains('is-open')) toggle(app, tr);
    // Jump there now, and again once the details have slid open (before that
    // the page may be too short to bring the row to the top)
    const jump = () => tr.scrollIntoView({ block: 'start', behavior: 'instant' });
    jump();
    const panel = tr.nextElementSibling;
    let done = false;
    const after = () => { if (!done) { done = true; jump(); } };
    if (panel) panel.addEventListener('transitionend', after, { once: true });
    setTimeout(after, 700); // in case the slide never runs
  })();

  // ---------- Live updates (no refreshing needed) ----------
  // When something happens (someone applies, an invite goes out, an interview
  // is booked or cancelled), app.js tells this page and it reloads the list.
  // Open rows stay open and notes being typed are kept. While you're typing in
  // a row or have its status menu open, the redraw waits until you're done.
  const replace = (list, rows) => list.splice(0, list.length, ...rows);
  async function refresh() {
    const [fresh, inv, ivs, views] = await Promise.all([
      loadApps(), loadInvites(), loadInterviews(),
      canMarkSeen ? client.from('application_views').select('application_id') : Promise.resolve({ data: [] }),
      loadTutorLinks(),
    ]);
    if (fresh.error) return; // try again next time
    const old = new Map(apps.map((a) => [a.id, a]));
    replace(apps, fresh.data.map((r) => {
      const a = old.get(r.id);
      if (!a) return r;
      const typing = a.draft != null; // notes not saved yet: keep what's on screen
      const notes = a.notes;
      Object.assign(a, r); // same object, so an open dialog still points at it
      if (typing) a.notes = notes;
      return a;
    }));
    if (!inv.error) replace(invites, inv.data || []);
    if (!ivs.error) replace(interviews, ivs.data || []);
    (views.data || []).forEach((v) => seen.add(v.application_id));
    redraw();
  }

  let redrawLater = false;
  function userBusy() {
    const a = document.activeElement;
    if (a && rowsEl.contains(a) && a.matches('textarea, input')) return true;
    return !!rowsEl.querySelector('.dd.is-open');
  }
  function redraw() {
    if (userBusy()) { redrawLater = true; return; }
    redrawLater = false;
    // Keep the keyboard where it was (the row's name button, if it had it)
    const focused = document.activeElement && document.activeElement.closest && document.activeElement.closest('.lead-app-name');
    const focusName = focused ? focused.textContent : null;
    renderStats();
    renderFilters();
    renderRows();
    if (focusName) {
      const again = [...rowsEl.querySelectorAll('.lead-app-name')].find((b) => b.textContent === focusName);
      if (again) again.focus({ preventScroll: true });
    }
  }
  // Done typing or picking: catch up on what came in meanwhile
  const catchUp = () => setTimeout(() => { if (redrawLater && !userBusy()) redraw(); }, 0);
  document.addEventListener('focusout', catchUp);
  document.addEventListener('click', catchUp);
  window.M2L_APP.onActivity(refresh);
})();
