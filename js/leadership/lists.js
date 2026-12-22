// Shared by the Clients and Tutors pages (migration 026): text with links in
// it, "Download as spreadsheet", the Current / Old tab switch, phone boxes
// that add their own dashes, days and times in words, the subject and grade
// chips, the "asks first" popup, and form popups that ask "Discard your
// changes?" before closing.
(() => {
  'use strict';

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  // Text as written in the sheet can have several lines and names in it
  // ("Jane (Mom) 703-555-0100"). Emails, phone numbers and street addresses
  // become links; everything else stays plain text (never HTML).
  const EMAIL = /[^\s()<>,;]+@[^\s()<>,;]+\.[a-z]{2,}/gi;
  const PHONE = /\(?\b\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g;

  function linked(text, kind) {
    const frag = document.createDocumentFragment();
    String(text || '').split('\n').forEach((line, i) => {
      if (i) frag.append(el('br'));
      if (kind === 'place') {
        // A line with a house number is an address: open it in Google Maps
        if (/\d/.test(line) && !/^virtual$/i.test(line.trim())) {
          const a = el('a', null, line);
          a.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(line.replace(/^[^:]*:\s*/, ''))}`;
          a.target = '_blank';
          a.rel = 'noopener';
          frag.append(a);
        } else frag.append(line);
        return;
      }
      const re = kind === 'email' ? EMAIL : PHONE;
      let last = 0;
      line.replace(re, (match, at) => {
        frag.append(line.slice(last, at));
        const a = el('a', null, match);
        a.href = kind === 'email' ? `mailto:${match}` : `tel:${match.replace(/[^\d+]/g, '')}`;
        frag.append(a);
        last = at + match.length;
        return match;
      });
      frag.append(line.slice(last));
    });
    return frag;
  }

  // "Download as spreadsheet": a CSV that opens in Excel or Google Sheets
  function downloadCsv(fileName, header, rows) {
    const cell = (v) => {
      const s = v == null ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const text = [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }); // BOM: Excel reads the accents right
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Today in Eastern Time, for file names: 2026-12-21
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

  // The tab switch: buttons with data-view; calls onPick(view) when one is clicked
  function tabs(host, onPick) {
    const buttons = [...host.querySelectorAll('[data-view]')];
    const set = (view) => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
    buttons.forEach((b) => b.addEventListener('click', () => {
      if (b.getAttribute('aria-pressed') === 'true') return;
      set(b.dataset.view);
      onPick(b.dataset.view);
    }));
    return { set, count: (view, n) => { const c = host.querySelector(`[data-view="${view}"] [data-view-count]`); if (c) c.textContent = String(n); } };
  }

  // "Last edited by Neena, Dec 21" (or "Added Dec 21" when nobody has edited it on the site)
  const SHORT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
  // A tutor's own change from their page (031): "Last edited by Hannah (tutor), Dec 21"
  function edited(row, team, tutors) {
    const when = SHORT.format(new Date(row.updated_at));
    const byTutor = !row.updated_by && row.updated_by_tutor && (tutors || []).find((t) => t.id === row.updated_by_tutor);
    if (byTutor) return `Last edited by ${byTutor.nickname || byTutor.name.split(' ')[0]} (tutor), ${when}`;
    if (!row.updated_by || !team) return `Last changed ${when}`;
    return `Last edited by ${team.firstName(row.updated_by)}, ${when}`;
  }

  // ---------- Phone boxes: 571-899-2687 while typing (same as the Apply page) ----------
  const phoneText = (raw) => {
    let d = String(raw || '').replace(/\D/g, '');
    if (d.length > 10 && d[0] === '1') d = d.slice(1);
    d = d.slice(0, 10);
    return [d.slice(0, 3), d.slice(3, 6), d.slice(6)].filter(Boolean).join('-');
  };
  function phoneBox(input) {
    input.addEventListener('input', () => {
      const caret = input.selectionStart == null ? input.value.length : input.selectionStart;
      let digits = input.value.replace(/\D/g, '');
      let before = input.value.slice(0, caret).replace(/\D/g, '').length; // digits left of the caret
      if (digits.length > 10 && digits[0] === '1') {
        digits = digits.slice(1);
        before = Math.max(0, before - 1);
      }
      digits = digits.slice(0, 10);
      before = Math.min(before, digits.length);
      input.value = phoneText(digits);
      // Put the caret back after the same digit, so editing the middle works
      let pos = 0;
      for (let seen = 0; pos < input.value.length && seen < before; pos++) {
        if (/\d/.test(input.value[pos])) seen++;
      }
      if (document.activeElement === input) input.setSelectionRange(pos, pos);
    });
  }

  // ---------- Days and times ----------
  // Sunday first, like the availability grids
  const DAYS = [['Sun', 'Sunday'], ['Mon', 'Monday'], ['Tue', 'Tuesday'], ['Wed', 'Wednesday'], ['Thu', 'Thursday'], ['Fri', 'Friday'], ['Sat', 'Saturday']];
  const dayIndex = (d) => DAYS.findIndex(([s]) => s === d);
  // Session times: 7 AM to 10 PM, every 15 minutes ("17:30")
  const TIMES = [];
  for (let m = 7 * 60; m <= 22 * 60; m += 15) TIMES.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  const minutes = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const half = (t) => (minutes(t) < 12 * 60 ? 'AM' : 'PM');
  const clock = (t) => { // "17:30" → "5:30", "17:00" → "5"
    const m = minutes(t);
    const h = Math.floor(m / 60) % 12 || 12;
    return m % 60 ? `${h}:${String(m % 60).padStart(2, '0')}` : String(h);
  };
  const timeText = (t) => `${clock(t)} ${half(t)}`; // "5:30 PM", "5 PM"
  const timeLabel = (t) => { const m = minutes(t); return `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${half(t)}`; }; // dropdowns: "5:00 PM"
  // "5–6 PM", "9:30–10:30 AM", "11:30 AM–12 PM", "3 PM"
  function rangeText(start, end) {
    if (!start) return '';
    if (!end) return timeText(start);
    return half(start) === half(end) ? `${clock(start)}–${clock(end)} ${half(end)}` : `${timeText(start)}–${timeText(end)}`;
  }
  const listText = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} & ${items[items.length - 1]}`);

  // One line for the table: days with the same times go together
  // ("Mon & Fri 5:30–6:30 PM · Tue · Every other week")
  function scheduleText(sessions, note) {
    const groups = [];
    [...(sessions || [])].sort((a, b) => dayIndex(a.day) - dayIndex(b.day)).forEach((s) => {
      const time = rangeText(s.start, s.end);
      const g = groups.find((x) => x.time === time);
      if (g) g.days.push(s.day); else groups.push({ time, days: [s.day] });
    });
    const parts = groups.map((g) => [listText(g.days), g.time].filter(Boolean).join(' '));
    if (note) parts.push(note);
    return parts.join(' · ');
  }
  // One line per day for the open row ("Saturday 9:30–10:30 AM")
  const scheduleLines = (sessions) => [...(sessions || [])]
    .sort((a, b) => dayIndex(a.day) - dayIndex(b.day))
    .map((s) => [DAYS[dayIndex(s.day)]?.[1] || s.day, rangeText(s.start, s.end)].filter(Boolean).join(' '));

  // ---------- Choices used by both forms ----------
  const GRADES = ['Pre-K', 'K', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th', 'College', 'Adult'];
  const SUBJECTS = ['Math', 'Reading', 'Writing', 'Phonics', 'Spelling', 'Science', 'Chemistry', 'Biology', 'Physics', 'History', 'Spanish', 'SAT / ACT prep', 'SOL prep', 'Study skills'];
  const split = (text) => String(text || '').split(',').map((s) => s.trim()).filter(Boolean);

  // Grades in a row become a range: "K, 1st, 2nd, 3rd, 9th" → "K–3rd, 9th"
  function gradesText(text) {
    const picked = split(text);
    const known = GRADES.filter((g) => picked.includes(g));
    const out = [];
    let run = [];
    const flush = () => { if (run.length) out.push(run.length > 2 ? `${run[0]}–${run[run.length - 1]}` : run.join(', ')); run = []; };
    GRADES.forEach((g) => {
      if (known.includes(g)) run.push(g); else flush();
    });
    flush();
    return [...out, ...picked.filter((g) => !GRADES.includes(g))].join(', ');
  }

  // Chips you tick (subjects, grades): host holds the chips; an optional
  // [data-chip-add] + button and [data-chip-input] box add one that isn't listed.
  // set("Math, Art") ticks them (Art becomes its own chip); get() → "Math, Art".
  function chipPicker(host, choices) {
    const addBtn = host.querySelector('[data-chip-add]');
    const input = host.querySelector('[data-chip-input]');
    const chip = (value, checked, custom) => {
      const label = el('label', 'chip');
      if (custom) label.dataset.custom = '';
      const box = el('input');
      box.type = 'checkbox';
      box.value = value;
      box.checked = checked;
      label.append(box, el('span', null, value));
      host.insertBefore(label, addBtn || null);
      return box;
    };
    const boxes = () => [...host.querySelectorAll('label.chip input')];
    function closeInput(keep) {
      if (!input) return;
      const value = input.value.trim();
      if (keep && value) {
        const same = boxes().find((b) => b.value.toLowerCase() === value.toLowerCase());
        if (same) same.checked = true; else chip(value, true, true);
      }
      input.value = '';
      input.hidden = true;
      addBtn.hidden = false;
    }
    if (addBtn && input) {
      addBtn.addEventListener('click', () => { addBtn.hidden = true; input.hidden = false; input.focus(); });
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault(); // Enter would save the form; Escape would close it
        closeInput(e.key === 'Enter');
        addBtn.focus();
      });
      input.addEventListener('blur', () => { if (!input.hidden) closeInput(true); });
    }
    return {
      set(text) {
        host.querySelectorAll('label.chip').forEach((n) => n.remove());
        const chosen = split(text);
        const lower = chosen.map((s) => s.toLowerCase());
        choices.forEach((s) => chip(s, lower.includes(s.toLowerCase())));
        chosen.filter((s) => !choices.some((k) => k.toLowerCase() === s.toLowerCase())).forEach((s) => chip(s, true, true));
        closeInput(false);
      },
      get: () => boxes().filter((b) => b.checked).map((b) => b.value).join(', '),
      finish: () => { if (input && !input.hidden) closeInput(true); }, // something typed but not added yet
      typed: () => (input ? input.value.trim() : ''),
    };
  }

  // ---------- Dropdowns (the site's dropdown, js/dropdown.js) ----------
  const dropdown = (select) => window.M2L_DROPDOWN.enhance(select);
  const option = (value, text) => {
    const o = el('option', null, text);
    o.value = value;
    return o;
  };
  // Fill a dropdown; a saved value that isn't one of the choices stays as an extra one
  function fillSelect(select, placeholder, choices, value) {
    const extra = value && !choices.some(([v]) => v === value) ? [[value, value]] : [];
    select.replaceChildren(option('', placeholder), ...[...extra, ...choices].map(([v, t]) => option(v, t)));
    select.value = value || '';
    dropdown(select).refresh();
  }

  // ---------- Days and times picker (Clients form, the tutor page) ----------
  // A chip per day in daysHost; each picked day gets start/end dropdowns in
  // timesHost. set(sessions) fills it; get() → [{ day, start, end }].
  function sessionPicker(daysHost, timesHost) {
    const chosenTimes = new Map(); // day → { start, end } (kept while days are ticked on and off)
    DAYS.forEach(([d, long]) => {
      const label = el('label', 'chip');
      label.title = long;
      const input = el('input');
      input.type = 'checkbox';
      input.value = d;
      input.addEventListener('change', renderTimes);
      label.append(input, el('span', null, d));
      daysHost.append(label);
    });
    const timeChoices = (after) => TIMES.filter((t) => !after || minutes(t) > minutes(after)).map((t) => [t, timeLabel(t)]);
    function renderTimes() {
      timesHost.replaceChildren();
      [...daysHost.querySelectorAll('input:checked')].forEach((input) => {
        const day = input.value;
        const t = chosenTimes.get(day) || { start: null, end: null };
        chosenTimes.set(day, t);
        const rowEl = el('div', 'lead-list-time');
        rowEl.append(el('span', 'lead-list-time-day', DAYS[dayIndex(day)][1]));
        const start = el('select', 'lead-list-time-pick');
        start.setAttribute('aria-label', `${DAYS[dayIndex(day)][1]} start time`);
        const to = el('span', 'lead-list-time-to', 'to');
        const end = el('select', 'lead-list-time-pick');
        end.setAttribute('aria-label', `${DAYS[dayIndex(day)][1]} end time`);
        rowEl.append(start, to, end);
        timesHost.append(rowEl);

        const sync = () => {
          to.hidden = !t.start;
          dropdown(end).wrap.hidden = !t.start;
        };
        fillSelect(start, 'Pick a time', [['none', 'No set time'], ...timeChoices()], t.start || '');
        fillSelect(end, 'End', [['none', 'No end time'], ...timeChoices(t.start)], t.start ? (t.end || 'none') : '');
        start.addEventListener('change', () => {
          t.start = start.value === 'none' ? null : start.value;
          // A new start: the end moves to an hour later (or stays, if it's still after)
          if (t.start && (!t.end || minutes(t.end) <= minutes(t.start))) {
            const hour = TIMES.find((x) => minutes(x) === minutes(t.start) + 60);
            t.end = hour || null;
          }
          if (!t.start) t.end = null;
          fillSelect(end, 'End', [['none', 'No end time'], ...timeChoices(t.start)], t.start ? (t.end || 'none') : '');
          sync();
        });
        end.addEventListener('change', () => { t.end = end.value === 'none' ? null : end.value; });
        sync();
      });
      timesHost.hidden = !timesHost.children.length;
    }
    return {
      set(sessions) {
        chosenTimes.clear();
        (sessions || []).forEach((s) => chosenTimes.set(s.day, { start: s.start || null, end: s.end || null }));
        daysHost.querySelectorAll('input').forEach((i) => { i.checked = chosenTimes.has(i.value); });
        renderTimes();
      },
      get: () => [...daysHost.querySelectorAll('input:checked')].map((i) => {
        const t = chosenTimes.get(i.value) || {};
        return { day: i.value, start: t.start || null, end: t.start ? t.end || null : null };
      }),
    };
  }

  // ---------- Free hours: one box per day and hour (032) ----------
  // The Apply page's grid: "Mon 3 PM" = 3–4 PM, 8 AM to 9 PM.
  const HOUR_FIRST = 8;
  const HOUR_LAST = 20; // last box starts at 8 PM
  const hourName = (h) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
  const DRIVE = 30; // minutes before and after an in-person session
  // Hours of a tutor's own sessions in a week (timed ones)
  const bookedHours = (clients) => clients.flatMap((c) => c.sessions || [])
    .filter((s) => s.start && s.end)
    .reduce((sum, s) => sum + (minutes(s.end) - minutes(s.start)) / 60, 0);
  const hoursText = (h) => { const q = Math.round(h * 4) / 4; return Number.isInteger(q) ? String(q) : q.toFixed(2).replace(/0$/, ''); };
  // Which boxes their sessions take, by half hour: 'tutoring' (and with whom),
  // or 'drive' (the 30 minutes before and after one that isn't virtual).
  // clients: their own students [{ name, place, sessions }] → Map "Mon 3 PM" →
  //   { kind: 'tutoring' if any of the hour is, else 'drive', names, label,
  //     halves: [first half, second half], each null or { kind, names, label } }
  function busyHours(clients) {
    const out = new Map();
    const mark = (key, i, kind, name, label) => {
      if (!out.has(key)) out.set(key, { kind, names: [], label: '', halves: [null, null] });
      const box = out.get(key);
      const now = box.halves[i];
      if (!now || (now.kind === 'drive' && kind === 'tutoring')) box.halves[i] = { kind, names: [name], label };
      else if (now.kind === kind && !now.names.includes(name)) { now.names.push(name); if (label && !now.label) now.label = label; }
    };
    clients.forEach((c) => (c.sessions || []).forEach((s) => {
      if (!s.start) return;
      const a = minutes(s.start);
      const b = s.end ? minutes(s.end) : a + 60;
      const away = c.place !== 'virtual';
      let named = false; // the first half hour of the session gets the name
      for (let m = HOUR_FIRST * 60; m < (HOUR_LAST + 1) * 60; m += 30) {
        const key = `${s.day} ${hourName(Math.floor(m / 60))}`;
        const i = m % 60 ? 1 : 0;
        if (a < m + 30 && b > m) {
          mark(key, i, 'tutoring', c.name, named ? '' : c.name);
          named = true;
        } else if (away && ((a - DRIVE < m + 30 && a > m) || (b < m + 30 && b + DRIVE > m))) {
          mark(key, i, 'drive', c.name, '');
        }
      }
    }));
    out.forEach((box) => {
      const parts = box.halves.filter(Boolean);
      const tutoring = parts.filter((p) => p.kind === 'tutoring');
      box.kind = tutoring.length ? 'tutoring' : 'drive';
      box.names = [...new Set((tutoring.length ? tutoring : parts).flatMap((p) => p.names))];
      box.label = (tutoring.find((p) => p.label) || {}).label || '';
    });
    return out;
  }
  // "5–5:30 PM: driving time (Erina)\n5:30–6 PM: tutoring Erina"
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  function busyText(b, h) {
    const say = (p) => (p.kind === 'tutoring' ? `tutoring ${listText(p.names)}` : `driving time (${listText(p.names)})`);
    const [x, y] = b.halves;
    if (x && y && x.kind === y.kind && x.names.join() === y.names.join()) return say(x);
    return b.halves.map((p, i) => (p ? `${rangeText(hhmm(h * 60 + i * 30), hhmm(h * 60 + i * 30 + 30))}: ${say(p)}` : ''))
      .filter(Boolean).join('\n');
  }
  // The week grid. free: the boxes ticked; busy: busyHours(). Editable: click
  // or drag to tick (mouse), tap (touch), Space (keyboard); session boxes can't
  // be changed. get() → the ticked boxes.
  function hourGrid(where, { free = [], busy = new Map(), editable = false, onChange } = {}) {
    const picked = new Set(free);
    // A new grid each time (so its click and drag handlers are only added once)
    const host = el('div', `avail-grid lead-hours${editable ? '' : ' is-view'}`);
    host.setAttribute('role', 'group');
    where.replaceChildren(host);
    host.append(el('span', 'avail-head'));
    DAYS.forEach(([d]) => host.append(el('span', 'avail-head', d)));
    const boxes = [];
    for (let h = HOUR_FIRST; h <= HOUR_LAST; h++) {
      host.append(el('span', 'avail-time', hourName(h)));
      DAYS.forEach(([d, long]) => {
        const key = `${d} ${hourName(h)}`;
        const b = busy.get(key);
        const first = (n) => n.split(/[\s,&]/)[0];
        // The whole hour the same (all tutoring or all driving): one color.
        // Otherwise each half hour its own color (a stripe), so a 5:30 session
        // shows its driving time in the 5:00–5:30 half.
        const halves = b ? b.halves : [null, null];
        const whole = b && halves[0] && halves[1] && halves[0].kind === halves[1].kind;
        const face = el('span', null, whole && b.kind === 'tutoring' && b.label ? first(b.label) : null);
        if (b && !whole) {
          halves.forEach((p, i) => {
            if (p) face.append(el('i', `lead-half is-${i ? 'bottom' : 'top'} is-${p.kind}`, p.kind === 'tutoring' && p.label ? first(p.label) : null));
          });
        }
        const what = b ? busyText(b, h) : '';
        const name = `${long} ${hourName(h)} to ${hourName(h + 1)}`;
        let cell;
        if (editable) {
          cell = el('label', 'avail-cell');
          const input = el('input');
          input.type = 'checkbox';
          input.value = key;
          input.checked = picked.has(key);
          input.disabled = !!(b && b.kind === 'tutoring');
          input.setAttribute('aria-label', what ? `${name}, ${what.replace(/\n/g, ', ')}` : name);
          cell.append(input, face);
          boxes.push(input);
        } else {
          cell = el('span', `lead-hour${picked.has(key) ? ' is-free' : ''}`);
          cell.setAttribute('role', 'img');
          cell.setAttribute('aria-label', `${name}: ${what.replace(/\n/g, ', ') || (picked.has(key) ? 'free' : 'not free')}`);
          cell.append(face);
        }
        if (b) cell.classList.add(whole ? `is-${b.kind}` : 'is-split');
        if (b && !whole && b.kind === 'tutoring') cell.classList.add('is-part-tutoring'); // can't be ticked
        if (what) cell.title = what.split('\n').map((t) => t.replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/: ([a-z])/, (m, c) => `: ${c.toUpperCase()}`)).join('\n');
        host.append(cell);
      });
    }
    if (editable) {
      const changed = () => { if (onChange) onChange(); };
      let painting = null;
      let lastPointer = '';
      const boxAt = (x, y) => {
        const hit = document.elementFromPoint(x, y);
        const c = hit && hit.closest('.avail-cell');
        const box = c && host.contains(c) ? c.querySelector('input') : null;
        return box && !box.disabled ? box : null;
      };
      host.addEventListener('pointerdown', (e) => {
        lastPointer = e.pointerType;
        if (e.pointerType === 'touch' || e.button !== 0) return;
        const box = boxAt(e.clientX, e.clientY);
        if (!box) return;
        e.preventDefault();
        painting = !box.checked;
        box.checked = painting;
        box.focus({ preventScroll: true });
        changed();
      });
      host.addEventListener('pointermove', (e) => {
        if (painting === null) return;
        const box = boxAt(e.clientX, e.clientY);
        if (box && box.checked !== painting) { box.checked = painting; changed(); }
      });
      const stop = () => { painting = null; };
      window.addEventListener('pointerup', stop);
      window.addEventListener('pointercancel', stop);
      host.addEventListener('click', (e) => {
        if (e.detail !== 0 && lastPointer && lastPointer !== 'touch' && e.target.closest('.avail-cell')) e.preventDefault();
      });
      host.addEventListener('change', changed);
    }
    return {
      get: () => (editable ? boxes.filter((b) => b.checked).map((b) => b.value) : [...picked]),
      clear() { boxes.forEach((b) => { if (!b.disabled) b.checked = false; }); if (onChange) onChange(); },
    };
  }
  // The key under a grid: Free / Tutoring / Driving time
  function hourKey(host, busy, freeText = 'Free') {
    const key = (cls, text) => {
      const k = el('span', 'lead-avail-key');
      k.append(el('i', `lead-avail-swatch ${cls}`), text);
      return k;
    };
    const kinds = new Set([...busy.values()].flatMap((b) => (b.halves || [b]).filter(Boolean).map((p) => p.kind)));
    host.replaceChildren(key('is-free', freeText),
      ...(kinds.has('tutoring') ? [key('is-tutoring', 'Tutoring')] : []),
      ...(kinds.has('drive') ? [key('is-drive', 'Driving time (30 min before and after in-person sessions)')] : []));
  }

  // ---------- Popups ----------
  // True when a click landed outside the popup's box (on the dimmed page)
  const outside = (dialog, e) => {
    if (e.target !== dialog) return false;
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  // The "asks first" popup (Move to Old, Delete, Discard changes). The safe
  // choice is the default; the busy text shows in the button while it runs;
  // run() returns null when done, or a message to show.
  function asker(dialog) {
    const q = (s) => dialog.querySelector(s);
    const title = q('[data-ask-title]');
    const text = q('[data-ask-text]');
    const error = q('[data-ask-error]');
    const yesBtn = q('[data-ask-confirm]');
    const noBtn = q('[data-ask-cancel]');
    let job = null;
    let busy = false;
    const close = () => { if (!busy) dialog.close(); };
    noBtn.addEventListener('click', close);
    dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });
    dialog.addEventListener('click', (e) => { if (outside(dialog, e)) close(); });
    yesBtn.addEventListener('click', async () => {
      if (!job || busy) return;
      busy = true;
      noBtn.disabled = true;
      window.M2L.setBusy(yesBtn, job.busyText);
      error.textContent = '';
      const problem = await job.run();
      busy = false;
      noBtn.disabled = false;
      window.M2L.setBusy(yesBtn, null);
      if (problem) { error.textContent = problem; return; }
      dialog.close();
    });
    return function ask({ title: t, text: x, yes, no = 'Cancel', busyText, danger, run }) {
      title.textContent = t;
      text.textContent = x;
      error.textContent = '';
      yesBtn.textContent = yes;
      noBtn.textContent = no;
      delete yesBtn.dataset.label;
      yesBtn.classList.toggle('btn-danger', !!danger);
      yesBtn.classList.toggle('btn-primary', !danger);
      job = { run, busyText };
      dialog.showModal();
      noBtn.focus();
    };
  }

  // A form popup: Cancel, ×, Esc or a click outside the box closes it right
  // away if nothing changed; otherwise asks "Discard your changes?" first.
  // state() returns everything in the boxes; call opened() after filling them.
  function formPopup({ dialog, state, ask, busy }) {
    let start = null;
    const close = () => {
      if (busy()) return;
      if (state() === start) { dialog.close(); return; }
      ask({
        title: 'Discard your changes?',
        text: 'What you changed in this form won’t be saved.',
        yes: 'Discard changes',
        no: 'Keep editing',
        busyText: 'Closing…',
        danger: true,
        run: () => { dialog.close(); return null; },
      });
    };
    dialog.querySelectorAll('[data-form-cancel], [data-form-x]').forEach((b) => b.addEventListener('click', close));
    // Esc is handled here: a second quick Esc would otherwise close it without asking
    dialog.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return; // (an Esc a box inside already used)
      e.preventDefault();
      close();
    });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dialog.addEventListener('click', (e) => { if (outside(dialog, e)) close(); });
    return {
      close,
      opened() {
        const body = dialog.querySelector('[data-form-body]');
        if (body) body.scrollTop = 0;
        start = state();
      },
    };
  }

  window.M2L_LISTS = {
    el, linked, downloadCsv, today, tabs, edited, SHORT, outside, asker, formPopup, fillSelect, sessionPicker,
    HOUR_FIRST, HOUR_LAST, hourName, DRIVE, bookedHours, hoursText, busyHours, hourGrid, hourKey,
    GRADES, SUBJECTS, gradesText, chipPicker,
    phoneText, phoneBox, DAYS, dayIndex, TIMES, minutes, timeText, timeLabel, rangeText, listText, scheduleText, scheduleLines,
  };
})();
