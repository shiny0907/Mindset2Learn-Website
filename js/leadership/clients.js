// Clients (migration 026): the website's copy of the sheet's "Tutor
// Assignments" (Current clients) and "Old clients" tabs, now the master copy.
// Works like Inquiries: search, a filter, click a heading to sort, click a
// row to open everything with shared notes (they save on their own).
// Opened rows have Edit details and Move to Old clients (asks first);
// the Edit button at the top shows a delete button on each row.
// The form uses real fields: a grade dropdown, subject chips, one block per
// parent (phone formats itself), day chips with start/end times, and a
// "Where" dropdown.
// /leadership/clients?open=ID opens one, ?view=old shows Old clients,
// ?add=INQUIRY_ID starts "Add a client" filled in from that inquiry.
(async () => {
  'use strict';

  const { client } = await window.M2L_APP.start('clients');
  const L = window.M2L_LISTS;
  const { el, downloadCsv, today, tabs, edited, SHORT } = L;
  const { setBusy } = window.M2L;
  const dropdown = (select) => window.M2L_DROPDOWN.enhance(select); // the site's dropdown (js/dropdown.js)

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
  const sectionEl = document.querySelector('.lead-apps');

  window.M2L_APP.skeleton(rowsEl, { rows: 6, cols: tableEl.querySelectorAll('thead th').length });

  // ---------- Load ----------
  const COLS = 'id, created_at, updated_at, updated_by, name, grade, subjects, parents, place, location, sessions, schedule_note, tutor_ids, sub_tutor_ids, status, ended_at, notes, inquiry_id';
  const loadClients = () => client.from('clients').select(COLS).order('name');
  const loadTutors = () => client.from('tutors').select('id, name, nickname, status').order('name');

  const [{ data, error }, { data: tutorRows }, team] = await Promise.all([
    loadClients(), loadTutors(), window.M2L_APP.team().catch(() => null),
  ]);
  if (error) {
    document.querySelectorAll('[data-stat]').forEach((n) => { n.textContent = '–'; });
    rowsEl.replaceChildren();
    tableEl.hidden = true;
    emptyEl.textContent = error.code === '42P01' || error.code === 'PGRST205' || error.code === '42703'
      ? 'Run migration 026 in Supabase to turn this on.'
      : 'Couldn’t load clients. Refresh the page to try again.';
    emptyEl.hidden = false;
    return;
  }

  const list = data;
  const tutors = tutorRows || [];
  let view = new URLSearchParams(location.search).get('view') === 'old' ? 'old' : 'current';
  const picked = new Set(); // tutor ids ticked in the Filter menu; none = everyone
  let missingOnly = false;
  const openIds = new Set(); // rows open right now (kept when sorting or filtering)

  // ---------- The choices in the form ----------
  const { GRADES } = L;
  const RELATIONS = ['Mom', 'Dad', 'Parent', 'Guardian', 'Grandparent', 'The student', 'Other'];
  const PLACES = { virtual: 'Virtual', home: 'Student’s home', library: 'Library', office: 'Our office', other: 'Somewhere else' };
  const OFFICE = '9701 Main Street, Office 17, Fairfax, VA 22031';
  const MAX_PARENTS = 4;

  // ---------- Names and the little bits of text ----------
  const tutorById = () => new Map(tutors.map((t) => [t.id, t]));
  const short = (t) => (t ? t.nickname || t.name.split(' ')[0] : 'Someone');
  const names = (ids) => {
    const byId = tutorById();
    return (ids || []).map((id) => byId.get(id)).filter(Boolean).map(short);
  };
  const joined = (ids) => names(ids).join(' & ');
  const parentsOf = (c) => (Array.isArray(c.parents) ? c.parents : []);
  const parentLabel = (p) => (p.name && p.role ? `${p.name} (${p.role})` : p.name || p.role || '');
  const days = (c) => L.scheduleText(c.sessions, c.schedule_note);
  const needsWhere = (place) => place === 'home' || place === 'library' || place === 'other';
  // The table's Location cell: "Virtual", "Our office", or the address / library
  const placeShort = (c) => {
    if (c.place === 'virtual' || c.place === 'office') return PLACES[c.place];
    return c.location || (c.place ? PLACES[c.place] : '');
  };

  // What's still blank (the sheet's "Info Status" column, worked out here).
  // The sub tutor is optional, so it never counts.
  function missing(c) {
    const out = [];
    const ps = parentsOf(c);
    if (!c.grade) out.push('grade');
    if (!c.subjects) out.push('subjects');
    if (!ps.some((p) => p.email)) out.push('email');
    if (!ps.some((p) => p.phone)) out.push('phone');
    if (!c.place || (needsWhere(c.place) && !c.location)) out.push('location');
    if (!(c.sessions || []).length && !c.schedule_note) out.push('days & times');
    if (!names(c.tutor_ids).length) out.push('tutor');
    return out;
  }

  // Grades in school order: Pre-K, K, 1st … 12th, College, Adult
  function gradeRank(g) {
    const at = GRADES.indexOf(String(g || '').trim());
    if (at !== -1) return at;
    if (!g) return 99;
    const n = parseInt(g, 10); // "K, 3rd" and other mixes: by the first number
    return Number.isNaN(n) ? 1 : n + 1;
  }

  const inView = () => list.filter((c) => c.status === view);
  const currentCount = (tutorId) => list.filter((c) => c.status === 'current' && c.tutor_ids.includes(tutorId)).length;

  // ---------- Totals and the tab counts ----------
  function renderStats() {
    const current = list.filter((c) => c.status === 'current');
    const old = list.filter((c) => c.status === 'old');
    const teaching = new Set(current.flatMap((c) => c.tutor_ids));
    const byId = tutorById();
    const { countUp } = window.M2L_APP;
    const set = (key, n) => countUp(document.querySelector(`[data-stat="${key}"]`), n);
    set('current', current.length);
    set('tutors', [...teaching].filter((id) => byId.has(id)).length);
    set('missing', current.filter((c) => missing(c).length).length);
    set('old', old.length);
    tabSwitch.count('current', current.length);
    tabSwitch.count('old', old.length);
  }

  // ---------- Current / Old ----------
  const tabSwitch = tabs(document.querySelector('[data-tabs]'), (next) => {
    view = next;
    picked.clear();
    missingOnly = false;
    openIds.clear();
    history.replaceState(null, '', next === 'old' ? '?view=old' : location.pathname);
    renderFilters();
    renderRows();
  });
  tabSwitch.set(view);

  // ---------- Filter: missing info, then one box per tutor ----------
  function renderFilters() {
    const here = inView();
    filterOpts.replaceChildren();
    const option = (text, n, checked, onChange) => {
      const label = el('label', 'lead-filter-opt');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.addEventListener('change', () => { onChange(input.checked); updateFilterButton(); renderRows(); });
      label.append(input, el('span', 'lead-filter-name', text), el('span', 'lead-filter-n', String(n)));
      filterOpts.append(label);
    };
    if (view === 'current') {
      option('Missing info', here.filter((c) => missing(c).length).length, missingOnly, (on) => { missingOnly = on; });
    }
    tutors
      .map((t) => [t, here.filter((c) => c.tutor_ids.includes(t.id) || c.sub_tutor_ids.includes(t.id)).length])
      .filter(([t, n]) => n || picked.has(t.id))
      .forEach(([t, n]) => option(short(t), n, picked.has(t.id), (on) => { if (on) picked.add(t.id); else picked.delete(t.id); }));
    updateFilterButton();
  }

  function updateFilterButton() {
    const n = picked.size + (missingOnly ? 1 : 0);
    filterBadge.textContent = String(n);
    filterBadge.hidden = n === 0;
    filterBtn.classList.toggle('is-on', n > 0);
    filterBtn.setAttribute('aria-label', n ? `Filter: ${n} picked` : 'Filter by tutor or missing info');
  }

  const setMenu = (open) => {
    filterMenu.hidden = !open;
    filterBtn.setAttribute('aria-expanded', String(open));
  };
  filterBtn.addEventListener('click', () => setMenu(filterMenu.hidden));
  document.querySelector('[data-filter-clear]').addEventListener('click', () => {
    picked.clear();
    missingOnly = false;
    renderFilters();
    renderRows();
  });
  document.addEventListener('click', (e) => { if (!filterWrap.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !filterMenu.hidden) { setMenu(false); filterBtn.focus(); }
  });

  // ---------- Rows ----------
  function cell(label, ...children) {
    const td = el('td');
    td.dataset.label = label;
    td.append(...children);
    return td;
  }
  const clamp = (text) => {
    const span = el('span', 'lead-list-clamp', text || '—');
    if (text) span.title = text;
    return span;
  };

  function row(c) {
    const tr = el('tr', 'lead-app-row');

    // The name is the open/close button; clicking anywhere on the row that
    // isn't a button or link does the same
    const who = el('div', 'lead-app-who');
    const nameRow = el('span', 'lead-list-name');
    const nameEl = el('button', 'lead-app-name', c.name);
    nameEl.type = 'button';
    nameEl.insertAdjacentHTML('beforeend', '<svg class="icon lead-app-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
    nameEl.setAttribute('aria-expanded', 'false');
    nameRow.append(nameEl);
    const gaps = c.status === 'current' ? missing(c) : [];
    if (gaps.length) {
      const tag = el('span', 'lead-missing', `${gaps.length} missing`);
      tag.title = `Missing: ${gaps.join(', ')}`;
      nameRow.append(tag);
    }
    who.append(nameRow);
    const email = (parentsOf(c).find((p) => p.email) || {}).email;
    if (email) {
      const e = el('span', 'lead-app-email lead-list-email', email);
      e.title = email;
      who.append(e);
    }
    if (c.status === 'old' && c.ended_at) who.append(el('span', 'lead-app-muted', `Ended ${SHORT.format(new Date(c.ended_at))}`));
    tr.addEventListener('click', (e) => {
      const hit = e.target.closest('button, a, input, select');
      if (hit && hit !== nameEl) return;
      if (String(window.getSelection()).trim()) return; // they were selecting text to copy
      toggle(c, tr);
    });

    const tutorCell = el('div', 'lead-app-who');
    tutorCell.append(el('span', null, joined(c.tutor_ids) || '—'));
    if (names(c.sub_tutor_ids).length) tutorCell.append(el('span', 'lead-app-muted', `Sub: ${joined(c.sub_tutor_ids)}`));

    const del = el('button', 'lead-row-btn lead-row-delete');
    del.type = 'button';
    del.setAttribute('aria-label', `Delete ${c.name}`);
    del.dataset.tip = 'Delete';
    del.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
    del.addEventListener('click', () => askDelete(c));
    // Pencil: shows when you point at the row (always on phones); opens Edit details.
    // Delete sits to its right while the Edit button at the top is on.
    const edit = el('button', 'lead-row-btn lead-row-edit');
    edit.type = 'button';
    edit.setAttribute('aria-label', `Edit ${c.name}’s details`);
    edit.dataset.tip = 'Edit details';
    edit.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON_EDIT}</svg>`;
    edit.addEventListener('click', () => openForm(c));
    const actions = el('div', 'lead-row-actions');
    actions.append(edit, del);

    tr.append(
      cell('Client', who),
      cell('Grade', c.grade || '—'),
      cell('Subjects', clamp(c.subjects)),
      cell('Tutor', tutorCell),
      cell('Days & times', clamp(days(c))),
      cell('Location', clamp(placeShort(c))),
      cell('Actions', actions),
    );
    tr.dataset.id = c.id;
    tr.dataset.search = [c.name, c.grade, c.subjects,
      ...parentsOf(c).flatMap((p) => [p.name, p.role, p.email, p.phone, (p.phone || '').replace(/\D/g, '')]),
      c.location, PLACES[c.place], days(c), c.notes, ...names(c.tutor_ids), ...names(c.sub_tutor_ids)]
      .filter(Boolean).join(' ').toLowerCase();
    return tr;
  }

  // ---------- Open a row: everything about them, right under it ----------
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function toggle(c, tr) {
    const btn = tr.querySelector('.lead-app-name');
    const open = tr.nextElementSibling && tr.nextElementSibling.classList.contains('lead-app-detail')
      ? tr.nextElementSibling : null;
    if (open && open.classList.contains('is-open')) {
      if (unsavedNotes.has(c.id)) unsavedNotes.get(c.id)(); // closing right after typing
      openIds.delete(c.id);
      tr.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
      open.classList.remove('is-open');
      if (reduceMotion.matches) open.remove();
      else {
        open.addEventListener('transitionend', () => open.remove(), { once: true });
        setTimeout(() => open.remove(), 500); // in case the slide never runs
      }
      return;
    }
    if (open) open.remove(); // was still closing
    openIds.add(c.id);
    tr.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
    const panel = detail(c, tr);
    tr.after(panel);
    panel.getBoundingClientRect(); // start closed, so it slides open
    panel.classList.add('is-open');
  }

  // ---------- Notes: one shared box per client, saves on its own ----------
  const NOTES_DELAY = 800;
  const unsavedNotes = new Map(); // client id → save now
  function notesBox(c) {
    const wrap = el('section', 'lead-app-sec lead-app-notes');
    const head = el('div', 'lead-app-notes-head');
    const label = el('label', 'lead-app-sec-title', 'Notes');
    label.htmlFor = `notes-${c.id}`;
    const state = el('span', 'lead-app-notes-state');
    state.setAttribute('aria-live', 'polite');
    head.append(label, state);

    const box = el('textarea', 'lead-app-notes-box');
    box.id = label.htmlFor;
    box.rows = 3;
    box.maxLength = 4000;
    box.placeholder = 'For the whole team: how sessions are going, anything to remember…';
    box.value = c.draft != null ? c.draft : (c.notes || ''); // what they typed survives a redraw

    let timer = null;
    let queue = Promise.resolve(); // one save at a time, in order
    const save = () => {
      clearTimeout(timer);
      unsavedNotes.delete(c.id);
      queue = queue.then(async () => {
        const text = box.value.trim() ? box.value : null;
        if (text === (c.notes || null)) return;
        state.textContent = 'Saving…';
        state.classList.remove('is-error');
        const { data: saved, error: saveError } = await client.from('clients').update({ notes: text }).eq('id', c.id).select(COLS).single();
        if (saveError) {
          state.textContent = 'Couldn’t save. It tries again when you click outside the box.';
          state.classList.add('is-error');
          return;
        }
        const draft = c.draft;
        Object.assign(c, saved);
        c.draft = draft === box.value ? null : draft; // nothing newer typed meanwhile
        state.textContent = 'Saved';
      });
      return queue;
    };
    box.addEventListener('input', () => {
      c.draft = box.value;
      clearTimeout(timer);
      state.textContent = '';
      unsavedNotes.set(c.id, save);
      timer = setTimeout(save, NOTES_DELAY);
    });
    box.addEventListener('blur', save);

    wrap.append(head, box);
    return wrap;
  }
  window.addEventListener('pagehide', () => unsavedNotes.forEach((save) => save()));

  const pill = (text, icon, onClick) => {
    const b = el('button', 'lead-resume');
    b.type = 'button';
    b.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
    b.append(text);
    b.addEventListener('click', onClick);
    return b;
  };
  const ICON_EDIT = '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>';
  const ICON_MOVE = '<path d="M4 7h16v13H4z"/><path d="M9 3h6v4M9 13h6"/>';
  const ICON_BACK = '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>';
  const ICON_CLOSE = '<path d="m6 15 6-6 6 6"/>';

  const link = (text, href, external) => {
    const a = el('a', null, text);
    a.href = href;
    if (external) { a.target = '_blank'; a.rel = 'noopener'; }
    return a;
  };
  const mapLink = (text) => link(text, `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`, true);

  function detail(c, rowEl) {
    const tr = el('tr', 'lead-app-detail');
    const td = el('td');
    td.colSpan = [...tableEl.querySelectorAll('thead th')].filter((th) => getComputedStyle(th).display !== 'none').length;
    const slide = el('div', 'lead-app-slide');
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
    const lines = (...items) => { // several lines in one fact
      const shown = items.filter(Boolean);
      if (!shown.length) return null;
      const span = el('span', 'lead-list-stack');
      shown.forEach((x) => span.append(typeof x === 'string' ? el('span', null, x) : x));
      return span;
    };

    // Parents: who they are, then their phone and email
    const ps = parentsOf(c);
    const parentSec = section(ps.length > 1 ? 'Parents' : 'Parent');
    if (!ps.length) parentSec.append(el('p', 'lead-app-muted', 'No parent details yet.'));
    ps.forEach((p) => {
      const box = el('div', 'lead-list-parent');
      if (parentLabel(p)) box.append(el('span', 'lead-list-parent-name', parentLabel(p)));
      if (p.phone) box.append(link(p.phone, `tel:${p.phone.replace(/\D/g, '')}`));
      if (p.email) box.append(link(p.email, `mailto:${p.email}`));
      parentSec.append(box);
    });

    // Where: the kind of place, then the address (opens in Google Maps)
    let where = null;
    if (c.place === 'virtual') where = 'Virtual';
    else if (c.place === 'office') where = lines('Our office', mapLink(OFFICE));
    else if (c.place === 'other') where = c.location || null;
    else if (c.place) where = lines(PLACES[c.place], c.location ? mapLink(c.location) : null);
    else if (c.location) where = mapLink(c.location);

    const tutorsSec = section('Tutors', facts([
      ['Tutor', joined(c.tutor_ids)],
      ['Sub tutor', joined(c.sub_tutor_ids)],
    ]));
    const gaps = c.status === 'current' ? missing(c) : [];
    if (gaps.length) tutorsSec.append(el('p', 'lead-list-gaps', `Missing: ${gaps.join(', ')}. Edit details to fill it in.`));
    if (c.status === 'old') tutorsSec.append(el('p', 'lead-app-muted', c.ended_at ? `Moved to Old clients ${SHORT.format(new Date(c.ended_at))}` : 'From the sheet’s Old Clients tab'));
    if (c.inquiry_id) {
      const a = el('a', 'lead-list-link', 'Their inquiry');
      a.href = `/leadership/inquiries?open=${c.inquiry_id}`;
      tutorsSec.append(a);
    }

    more.append(
      parentSec,
      section('Sessions', facts([
        ['Grade', c.grade],
        ['Subjects', c.subjects],
        ['Days & times', lines(...L.scheduleLines(c.sessions), c.schedule_note)],
        ['Location', where],
      ])),
      tutorsSec,
      notesBox(c),
    );

    // Who changed it last, then the buttons
    const foot = el('div', 'lead-app-foot lead-list-foot');
    foot.append(el('span', 'lead-app-muted lead-list-edited', edited(c, team)));
    const buttons = el('div', 'lead-list-buttons');
    buttons.append(pill('Edit details', ICON_EDIT, () => openForm(c)));
    if (c.status === 'current') buttons.append(pill('Move to Old clients', ICON_MOVE, () => askMove(c)));
    else buttons.append(pill('Move back to Current', ICON_BACK, () => moveBack(c)));
    const close = pill('Close', ICON_CLOSE, () => {
      toggle(c, rowEl);
      if (rowEl.getBoundingClientRect().top < 0) rowEl.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      rowEl.querySelector('.lead-app-name').focus({ preventScroll: true });
    });
    close.classList.add('lead-app-close');
    close.setAttribute('aria-label', `Close ${c.name}’s details`);
    buttons.append(close);
    foot.append(buttons);
    more.append(foot);

    slide.append(more);
    td.append(slide);
    tr.append(td);
    return tr;
  }

  // ---------- Edit mode: a delete button on each row ----------
  const editBtn = document.querySelector('[data-edit-btn]');
  editBtn.addEventListener('click', () => {
    const on = !sectionEl.classList.contains('is-editing');
    sectionEl.classList.toggle('is-editing', on);
    editBtn.setAttribute('aria-pressed', String(on));
    document.querySelector('[data-edit-label]').textContent = on ? 'Done' : 'Edit';
  });

  // ---------- Asks first: Move to Old clients, Delete ----------
  const ask = document.querySelector('[data-ask-dialog]');
  const confirmFirst = L.asker(ask);

  function askMove(c) {
    confirmFirst({
      title: `Move ${c.name} to Old clients?`,
      text: 'They leave the Current list and the Dashboard count. Their details and notes stay, and you can move them back anytime.',
      yes: 'Move to Old clients',
      busyText: 'Moving…',
      run: () => setStatus(c, 'old'),
    });
  }
  async function moveBack(c) {
    const problem = await setStatus(c, 'current');
    if (problem) window.alert(problem);
  }
  async function setStatus(c, status) {
    const { data: saved, error: saveError } = await client.from('clients').update({ status }).eq('id', c.id).select(COLS).single();
    if (saveError) return 'Couldn’t move them. Please try again.';
    Object.assign(c, saved);
    openIds.delete(c.id);
    renderAll();
    return null;
  }

  function askDelete(c) {
    confirmFirst({
      title: `Delete ${c.name}?`,
      text: 'Their details and notes are removed for good. To keep them, use Move to Old clients instead.',
      yes: 'Delete',
      busyText: 'Deleting…',
      danger: true,
      run: async () => {
        const { data: gone, error: delError } = await client.from('clients').delete().eq('id', c.id).select('id');
        if (delError || !gone || !gone.length) return 'Couldn’t delete it. Please try again.';
        const at = list.findIndex((x) => x.id === c.id);
        if (at !== -1) list.splice(at, 1);
        renderAll();
        return null;
      },
    });
  }

  // =====================================================================
  // Add / Edit details (one form for both)
  // =====================================================================
  const formDialog = document.querySelector('[data-form-dialog]');
  const form = document.querySelector('[data-form]');
  const formTitle = document.querySelector('[data-form-title]');
  const formSub = document.querySelector('[data-form-sub]');
  const formError = document.querySelector('[data-form-error]');
  const formSave = document.querySelector('[data-form-save]');
  const formCancel = document.querySelector('[data-form-cancel]');
  let editing = null; // the client being edited, or { inquiry_id } for a new one
  let formBusy = false;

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
  const clearError = (node) => node.closest('.field')?.classList.remove('has-error');

  // ---------- Grade ----------
  const gradeSel = form.querySelector('[data-grade-pick]');

  // ---------- Subjects: a chip each, + for another ----------
  const subjectsPick = L.chipPicker(form.querySelector('[data-subjects]'), L.SUBJECTS);

  // ---------- Parents: one block each (name, relation, phone, email) ----------
  const parentsHost = form.querySelector('[data-parents]');
  const parentAdd = form.querySelector('[data-parent-add]');
  let parentUid = 0;
  function parentBlock(p = {}) {
    const n = ++parentUid;
    const box = el('div', 'lead-list-parent-box');
    const head = el('div', 'lead-list-parent-head');
    const title = el('span', 'lead-list-parent-title');
    const remove = el('button', 'lead-list-remove', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () => {
      box.remove();
      renumberParents();
      parentsHost.querySelector('input')?.focus();
    });
    head.append(title, remove);

    const grid = el('div', 'lead-list-fields lead-list-fields--tight');
    const field = (labelText, control) => {
      const f = el('div', 'field');
      const label = el('label', null, labelText);
      control.id = `p${n}-${control.name}`;
      label.htmlFor = control.id;
      f.append(label, control);
      grid.append(f);
      return control;
    };
    const input = (name, type, placeholder, value, max) => {
      const i = el('input');
      i.name = name;
      i.type = type;
      i.placeholder = placeholder;
      i.maxLength = max;
      i.autocomplete = 'off';
      i.value = value || '';
      i.addEventListener('input', () => clearError(i));
      return i;
    };
    field('Name', input('p_name', 'text', 'First name', p.name, 100));
    const role = el('select', 'select-full');
    role.name = 'p_role';
    field('Relation', role);
    fillSelect(role, 'Pick one', RELATIONS.map((r) => [r, r]), p.role);
    const phone = field('Phone', input('p_phone', 'tel', '571-555-0100', L.phoneText(p.phone) || p.phone, 40)); // no tight cap: a pasted +1 (571) … still fits, then formats
    phone.inputMode = 'tel';
    L.phoneBox(phone);
    field('Email', input('p_email', 'email', 'name@example.com', p.email, 254));

    box.append(head, grid);
    parentsHost.append(box);
    renumberParents();
    return box;
  }
  function renumberParents() {
    const boxes = [...parentsHost.children];
    boxes.forEach((b, i) => {
      b.querySelector('.lead-list-parent-title').textContent = `Parent ${i + 1}`;
      b.classList.toggle('is-only', boxes.length === 1); // one parent: no "Parent 1" or Remove
    });
    parentAdd.hidden = boxes.length >= MAX_PARENTS;
  }
  parentAdd.addEventListener('click', () => parentBlock().querySelector('input').focus());
  const getParents = () => [...parentsHost.children].map((b) => ({
    name: b.querySelector('[name="p_name"]').value.trim(),
    role: b.querySelector('[name="p_role"]').value,
    phone: b.querySelector('[name="p_phone"]').value.trim(),
    email: b.querySelector('[name="p_email"]').value.trim(),
  })).filter((p) => p.name || p.role || p.phone || p.email);

  // ---------- Days: a chip per day; each picked day gets its times ----------
  const daysHost = form.querySelector('[data-days]');
  const timesHost = form.querySelector('[data-times]');
  const chosenTimes = new Map(); // day → { start, end } (kept while days are ticked on and off)
  L.DAYS.forEach(([d, long]) => {
    const label = el('label', 'chip');
    label.title = long;
    const input = el('input');
    input.type = 'checkbox';
    input.value = d;
    input.addEventListener('change', renderTimes);
    label.append(input, el('span', null, d));
    daysHost.append(label);
  });
  const timeChoices = (after) => L.TIMES.filter((t) => !after || L.minutes(t) > L.minutes(after)).map((t) => [t, L.timeLabel(t)]);
  function renderTimes() {
    timesHost.replaceChildren();
    [...daysHost.querySelectorAll('input:checked')].forEach((input) => {
      const day = input.value;
      const t = chosenTimes.get(day) || { start: null, end: null };
      chosenTimes.set(day, t);
      const rowEl = el('div', 'lead-list-time');
      rowEl.append(el('span', 'lead-list-time-day', L.DAYS[L.dayIndex(day)][1]));
      const start = el('select', 'lead-list-time-pick');
      start.setAttribute('aria-label', `${L.DAYS[L.dayIndex(day)][1]} start time`);
      const to = el('span', 'lead-list-time-to', 'to');
      const end = el('select', 'lead-list-time-pick');
      end.setAttribute('aria-label', `${L.DAYS[L.dayIndex(day)][1]} end time`);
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
        if (t.start && (!t.end || L.minutes(t.end) <= L.minutes(t.start))) {
          const hour = L.TIMES.find((x) => L.minutes(x) === L.minutes(t.start) + 60);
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
  function setDays(sessions) {
    chosenTimes.clear();
    (sessions || []).forEach((s) => chosenTimes.set(s.day, { start: s.start || null, end: s.end || null }));
    daysHost.querySelectorAll('input').forEach((i) => { i.checked = chosenTimes.has(i.value); });
    renderTimes();
  }
  const getSessions = () => [...daysHost.querySelectorAll('input:checked')].map((i) => {
    const t = chosenTimes.get(i.value) || {};
    return { day: i.value, start: t.start || null, end: t.start ? t.end || null : null };
  });

  // ---------- Where: the kind of place, then the address or name ----------
  const placeSel = form.querySelector('[data-place-pick]');
  const whereField = form.querySelector('[data-where-field]');
  const whereLabel = form.querySelector('[data-where-label]');
  const whereInput = form.querySelector('[data-where-input]');
  const officeNote = form.querySelector('[data-office-note]');
  const WHERE = {
    home: ['Address', 'Street, city'],
    library: ['Which library', 'Centreville Library'],
    other: ['Where', 'Describe the place'],
  };
  function syncPlace() {
    const kind = placeSel.value;
    whereField.hidden = !WHERE[kind];
    officeNote.hidden = kind !== 'office';
    if (WHERE[kind]) [whereLabel.textContent, whereInput.placeholder] = WHERE[kind];
  }
  placeSel.addEventListener('change', syncPlace);
  whereInput.addEventListener('input', () => clearError(whereInput));

  // ---------- Tutor and Sub tutor: a chip per current tutor, with how many clients they have ----------
  function chips(key, chosen) {
    const host = form.querySelector(`[data-pick="${key}"]`);
    host.replaceChildren();
    tutors
      .filter((t) => t.status === 'current' || chosen.includes(t.id))
      .forEach((t) => {
        const label = el('label', 'chip');
        const input = el('input');
        input.type = 'checkbox';
        input.value = t.id;
        input.checked = chosen.includes(t.id);
        input.addEventListener('change', () => {
          // Nobody is both the tutor and the sub tutor
          if (!input.checked) return;
          const other = form.querySelector(`[data-pick="${key === 'tutor_ids' ? 'sub_tutor_ids' : 'tutor_ids'}"] input[value="${t.id}"]`);
          if (other) other.checked = false;
        });
        const n = currentCount(t.id);
        const span = el('span', null, short(t));
        span.append(el('small', 'lead-list-chip-n', ` · ${n}`));
        label.title = `${t.name}: ${n} current client${n === 1 ? '' : 's'}`;
        label.append(input, span);
        host.append(label);
      });
  }
  const chosenIds = (key) => [...form.querySelectorAll(`[data-pick="${key}"] input:checked`)].map((i) => i.value);

  // ---------- Open, check, save ----------
  function openForm(c, prefill = {}, sub = '') {
    editing = c || { inquiry_id: prefill.inquiry_id || null };
    const src = c || prefill;
    formTitle.textContent = c ? `Edit ${c.name}’s details` : 'Add a client';
    formSub.textContent = sub;
    formSub.hidden = !sub;
    form.elements.name.value = src.name || '';
    fillSelect(gradeSel, 'Pick a grade', GRADES.map((g) => [g, g]), src.grade);
    subjectsPick.set(src.subjects);
    parentsHost.replaceChildren();
    const ps = parentsOf(src);
    (ps.length ? ps : [{}]).forEach((p) => parentBlock(p));
    setDays(src.sessions);
    form.elements.schedule_note.value = src.schedule_note || '';
    placeSel.value = src.place || '';
    dropdown(placeSel).sync();
    whereInput.value = src.location || '';
    syncPlace();
    chips('tutor_ids', (c && c.tutor_ids) || []);
    chips('sub_tutor_ids', (c && c.sub_tutor_ids) || []);
    form.querySelectorAll('.field.has-error').forEach((f) => f.classList.remove('has-error'));
    formError.textContent = '';
    formSave.textContent = c ? 'Save changes' : 'Add client';
    delete formSave.dataset.label;
    formDialog.showModal();
    popup.opened();
    form.elements.name.focus();
  }

  // Cancel, ×, Esc or a click outside: closes, or asks "Discard your changes?" first
  const popup = L.formPopup({ dialog: formDialog, state: () => formState(), ask: confirmFirst, busy: () => formBusy });
  form.elements.name.addEventListener('input', () => clearError(form.elements.name));

  // First problem as [box, message], or null
  function problem(values) {
    if (!values.name) return [form.elements.name, 'Add the client’s name.'];
    for (const b of parentsHost.children) {
      const phone = b.querySelector('[name="p_phone"]');
      const email = b.querySelector('[name="p_email"]');
      if (phone.value && phone.value.replace(/\D/g, '').length !== 10) return [phone, 'Phone numbers need all 10 digits.'];
      if (email.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) return [email, 'That email doesn’t look right.'];
    }
    return null;
  }

  function collect() {
    const place = placeSel.value || null;
    const values = {
      name: form.elements.name.value.trim() || null,
      grade: gradeSel.value || null,
      subjects: subjectsPick.get() || null,
      parents: getParents(),
      sessions: getSessions(),
      schedule_note: form.elements.schedule_note.value.trim() || null,
      place,
      location: needsWhere(place) ? whereInput.value.trim() || null : null,
      tutor_ids: chosenIds('tutor_ids'),
    };
    values.sub_tutor_ids = chosenIds('sub_tutor_ids').filter((id) => !values.tutor_ids.includes(id));
    return values;
  }
  // Everything in the boxes, typed but unsaved included (to spot changes)
  const formState = () => JSON.stringify([collect(), subjectsPick.typed(), whereInput.value.trim(),
    [...parentsHost.querySelectorAll('input')].map((i) => i.value.trim())]);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (formBusy) return;
    subjectsPick.finish();
    const values = collect();
    const bad = problem(values);
    if (bad) {
      const [box, message] = bad;
      form.querySelectorAll('.field.has-error').forEach((f) => f.classList.remove('has-error'));
      box.closest('.field').classList.add('has-error');
      formError.textContent = message;
      box.focus();
      return;
    }

    formBusy = true;
    formCancel.disabled = true;
    setBusy(formSave, editing.id ? 'Saving…' : 'Adding…');
    formError.textContent = '';
    const isNew = !editing.id;
    const query = isNew
      ? client.from('clients').insert({ ...values, inquiry_id: editing.inquiry_id || null })
      : client.from('clients').update(values).eq('id', editing.id);
    const { data: saved, error: saveError } = await query.select(COLS).single();
    formBusy = false;
    formCancel.disabled = false;
    setBusy(formSave, null);
    if (saveError) {
      formError.textContent = 'Couldn’t save. Check your connection and try again.';
      return;
    }
    if (isNew) list.push(saved);
    else Object.assign(editing, saved);
    formDialog.close();
    if (isNew && view !== 'current') { view = 'current'; tabSwitch.set('current'); history.replaceState(null, '', location.pathname); }
    openIds.add(saved.id);
    renderAll();
    if (isNew) scrollTo(saved.id);
  });

  document.querySelector('[data-add-btn]').addEventListener('click', () => openForm(null));

  // ---------- Download as spreadsheet (the tab you're on, like the sheet's columns) ----------
  document.querySelector('[data-download-btn]').addEventListener('click', () => {
    const each = (c, key) => parentsOf(c).map((p) => p[key]).filter(Boolean).join('\n');
    const rows = sorted(inView()).map((c) => [
      c.name, c.grade, c.subjects,
      parentsOf(c).map(parentLabel).filter(Boolean).join('\n'), each(c, 'email'), each(c, 'phone'),
      c.place ? PLACES[c.place] : '', c.place === 'office' ? OFFICE : c.location, days(c),
      joined(c.tutor_ids), joined(c.sub_tutor_ids), c.notes,
      ...(view === 'old' ? [c.ended_at ? SHORT.format(new Date(c.ended_at)) : ''] : [missing(c).length ? `Missing: ${missing(c).join(', ')}` : 'Complete']),
    ]);
    downloadCsv(`Mindset2Learn ${view === 'old' ? 'old' : 'current'} clients ${today()}.csv`,
      ['Client', 'Grade', 'Subjects', 'Parent', 'Parent Email', 'Parent Phone', 'Where', 'Address', 'Days & Times', 'Tutor', 'Sub Tutor', 'Notes', view === 'old' ? 'Ended' : 'Info Status'],
      rows);
  });

  // ---------- Sorting: click a column heading; click again to flip ----------
  const SORTS = {
    name: { first: 'asc', value: (c) => c.name.toLowerCase() },
    grade: { first: 'asc', value: (c) => gradeRank(c.grade) },
    tutor: { first: 'asc', value: (c) => (joined(c.tutor_ids) || '~').toLowerCase() },
  };
  let sortKey = 'name';
  let sortDir = 'asc';

  function sorted(items) {
    const { value } = SORTS[sortKey];
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...items].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va < vb) return -dir;
      if (va > vb) return dir;
      return a.name.localeCompare(b.name);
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
    const text = searchEl.value.trim().toLowerCase();
    rowsEl.replaceChildren();
    updateSortHeads();
    const here = inView();
    const shown = sorted(here.filter((c) => (picked.size === 0 || [...c.tutor_ids, ...c.sub_tutor_ids].some((id) => picked.has(id)))
      && (!missingOnly || missing(c).length)))
      .map((c) => [c, row(c)])
      .filter(([, tr]) => !text || tr.dataset.search.includes(text));
    shown.forEach(([c, tr]) => {
      rowsEl.append(tr);
      if (!openIds.has(c.id)) return;
      // Was open before sorting / filtering: stays open (no slide this time)
      const panel = detail(c, tr);
      panel.classList.add('is-open');
      tr.classList.add('is-open');
      tr.querySelector('.lead-app-name').setAttribute('aria-expanded', 'true');
      rowsEl.append(panel);
    });
    tableEl.hidden = shown.length === 0;
    emptyEl.hidden = shown.length > 0;
    emptyEl.textContent = here.length === 0
      ? (view === 'old' ? 'No old clients. Moving a client to Old clients puts them here.' : 'No current clients yet. Add one with Add client.')
      : 'No clients match.';
    countEl.textContent = shown.length === here.length ? `${here.length} total` : `${shown.length} of ${here.length}`;
  }

  function renderAll() {
    renderStats();
    renderFilters();
    renderRows();
  }

  // Jump to a row (opened), now and again once it has slid open
  function scrollTo(id) {
    const tr = rowsEl.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
    if (!tr) return;
    const jump = () => tr.scrollIntoView({ block: 'start', behavior: 'instant' });
    jump();
    const panel = tr.nextElementSibling;
    let done = false;
    const after = () => { if (!done) { done = true; jump(); } };
    if (panel) panel.addEventListener('transitionend', after, { once: true });
    setTimeout(after, 700);
  }

  searchEl.addEventListener('input', renderRows);
  renderAll();

  // ---------- Links: ?open=ID (from the Tutors page) and ?add=INQUIRY_ID (from Inquiries) ----------
  await (async function fromLink() {
    const params = new URLSearchParams(location.search);
    const openId = params.get('open');
    const addFrom = params.get('add');
    if (!openId && !addFrom) return;
    history.replaceState(null, '', view === 'old' ? '?view=old' : location.pathname); // only once
    if (openId) {
      const c = list.find((x) => x.id === openId);
      if (!c) return;
      if (c.status !== view) { view = c.status; tabSwitch.set(view); history.replaceState(null, '', view === 'old' ? '?view=old' : location.pathname); }
      searchEl.value = '';
      picked.clear();
      missingOnly = false;
      openIds.add(c.id);
      renderAll();
      scrollTo(c.id);
      return;
    }
    // Already added from this inquiry: open that client instead
    const already = list.find((x) => x.inquiry_id === addFrom);
    if (already) {
      if (already.status !== view) { view = already.status; tabSwitch.set(view); }
      openIds.add(already.id);
      renderAll();
      scrollTo(already.id);
      return;
    }
    const { data: inq } = await client.from('inquiries')
      .select('id, first_name, last_name, email, phone, address').eq('id', addFrom).maybeSingle();
    if (!inq) return;
    const parent = `${inq.first_name || ''} ${inq.last_name || ''}`.trim();
    openForm(null, {
      inquiry_id: inq.id,
      parents: [{ name: parent, role: '', phone: inq.phone || '', email: inq.email || '' }],
      place: inq.address ? 'home' : null,
      location: inq.address,
    }, `From ${parent || 'their'} inquiry: the parent’s details are filled in. Add the child’s name and the rest.`);
  })();

  // ---------- Live updates (no refreshing needed) ----------
  // Every 20 seconds and when you come back to the tab, the list reloads.
  // Open rows stay open and notes being typed are kept. While you're typing
  // or a popup is open, the redraw waits.
  async function refresh() {
    const [fresh, freshTutors] = await Promise.all([loadClients(), loadTutors()]);
    if (fresh.error) return; // try again next time
    if (!freshTutors.error) tutors.splice(0, tutors.length, ...freshTutors.data);
    const old = new Map(list.map((c) => [c.id, c]));
    list.splice(0, list.length, ...fresh.data.map((r) => {
      const c = old.get(r.id);
      if (!c) return r;
      const typing = c.draft != null;
      const notes = c.notes;
      Object.assign(c, r); // same object, so an open popup still points at it
      if (typing) c.notes = notes;
      return c;
    }));
    redraw();
  }

  let redrawLater = false;
  function userBusy() {
    if (formDialog.open || ask.open) return true;
    const a = document.activeElement;
    return !!(a && rowsEl.contains(a) && a.matches('textarea, input'));
  }
  function redraw() {
    if (userBusy()) { redrawLater = true; return; }
    redrawLater = false;
    const focused = document.activeElement && document.activeElement.closest && document.activeElement.closest('.lead-app-name');
    const focusName = focused ? focused.textContent : null;
    renderAll();
    if (focusName) {
      const again = [...rowsEl.querySelectorAll('.lead-app-name')].find((b) => b.textContent === focusName);
      if (again) again.focus({ preventScroll: true });
    }
  }
  const catchUp = () => setTimeout(() => { if (redrawLater && !userBusy()) redraw(); }, 0);
  document.addEventListener('focusout', catchUp);
  document.addEventListener('click', catchUp);
  formDialog.addEventListener('close', catchUp);
  ask.addEventListener('close', catchUp);
  window.M2L_APP.onActivity(refresh);
})();
