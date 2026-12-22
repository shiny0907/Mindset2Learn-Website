// Tutors (migration 026): the website's copy of the sheet's "Tutor Contacts"
// tab (now the master copy). One short row per tutor: name, how many clients,
// can take more or full, what they teach, grades, phone. Click a row for the
// tutor's profile page (tutor.js): their week, clients, contact, application,
// and Move to Past tutors.
// New clients (032): the hours they have left ("4 of 10 hrs open") when
// they've said how many they want, or Can take more / Full / Not set yet.
// Filter → Free at (a day and hour): only tutors free then, not tutoring or
// driving, and with room.
// Pencil (point at a row) = Edit details; the Edit button at the top shows
// Delete. Past tutors leave the Tutor Map and the tutor picker on Clients.
// /leadership/tutors?open=ID goes to that tutor's profile, ?edit=ID opens its Edit details form
// (&from=profile: the Tutor profile page's Edit button, which goes back there after).
(async () => {
  'use strict';

  // Old links to one tutor (?open=ID) go to their profile now
  const openId = new URLSearchParams(location.search).get('open');
  if (openId) { location.replace(`/leadership/tutor?id=${encodeURIComponent(openId)}`); return; }

  const { client } = await window.M2L_APP.start('tutors');
  const L = window.M2L_LISTS;
  const { el, downloadCsv, today, tabs, edited } = L;
  const { setBusy } = window.M2L;

  const rowsEl = document.querySelector('[data-rows]');
  const tableEl = document.querySelector('.lead-table-wrap');
  const filterWrap = document.querySelector('[data-filter]');
  const filterBtn = document.querySelector('[data-filter-btn]');
  const filterMenu = document.querySelector('[data-filter-menu]');
  const filterOpts = document.querySelector('[data-filter-opts]');
  const filterBadge = document.querySelector('[data-filter-badge]');
  const searchEl = document.querySelector('[data-search]');
  const countEl = document.querySelector('[data-count]');
  const emptyEl = document.querySelector('[data-empty]');
  const sectionEl = document.querySelector('.lead-roster');

  window.M2L_APP.skeleton(rowsEl, { rows: 6, cols: tableEl.querySelectorAll('thead th').length });

  // ---------- Load ----------
  const COLS = 'id, created_at, updated_at, updated_by, updated_by_tutor, name, nickname, status, phone, email, address, lat, lng, subjects, grades, taking_clients, notes, sheet_path, free_hours, max_hours';
  const loadTutors = () => client.from('tutors').select(COLS).order('name');
  const loadClients = () => client.from('clients').select('id, name, grade, sessions, schedule_note, place, tutor_ids, sub_tutor_ids').eq('status', 'current').order('name');

  const [{ data, error }, { data: clientRows }, team] = await Promise.all([
    loadTutors(), loadClients(), window.M2L_APP.team().catch(() => null),
  ]);
  if (error) {
    document.querySelectorAll('[data-stat]').forEach((n) => { n.textContent = '–'; });
    rowsEl.replaceChildren();
    tableEl.hidden = true;
    emptyEl.textContent = error.code === '42703'
      ? 'Run migration 026 in Supabase to turn this on.'
      : 'Couldn’t load tutors. Refresh the page to try again.';
    emptyEl.hidden = false;
    return;
  }

  const list = data;
  const clients = clientRows || [];
  let view = new URLSearchParams(location.search).get('view') === 'past' ? 'past' : 'current';
  const picked = new Set(); // Filter menu: 'open', 'full', 'none', or 'subject:Math'

  // ---------- Little bits of text ----------
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const teaches = (t) => clients.filter((c) => c.tutor_ids.includes(t.id));
  const subsFor = (t) => clients.filter((c) => c.sub_tutor_ids.includes(t.id) && !c.tutor_ids.includes(t.id));
  // Can take more clients: true, false, or null = not set yet
  const TAKING = { yes: 'Can take more', no: 'Full', unset: 'Not set yet' };
  const takingKey = (t) => (t.taking_clients === true ? 'yes' : t.taking_clients === false ? 'no' : 'unset');
  // Room for more (032): their hours a week minus the hours booked
  const openHours = (t) => (t.max_hours != null ? t.max_hours - L.bookedHours(teaches(t)) : null);
  const roomKey = (t) => {
    if (t.taking_clients === false) return 'no';
    const open = openHours(t);
    if (open != null) return open > 0 ? 'yes' : 'no';
    return takingKey(t);
  };
  const roomText = (t) => {
    const open = openHours(t);
    if (t.taking_clients === false || open == null) return TAKING[roomKey(t)];
    return open > 0 ? `${L.hoursText(open)} of ${t.max_hours} hrs open` : `Full (${t.max_hours} hrs)`;
  };
  // Free at "Tue 5 PM": ticked as free, not tutoring or driving then, and has room
  const busyOf = new Map(); // tutor id → their busy hours (worked out once per redraw)
  const freeAt = (t, key) => {
    if (!busyOf.has(t.id)) busyOf.set(t.id, L.busyHours(teaches(t)));
    return (t.free_hours || []).includes(key) && !busyOf.get(t.id).has(key) && roomKey(t) !== 'no';
  };
  let freeKey = ''; // the Free at filter, or '' = off
  const subjectsOf = (t) => String(t.subjects || '').split(',').map((s) => s.trim()).filter(Boolean);
  const inView = () => list.filter((t) => t.status === view);

  // ---------- Totals and the tab counts ----------
  function renderStats() {
    const current = list.filter((t) => t.status === 'current');
    const { countUp } = window.M2L_APP;
    const set = (key, n) => countUp(document.querySelector(`[data-stat="${key}"]`), n);
    set('current', current.length);
    set('teaching', current.filter((t) => teaches(t).length).length);
    set('open', current.filter((t) => roomKey(t) === 'yes').length);
    set('past', list.length - current.length);
    tabSwitch.count('current', current.length);
    tabSwitch.count('past', list.length - current.length);
  }

  // ---------- Current / Past ----------
  const tabSwitch = tabs(document.querySelector('[data-tabs]'), (next) => {
    view = next;
    picked.clear();
    clearFree(); // (only runs on a click, after it's set up)
    history.replaceState(null, '', next === 'past' ? '?view=past' : location.pathname);
    renderFilters();
    renderRows();
  });
  tabSwitch.set(view);

  // ---------- Filter: can take more / full / no clients, then by subject ----------
  const FILTERS = [
    ['open', 'Can take more clients', (t) => roomKey(t) === 'yes'],
    ['full', 'Full right now', (t) => roomKey(t) === 'no'],
    ['unset', 'Not set yet', (t) => roomKey(t) === 'unset'],
    ['none', 'No clients right now', (t) => !teaches(t).length],
  ];
  function matches(t) {
    if (freeKey && !freeAt(t, freeKey)) return false;
    if (!picked.size) return true;
    const kinds = FILTERS.filter(([key]) => picked.has(key));
    const subjects = [...picked].filter((k) => k.startsWith('subject:')).map((k) => k.slice(8).toLowerCase());
    return kinds.every(([, , test]) => test(t))
      && (!subjects.length || subjectsOf(t).some((s) => subjects.includes(s.toLowerCase())));
  }
  function renderFilters() {
    const here = inView();
    filterOpts.replaceChildren();
    const option = (key, text, n) => {
      const label = el('label', 'lead-filter-opt');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = picked.has(key);
      input.addEventListener('change', () => {
        if (input.checked) picked.add(key); else picked.delete(key);
        updateFilterButton();
        renderRows();
      });
      label.append(input, el('span', 'lead-filter-name', text), el('span', 'lead-filter-n', String(n)));
      filterOpts.append(label);
    };
    FILTERS.forEach(([key, text, test]) => option(key, text, here.filter(test).length));
    const subjects = [...new Set(here.flatMap(subjectsOf))].sort((a, b) => a.localeCompare(b));
    subjects.forEach((s) => option(`subject:${s}`, `Teaches ${s}`, here.filter((t) => subjectsOf(t).includes(s)).length));
    updateFilterButton();
  }
  function updateFilterButton() {
    const n = picked.size + (freeKey ? 1 : 0);
    filterBadge.textContent = String(n);
    filterBadge.hidden = n === 0;
    filterBtn.classList.toggle('is-on', n > 0);
    filterBtn.setAttribute('aria-label', n ? `Filter: ${n} picked` : 'Filter tutors');
  }
  const setMenu = (open) => {
    filterMenu.hidden = !open;
    filterBtn.setAttribute('aria-expanded', String(open));
  };
  filterBtn.addEventListener('click', () => setMenu(filterMenu.hidden));
  // Free at: a day and an hour (both, or it's off)
  const freeDay = document.querySelector('[data-free-day]');
  const freeHour = document.querySelector('[data-free-hour]');
  L.fillSelect(freeDay, 'Any day', L.DAYS.map(([d, long]) => [d, long]), '');
  const hourChoices = [];
  for (let h = L.HOUR_FIRST; h <= L.HOUR_LAST; h++) hourChoices.push([L.hourName(h), `${L.hourName(h)} to ${L.hourName(h + 1)}`]);
  L.fillSelect(freeHour, 'Any time', hourChoices, '');
  const syncFree = () => {
    freeKey = freeDay.value && freeHour.value ? `${freeDay.value} ${freeHour.value}` : '';
    updateFilterButton();
    renderRows();
  };
  freeDay.addEventListener('change', syncFree);
  freeHour.addEventListener('change', syncFree);
  const clearFree = () => {
    freeDay.value = '';
    freeHour.value = '';
    window.M2L_DROPDOWN.enhance(freeDay).sync();
    window.M2L_DROPDOWN.enhance(freeHour).sync();
    freeKey = '';
  };
  document.querySelector('[data-filter-clear]').addEventListener('click', () => {
    clearFree();
    picked.clear();
    renderFilters();
    renderRows();
  });
  document.addEventListener('click', (e) => { if (!filterWrap.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !filterMenu.hidden) { setMenu(false); filterBtn.focus(); }
  });

  // ---------- Rows: one short line per tutor; click one for their profile ----------
  const ICON = {
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    del: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  };
  const svg = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;
  const iconBtn = (cls, label, tip, icon, onClick) => {
    const b = el('button', `lead-row-btn ${cls}`);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.dataset.tip = tip;
    b.innerHTML = svg(icon);
    b.addEventListener('click', onClick);
    return b;
  };
  const link = (text, href) => {
    const a = el('a', null, text);
    a.href = href;
    return a;
  };
  const profileUrl = (t) => `/leadership/tutor?id=${t.id}`;
  function cell(label, ...children) {
    const td = el('td');
    td.dataset.label = label;
    td.append(...children);
    return td;
  }
  // "Math, Reading, Science +8 more" (all of them when you point at it, and on the profile)
  function teachText(t) {
    const all = subjectsOf(t);
    if (!all.length) return el('span', 'lead-app-muted', '—');
    const span = el('span', null, all.length > 3 ? `${all.slice(0, 3).join(', ')} +${all.length - 3} more` : all.join(', '));
    if (all.length > 3) span.title = all.join(', ');
    return span;
  }
  function takingTag(t) {
    const p = el('span', 'lead-roster-taking', roomText(t));
    p.dataset.taking = roomKey(t);
    return p;
  }

  function row(t) {
    const tr = el('tr', 'lead-app-row lead-tutor-row');
    tr.dataset.id = t.id;
    const mine = teaches(t);
    const subs = subsFor(t);

    // The name links to their profile; clicking anywhere else on the row
    // (not a button or the phone number) goes there too
    const who = el('div', 'lead-app-who');
    const nameEl = el('a', 'lead-app-name', t.name);
    nameEl.href = profileUrl(t);
    who.append(nameEl);
    tr.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, select')) return;
      if (String(window.getSelection()).trim()) return; // they were selecting text to copy
      location.href = profileUrl(t);
    });

    const count = el('span', 'lead-list-stack');
    count.append(el('span', null, String(mine.length)));
    if (subs.length) count.append(el('span', 'lead-app-muted', `+${subs.length} sub`));

    const actions = el('div', 'lead-row-actions');
    actions.append(
      iconBtn('lead-row-edit', `Edit ${t.name}’s details`, 'Edit details', 'edit', () => openForm(t)),
      iconBtn('lead-row-delete', `Delete ${t.name}`, 'Delete', 'del', () => askDelete(t)),
    );

    tr.append(
      cell('Name', who),
      cell('Clients', count),
      cell('New clients', t.status === 'current' ? takingTag(t) : el('span', 'lead-app-muted', '—')),
      cell('Teaches', teachText(t)),
      cell('Grades', L.gradesText(t.grades) || '—'),
      cell('Phone', t.phone ? link(t.phone, `tel:${t.phone.replace(/\D/g, '')}`) : '—'),
      cell('Actions', actions),
    );
    tr.dataset.search = [t.name, t.nickname, t.phone, (t.phone || '').replace(/\D/g, ''), t.email, t.address,
      t.subjects, t.grades, L.gradesText(t.grades), t.notes, ...mine.map((c) => c.name), ...subs.map((c) => c.name)]
      .filter(Boolean).join(' ').toLowerCase();
    return tr;
  }

  // ---------- Sorting: click a column heading; click again to flip ----------
  const SORTS = {
    name: { first: 'asc', value: (t) => t.name.toLowerCase() },
    clients: { first: 'desc', value: (t) => teaches(t).length },
    taking: { first: 'asc', value: (t) => ['yes', 'no', 'unset'].indexOf(roomKey(t)) * 100 - (openHours(t) || 0) },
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
    busyOf.clear(); // sessions may have changed (live updates)
    const text = searchEl.value.trim().toLowerCase();
    rowsEl.replaceChildren();
    updateSortHeads();
    const here = inView();
    const shown = sorted(here.filter(matches))
      .map((t) => [t, row(t)])
      .filter(([, tr]) => !text || tr.dataset.search.includes(text));
    shown.forEach(([, tr]) => rowsEl.append(tr));
    tableEl.hidden = shown.length === 0;
    emptyEl.hidden = shown.length > 0;
    emptyEl.textContent = here.length === 0
      ? (view === 'past' ? 'No past tutors. Moving a tutor to Past tutors puts them here.' : 'No tutors yet. Add one with Add tutor.')
      : 'No tutors match.';
    countEl.textContent = shown.length === here.length ? `${here.length} total` : `${shown.length} of ${here.length}`;
  }
  function renderAll() {
    renderStats();
    renderFilters();
    renderRows();
  }

  // ---------- Edit mode: a delete button on each row ----------
  const editBtn = document.querySelector('[data-edit-btn]');
  editBtn.addEventListener('click', () => {
    const on = !sectionEl.classList.contains('is-editing');
    sectionEl.classList.toggle('is-editing', on);
    editBtn.setAttribute('aria-pressed', String(on));
    document.querySelector('[data-edit-label]').textContent = on ? 'Done' : 'Edit';
  });

  // ---------- Asks first: Delete (Move to Past tutors is on the profile) ----------
  const ask = document.querySelector('[data-ask-dialog]');
  const confirmFirst = L.asker(ask);

  function askDelete(t) {
    const n = teaches(t).length + subsFor(t).length;
    confirmFirst({
      title: `Delete ${t.name}?`,
      text: `Their details are removed for good${n ? ` and they come off ${plural(n, 'client')}` : ''}. To keep them, use Move to Past tutors instead.`,
      yes: 'Delete',
      busyText: 'Deleting…',
      danger: true,
      run: async () => {
        const { data: gone, error: delError } = await client.from('tutors').delete().eq('id', t.id).select('id');
        if (delError || !gone || !gone.length) return 'Couldn’t delete it. Please try again.';
        if (t.sheet_path) client.storage.from('tutor-sheets').remove([t.sheet_path]); // their Meet your tutor PDF (029)
        list.splice(list.indexOf(t), 1);
        clients.forEach((c) => {
          c.tutor_ids = c.tutor_ids.filter((id) => id !== t.id);
          c.sub_tutor_ids = c.sub_tutor_ids.filter((id) => id !== t.id);
        });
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
  const formError = document.querySelector('[data-form-error]');
  const formSave = document.querySelector('[data-form-save]');
  const formCancel = document.querySelector('[data-form-cancel]');
  const subjectsPick = L.chipPicker(form.querySelector('[data-subjects]'), L.SUBJECTS);
  const gradesPick = L.chipPicker(form.querySelector('[data-grades]'), L.GRADES);
  const TEXT = ['name', 'nickname', 'phone', 'email', 'address', 'notes'];
  let editing = null;
  let formBusy = false;
  L.phoneBox(form.elements.phone);
  TEXT.forEach((f) => form.elements[f].addEventListener('input', () => form.elements[f].closest('.field').classList.remove('has-error')));

  function collect() {
    const v = {};
    TEXT.forEach((f) => { v[f] = form.elements[f].value.trim() || null; });
    v.subjects = subjectsPick.get() || null;
    v.grades = gradesPick.get() || null;
    const taking = form.elements.taking.value;
    v.taking_clients = taking === 'yes' ? true : taking === 'no' ? false : null;
    return v;
  }
  const formState = () => JSON.stringify([collect(), subjectsPick.typed()]);
  const popup = L.formPopup({ dialog: formDialog, state: formState, ask: confirmFirst, busy: () => formBusy });

  function openForm(t) {
    editing = t || null;
    formTitle.textContent = t ? `Edit ${t.name}’s details` : 'Add a tutor';
    TEXT.forEach((f) => { form.elements[f].value = (t && t[f]) || ''; });
    if (t && t.phone) form.elements.phone.value = L.phoneText(t.phone) || t.phone;
    subjectsPick.set(t && t.subjects);
    gradesPick.set(t && t.grades);
    form.elements.taking.value = t ? takingKey(t) : 'unset';
    form.querySelectorAll('.field.has-error').forEach((f) => f.classList.remove('has-error'));
    formError.textContent = '';
    formSave.textContent = t ? 'Save changes' : 'Add tutor';
    delete formSave.dataset.label;
    formDialog.showModal();
    popup.opened();
    form.elements.name.focus();
  }

  function problem(v) {
    if (!v.name) return [form.elements.name, 'Add the tutor’s name.'];
    if (v.phone && v.phone.replace(/\D/g, '').length !== 10) return [form.elements.phone, 'Phone numbers need all 10 digits.'];
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return [form.elements.email, 'That email doesn’t look right.'];
    return null;
  }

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
    setBusy(formSave, editing ? 'Saving…' : 'Adding…');
    formError.textContent = '';
    const query = editing
      ? client.from('tutors').update(values).eq('id', editing.id)
      : client.from('tutors').insert({ ...values, status: 'current' });
    const { data: saved, error: saveError } = await query.select(COLS).single();
    formBusy = false;
    formCancel.disabled = false;
    setBusy(formSave, null);
    if (saveError) {
      formError.textContent = 'Couldn’t save. Check your connection and try again.';
      return;
    }
    const isNew = !editing;
    if (isNew) list.push(saved); else Object.assign(editing, saved);
    list.sort((a, b) => a.name.localeCompare(b.name));
    formDialog.close();
    if (isNew && view !== 'current') { view = 'current'; tabSwitch.set('current'); history.replaceState(null, '', location.pathname); }
    renderAll();
    jumpTo(saved.id);
  });

  document.querySelector('[data-add-btn]').addEventListener('click', () => openForm(null));

  // ---------- Download as spreadsheet (the tab you're on) ----------
  document.querySelector('[data-download-btn]').addEventListener('click', () => {
    const rows = inView().map((t) => [
      t.name, t.nickname, t.phone, t.email, t.address, t.subjects, L.gradesText(t.grades),
      roomText(t), teaches(t).length,
      teaches(t).map((c) => c.name).join(', '), subsFor(t).map((c) => c.name).join(', '), t.notes,
    ]);
    downloadCsv(`Mindset2Learn ${view} tutors ${today()}.csv`,
      ['Name', 'Goes by', 'Phone', 'Email', 'Address', 'Subjects', 'Grades', 'New clients', 'Clients', 'Client names', 'Sub for', 'Notes'],
      rows);
  });

  // Scroll to a row and outline it for a moment (after adding or editing a tutor)
  function jumpTo(id) {
    const tr = rowsEl.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
    if (!tr) return;
    tr.scrollIntoView({ block: 'center', behavior: 'instant' });
    tr.classList.add('is-active');
    setTimeout(() => tr.classList.remove('is-active'), 2000);
  }

  searchEl.addEventListener('input', renderRows);
  renderAll();

  // ?edit=ID opens their Edit details form (&from=profile: back to the profile after)
  const params = new URLSearchParams(location.search);
  const linkId = params.get('edit');
  if (linkId) {
    history.replaceState(null, '', view === 'past' ? '?view=past' : location.pathname);
    const t = list.find((x) => x.id === linkId);
    if (t) {
      if (t.status !== view) { view = t.status; tabSwitch.set(view); history.replaceState(null, '', view === 'past' ? '?view=past' : location.pathname); }
      renderAll();
      jumpTo(t.id);
      openForm(t);
      // Came from their Tutor profile: back to it when the form closes (saved or not)
      if (params.get('from') === 'profile') formDialog.addEventListener('close', () => { location.href = `/leadership/tutor?id=${t.id}`; }, { once: true });
    }
  }

  // ---------- Live updates (no refreshing needed) ----------
  async function refresh() {
    const [fresh, freshClients] = await Promise.all([loadTutors(), loadClients()]);
    if (fresh.error) return; // try again next time
    if (!freshClients.error) clients.splice(0, clients.length, ...freshClients.data);
    const old = new Map(list.map((t) => [t.id, t]));
    list.splice(0, list.length, ...fresh.data.map((r) => (old.has(r.id) ? Object.assign(old.get(r.id), r) : r)));
    redraw();
  }
  let redrawLater = false;
  const userBusy = () => formDialog.open || ask.open;
  function redraw() {
    if (userBusy()) { redrawLater = true; return; }
    redrawLater = false;
    renderAll();
  }
  const catchUp = () => setTimeout(() => { if (redrawLater && !userBusy()) redraw(); }, 0);
  formDialog.addEventListener('close', catchUp);
  ask.addEventListener('close', catchUp);
  window.M2L_APP.onActivity(refresh);
})();
