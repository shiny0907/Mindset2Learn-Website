// Leadership home: greeting, at-a-glance boxes, graph, latest notifications, team pill, everyone's times.
(async () => {
  'use strict';

  const { leader, client } = await window.M2L_APP.start('home');

  // "Good morning / afternoon / evening", by the time on the visitor's device
  const hour = new Date().getHours();
  const timeOfDay = hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : 'evening';
  document.querySelector('[data-greeting]').textContent = `Good ${timeOfDay}, ${leader.full_name.split(' ')[0]}`;

  growth(); // the graph (and the Clients/Tutors boxes) load on their own, alongside everything else
  newApplications();
  everyoneTimes();
  latestNotes();
  crew();

  // ---------- Leadership team pill (top right): stacked faces, opens the full list ----------
  async function crew() {
    const wrap = document.querySelector('[data-crew]');
    const btn = document.querySelector('[data-crew-btn]');
    const menu = document.querySelector('[data-crew-menu]');
    const faces = document.querySelector('[data-faces]');
    const list = document.querySelector('[data-team]');

    const setMenu = (open) => {
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    };
    btn.addEventListener('click', () => setMenu(menu.hidden));
    document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) setMenu(false); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden) { setMenu(false); btn.focus(); }
    });

    const load = (columns) => client.from('leaders').select(columns).order('full_name');
    let { data: team, error } = await load('user_id, full_name, email, role');
    // Before migration 004 there's no role column
    if (error && error.code === '42703') ({ data: team, error } = await load('user_id, full_name, email'));
    if (error) {
      faces.replaceChildren();
      list.innerHTML = '<li class="lead-team-empty">Couldn’t load the team list.</li>';
      return;
    }
    team.sort((a, b) => window.M2L_APP.byName(a.full_name, b.full_name));
    const span = (cls, text) => {
      const el = document.createElement('span');
      el.className = cls;
      el.textContent = text;
      return el;
    };
    const face = (person) => window.M2L_APP.avatar(person.full_name || person.email, person.user_id);

    // Up to 5 faces on the pill; "+N" if there are more
    faces.replaceChildren(...team.slice(0, 5).map(face));
    if (team.length > 5) faces.append(span('lead-avatar lead-faces-more', `+${team.length - 5}`));
    btn.setAttribute('aria-label', `Leadership team, ${team.length} ${team.length === 1 ? 'person' : 'people'}`);

    list.replaceChildren();
    team.forEach((person) => {
      const li = document.createElement('li');
      const who = span('lead-team-who', '');
      const text = span('lead-team-text', '');
      text.append(span('lead-team-name', person.full_name));
      if (person.role) text.append(span('lead-team-role', person.role));
      who.append(face(person), text);
      li.append(who);
      list.append(li);
    });
  }

  // ---------- Latest notifications (next to the graph) ----------
  async function latestNotes() {
    const listEl = document.querySelector('[data-notes]');
    const emptyEl = document.querySelector('[data-notes-empty]');
    window.M2L_APP.skeleton(listEl, { rows: 4, lead: 'circle', cls: 'lead-note' });
    const draw = async () => {
      const { error, count } = await window.M2L_NOTES.show(client, leader.user_id, listEl, { limit: 15 });
      if (error) {
        listEl.replaceChildren();
        emptyEl.hidden = false;
        emptyEl.textContent = 'Couldn’t load notifications. Refresh to try again.';
        return false;
      }
      emptyEl.hidden = count > 0;
      return true;
    };
    // New events show up on their own (app.js checks every 20 seconds)
    if (await draw()) window.M2L_APP.onActivity(draw);
  }

  // ---------- Tutors & clients graph ----------
  async function growth() {
    const host = document.querySelector('[data-chart]');
    const note = document.querySelector('[data-chart-note]');
    const [{ data, error }, live] = await Promise.all([
      client.from('headcounts').select('day, tutors, clients').order('day'),
      client.from('clients').select('tutor_ids').eq('status', 'current'),
    ]);

    let rows = error ? [] : data;
    // Today's numbers straight from the Clients list (the saved count runs hourly):
    // clients = current clients, tutors = tutors with at least one current client
    if (!live.error) {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
      const now = { day, clients: live.data.length, tutors: new Set(live.data.flatMap((c) => c.tutor_ids)).size };
      rows = rows.filter((r) => r.day !== day).concat(now);
    }
    glanceCounts(rows);
    // Until there are 2 real days to connect, show made-up example numbers (and say so)
    if (rows.length < 2) {
      note.hidden = false;
      note.textContent = error && error.code === '42P01'
        ? 'Example data. Real numbers appear once the daily count is set up.'
        : rows.length === 1
          ? `Example data. Counting started ${new Date(`${rows[0].day}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}; the real graph appears tomorrow.`
          : 'Example data. Real numbers appear once the daily count is set up.';
      rows = exampleRows();
    }

    const chart = window.M2L_GROWTH.mount(host, rows);
    const buttons = [...document.querySelectorAll('[data-range]')];
    const last = rows[rows.length - 1];

    const showRange = (btn) => {
      buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      const value = btn.dataset.range;
      const shown = chart.setRange(value === 'all' ? 'all' : Number(value));
      const first = shown[0];
      ['tutors', 'clients'].forEach((key) => {
        document.querySelector(`[data-now="${key}"]`).textContent = last[key];
        const diff = last[key] - first[key];
        const el = document.querySelector(`[data-change="${key}"]`);
        el.textContent = diff > 0 ? `+${diff}` : diff < 0 ? `−${Math.abs(diff)}` : '±0';
        el.dataset.dir = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
        el.title = `Change over ${btn.textContent === 'All' ? 'all time' : `the last ${btn.textContent}`}`;
      });
    };
    buttons.forEach((b) => b.addEventListener('click', () => showRange(b)));
    showRange(buttons.find((b) => b.getAttribute('aria-pressed') === 'true') || buttons[0]);
  }

  // A year and a bit of believable, made-up daily numbers (shown only as an example)
  function exampleRows() {
    const out = [];
    const days = 420;
    const today = new Date();
    for (let i = days; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i, 12);
      const p = (days - i) / days; // 0 → 1 over the period
      const tutors = 16 + 22 * p + 2.2 * Math.sin(p * 9) + 1.2 * Math.sin(p * 23);
      const clients = 19 + 25 * p ** 1.15 + 3 * Math.sin(p * 7 + 1) - 1.5 * Math.sin(p * 17);
      out.push({ day: d.toISOString().slice(0, 10), tutors: Math.round(tutors), clients: Math.round(clients) });
    }
    return out;
  }

  // ---------- At a glance ----------
  // (a function declaration, so it's ready before the team list finishes loading)
  // value: a number (counts up from 0) or text such as '–'
  function setGlance(key, value, sub) {
    const box = document.querySelector(`[data-glance="${key}"]`);
    if (typeof value === 'number') window.M2L_APP.countUp(box, value);
    else box.textContent = value;
    document.querySelector(`[data-glance-sub="${key}"]`).textContent = sub;
  }

  // Applicants nobody has moved past "New" yet
  // Everyone's times: the same week view as on Appointments (team-times.js)
  async function everyoneTimes() {
    const T = window.M2L_TIMES;
    const note = document.querySelector('[data-times-note]');
    const team = await T.loadTeam(client);
    const view = T.timesView({
      timeline: document.querySelector('[data-timeline]'),
      legend: document.querySelector('[data-legend]'),
      team,
      me: leader.user_id,
    });
    let weekStart = T.thisWeek();
    let asked = 0; // only the newest week's answer is drawn
    async function show() {
      const ask = ++asked;
      document.querySelector('[data-week-label]').textContent = T.weekLabel(weekStart);
      document.querySelector('[data-week-today]').setAttribute('aria-pressed', String(weekStart === T.thisWeek()));
      const { data, error } = await T.loadWeek(client, weekStart);
      if (ask !== asked) return;
      note.hidden = !error;
      note.textContent = error ? 'Couldn’t load times. Refresh to try again.' : '';
      view.render(error ? [] : data, weekStart);
    }
    document.querySelector('[data-week-prev]').addEventListener('click', () => { weekStart = T.addDays(weekStart, -7); show(); });
    document.querySelector('[data-week-next]').addEventListener('click', () => { weekStart = T.addDays(weekStart, 7); show(); });
    document.querySelector('[data-week-today]').addEventListener('click', () => { weekStart = T.thisWeek(); show(); });
    show();
  }

  async function newApplications() {
    const { count, error } = await client
      .from('applications')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'New');
    if (error) { setGlance('apps', '–', 'Couldn’t load'); return; }
    setGlance('apps', count, count ? 'Waiting for a reply →' : 'All caught up →');
  }

  // Today's clients and tutors, and the change since the end of last month (real numbers only)
  function glanceCounts(rows) {
    if (!rows.length) {
      ['clients', 'tutors'].forEach((key) => setGlance(key, '–', 'Not counted yet'));
      return;
    }
    const last = rows[rows.length - 1];
    const monthStart = `${last.day.slice(0, 7)}-01`;
    const before = [...rows].reverse().find((r) => r.day < monthStart); // last count of last month
    const base = before || rows.find((r) => r.day >= monthStart);
    ['clients', 'tutors'].forEach((key) => {
      const diff = last[key] - base[key];
      const sub = diff > 0 ? `+${diff} this month` : diff < 0 ? `−${Math.abs(diff)} this month` : 'No change this month';
      setGlance(key, last[key], `${sub} →`);
    });
  }
})();
