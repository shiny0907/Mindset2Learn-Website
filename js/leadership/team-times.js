// Shared by Appointments and the Dashboard: Eastern Time helpers, each
// leader's color, and the "Everyone's times" week view (one row per day,
// hours left to right, a bar per leader's free block).
(() => {
  'use strict';

  const TZ = 'America/New_York';
  const GRID_START = 8 * 60;   // 8:00 AM
  const GRID_END = 21 * 60;    // 9:00 PM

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
  const weekLabel = (start) => `${monthDayFmt.format(noon(start))} – ${monthDayFmt.format(noon(addDays(start, 6)))}`;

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

  // ---------- Leaders and their colors ----------
  // Each leader's color (leaders.color, migration 010), used everywhere.
  // Leaders without one get a free color in name order. Gold is light, so it
  // gets dark text.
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

  // Loads the leadership team: names, colors, and a few helpers
  async function loadTeam(client) {
    let { data: team, error } = await client.from('leaders').select('user_id, full_name, color');
    if (error && error.code === '42703') ({ data: team } = await client.from('leaders').select('user_id, full_name')); // before migration 010
    team = team || [];
    const names = new Map(team.map((l) => [l.user_id, l.full_name]));
    const colors = new Map(); // leader id → [color, text color]
    team.forEach((l) => { if (PALETTE[l.color]) colors.set(l.user_id, PALETTE[l.color]); });
    const spare = Object.keys(PALETTE).filter((k) => ![...colors.values()].includes(PALETTE[k]));
    team
      .filter((l) => !colors.has(l.user_id))
      .sort((a, b) => a.full_name.localeCompare(b.full_name))
      .forEach((l, i) => colors.set(l.user_id, PALETTE[spare[i % spare.length] || 'gray']));
    const colorOf = (id) => (colors.get(id) || PALETTE.gray)[0];
    const inkOf = (id) => (colors.get(id) || PALETTE.gray)[1];
    return {
      names,
      firstName: (id) => (names.get(id) || 'Leader').split(' ')[0],
      colorOf,
      // paint something in a leader's color (CSS reads --c and --ci)
      tint: (node, id) => { node.style.setProperty('--c', colorOf(id)); node.style.setProperty('--ci', inkOf(id)); },
      // everyone except me, by name
      others: (me) => [...colors.keys()].filter((id) => id !== me && names.has(id))
        .sort((a, b) => names.get(a).localeCompare(names.get(b))),
    };
  }

  // Every leader's free blocks that start in the week (Sunday to Saturday)
  function loadWeek(client, weekStart) {
    return client
      .from('availability')
      .select('id, leader_id, start_at, end_at')
      .gte('start_at', fromEt(weekStart, 0).toISOString())
      .lt('start_at', fromEt(addDays(weekStart, 7), 0).toISOString())
      .order('start_at');
  }

  // ---------- Everyone's times ----------
  // Each leader with times this week gets a bar in their color (you first).
  // Returns render(rows, weekStart); it redraws on its own when the window resizes.
  function timesView({ timeline, legend, team, me }) {
    let last = null;
    const label = (id) => (id === me ? 'You' : team.firstName(id));

    function render(rows, weekStart) {
      last = [rows, weekStart];
      const span = GRID_END - GRID_START;
      const pct = (min) => `${((Math.min(Math.max(min, GRID_START), GRID_END) - GRID_START) / span) * 100}%`;
      const todayDay = today();
      const now = Date.now();

      legend.replaceChildren();
      [me, ...team.others(me)].forEach((id) => {
        const li = el('li');
        const dot = el('i');
        team.tint(dot, id);
        li.append(dot, label(id));
        legend.append(li);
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
            team.tint(bar, x.leader_id);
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
    window.addEventListener('resize', () => {
      clearTimeout(fitTimer);
      fitTimer = setTimeout(() => { if (last) render(...last); }, 150);
    });

    return { render };
  }

  window.M2L_TIMES = {
    TZ, GRID_START, GRID_END,
    et, fromEt, noon, addDays, today, thisWeek,
    dowFmt, longDayFmt, monthDayFmt, weekLabel,
    timeLabel, hourLabel, rangeLabel, endMinOn, el,
    loadTeam, loadWeek, timesView,
  };
})();
