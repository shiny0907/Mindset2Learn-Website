// Tutors (migration 026): one card per tutor, the website's copy of the
// sheet's "Tutor Contacts" tab (now the master copy). Each card shows, without
// opening anything: how many clients they have and who (grade, days & times),
// what they teach, whether they can take more clients, and how to reach them.
// Pencil (point at a card) = Edit details; the Edit button at the top shows
// Delete. Move to Past tutors asks first; past tutors leave the Tutor Map and
// the tutor picker on Clients. /leadership/tutors?open=ID jumps to one.
(async () => {
  'use strict';

  const { client } = await window.M2L_APP.start('tutors');
  const L = window.M2L_LISTS;
  const { el, downloadCsv, today, tabs, edited } = L;
  const { setBusy } = window.M2L;

  const cardsEl = document.querySelector('[data-cards]');
  const filterWrap = document.querySelector('[data-filter]');
  const filterBtn = document.querySelector('[data-filter-btn]');
  const filterMenu = document.querySelector('[data-filter-menu]');
  const filterOpts = document.querySelector('[data-filter-opts]');
  const filterBadge = document.querySelector('[data-filter-badge]');
  const searchEl = document.querySelector('[data-search]');
  const countEl = document.querySelector('[data-count]');
  const emptyEl = document.querySelector('[data-empty]');
  const sectionEl = document.querySelector('.lead-roster');

  window.M2L_APP.skeleton(cardsEl, { rows: 6, cls: 'lead-tutor' });

  // ---------- Load ----------
  const COLS = 'id, created_at, updated_at, updated_by, name, nickname, status, phone, email, address, lat, lng, subjects, grades, taking_clients, notes';
  const loadTutors = () => client.from('tutors').select(COLS).order('name');
  const loadClients = () => client.from('clients').select('id, name, grade, sessions, schedule_note, tutor_ids, sub_tutor_ids').eq('status', 'current').order('name');

  const [{ data, error }, { data: clientRows }, team] = await Promise.all([
    loadTutors(), loadClients(), window.M2L_APP.team().catch(() => null),
  ]);
  if (error) {
    document.querySelectorAll('[data-stat]').forEach((n) => { n.textContent = '–'; });
    cardsEl.replaceChildren();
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
  const short = (t) => t.nickname || t.name.split(' ')[0];
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const teaches = (t) => clients.filter((c) => c.tutor_ids.includes(t.id));
  const subsFor = (t) => clients.filter((c) => c.sub_tutor_ids.includes(t.id) && !c.tutor_ids.includes(t.id));
  const subjectsOf = (t) => String(t.subjects || '').split(',').map((s) => s.trim()).filter(Boolean);
  const inView = () => list.filter((t) => t.status === view);

  // ---------- Totals and the tab counts ----------
  function renderStats() {
    const current = list.filter((t) => t.status === 'current');
    const { countUp } = window.M2L_APP;
    const set = (key, n) => countUp(document.querySelector(`[data-stat="${key}"]`), n);
    set('current', current.length);
    set('teaching', current.filter((t) => teaches(t).length).length);
    set('open', current.filter((t) => t.taking_clients).length);
    set('past', list.length - current.length);
    tabSwitch.count('current', current.length);
    tabSwitch.count('past', list.length - current.length);
  }

  // ---------- Current / Past ----------
  const tabSwitch = tabs(document.querySelector('[data-tabs]'), (next) => {
    view = next;
    picked.clear();
    history.replaceState(null, '', next === 'past' ? '?view=past' : location.pathname);
    renderFilters();
    renderCards();
  });
  tabSwitch.set(view);

  // ---------- Filter: can take more / full / no clients, then by subject ----------
  const FILTERS = [
    ['open', 'Can take more clients', (t) => t.taking_clients],
    ['full', 'Full right now', (t) => !t.taking_clients],
    ['none', 'No clients right now', (t) => !teaches(t).length],
  ];
  function matches(t) {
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
        renderCards();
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
    filterBadge.textContent = String(picked.size);
    filterBadge.hidden = picked.size === 0;
    filterBtn.classList.toggle('is-on', picked.size > 0);
    filterBtn.setAttribute('aria-label', picked.size ? `Filter: ${picked.size} picked` : 'Filter tutors');
  }
  const setMenu = (open) => {
    filterMenu.hidden = !open;
    filterBtn.setAttribute('aria-expanded', String(open));
  };
  filterBtn.addEventListener('click', () => setMenu(filterMenu.hidden));
  document.querySelector('[data-filter-clear]').addEventListener('click', () => {
    picked.clear();
    renderFilters();
    renderCards();
  });
  document.addEventListener('click', (e) => { if (!filterWrap.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !filterMenu.hidden) { setMenu(false); filterBtn.focus(); }
  });

  // ---------- Cards ----------
  const ICON = {
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    del: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    move: '<path d="M4 7h16v13H4z"/><path d="M9 3h6v4M9 13h6"/>',
    back: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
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
  const pill = (text, icon, onClick) => {
    const b = el('button', 'lead-resume');
    b.type = 'button';
    b.innerHTML = svg(icon);
    b.append(text);
    b.addEventListener('click', onClick);
    return b;
  };
  const contact = (icon, text, href, external) => {
    const a = el('a', 'lead-tutor-link');
    a.href = href;
    if (external) { a.target = '_blank'; a.rel = 'noopener'; }
    a.innerHTML = svg(icon);
    a.append(el('span', null, text));
    return a;
  };

  // Which tab each card shows (Clients or Subs), kept when the page redraws
  const subTab = new Map();
  const openLists = new Set(); // tutors whose client list is open

  // One client under the tutor's name: Arya · 4th · Wed 5–6 PM
  function clientLine(c) {
    const li = el('li', 'lead-roster-client');
    const a = el('a', 'lead-list-link', c.name);
    a.href = `/leadership/clients?open=${c.id}`;
    li.append(a);
    const facts = [c.grade, L.scheduleText(c.sessions, c.schedule_note)].filter(Boolean).join(' · ');
    if (facts) li.append(el('span', 'lead-roster-facts', facts));
    return li;
  }

  function card(t) {
    const li = el('li', 'lead-tutor lead-roster-card');
    li.dataset.id = t.id;
    const mine = teaches(t);
    const subs = subsFor(t);

    // Name, short name, how many clients, and the buttons
    const head = el('div', 'lead-roster-head');
    const who = el('div', 'lead-roster-who');
    who.append(el('span', 'lead-tutor-name', t.name));
    if (t.nickname && t.nickname !== t.name.split(' ')[0]) who.append(el('span', 'lead-app-muted', `Goes by ${t.nickname}`));
    const count = el('span', 'lead-tutor-zone lead-roster-count', plural(mine.length, 'client'));
    const actions = el('div', 'lead-row-actions');
    actions.append(
      iconBtn('lead-row-edit', `Edit ${t.name}’s details`, 'Edit details', 'edit', () => openForm(t)),
      iconBtn('lead-row-delete', `Delete ${t.name}`, 'Delete', 'del', () => askDelete(t)),
    );
    head.append(who, count, actions);
    li.append(head);

    // Can take more clients / Full; what they teach
    if (t.status === 'current') {
      const taking = el('p', 'lead-roster-taking', t.taking_clients ? 'Can take more clients' : 'Full right now');
      taking.dataset.taking = t.taking_clients ? 'yes' : 'no';
      li.append(taking);
    }
    const teach = [t.subjects, L.gradesText(t.grades)].filter(Boolean).join(' · ');
    li.append(el('p', 'lead-roster-teach', teach || 'Subjects and grades not added yet'));
    if (!teach) li.lastChild.classList.add('is-empty');

    // Their clients, folded away so 30 cards stay short: one "Show clients"
    // row opens the list in place (it stays open across redraws, and a search
    // for a client's name opens it). Clients they sub for are on a second
    // tab, "Subs", so the two never mix.
    const box = el('div', 'lead-roster-clients');
    const inner = el('div', 'lead-roster-client-box');
    const listOf = (items, empty) => {
      if (!items.length) return el('p', 'lead-app-muted', empty);
      const ul = el('ul', 'lead-roster-client-list');
      items.forEach((c) => ul.append(clientLine(c)));
      return ul;
    };
    const mineList = listOf(mine, 'No clients right now.');
    if (subs.length) {
      const subList = listOf(subs, '');
      const switcher = el('div', 'lead-range lead-roster-tabs');
      switcher.setAttribute('role', 'group');
      switcher.setAttribute('aria-label', `${short(t)}’s clients`);
      const tab = (key, text, n) => {
        const b = el('button', null, text);
        b.type = 'button';
        b.append(el('span', 'lead-tab-n', String(n)));
        b.addEventListener('click', () => { subTab.set(t.id, key); show(); });
        b.dataset.key = key;
        return b;
      };
      switcher.append(tab('mine', 'Clients', mine.length), tab('subs', 'Subs', subs.length));
      const show = () => {
        const key = subTab.get(t.id) || 'mine';
        switcher.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.key === key)));
        mineList.hidden = key !== 'mine';
        subList.hidden = key !== 'subs';
      };
      inner.append(switcher, mineList, subList);
      show();
    } else inner.append(mineList);
    if (mine.length || subs.length) {
      const fold = el('button', 'lead-roster-fold');
      fold.type = 'button';
      const label = el('span');
      fold.append(label);
      fold.insertAdjacentHTML('beforeend', '<svg class="icon lead-app-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
      const what = [mine.length && plural(mine.length, 'client'), subs.length && `${subs.length} ${subs.length === 1 ? 'sub' : 'subs'}`].filter(Boolean).join(' · ');
      const set = (open) => {
        inner.hidden = !open;
        box.classList.toggle('is-open', open);
        fold.setAttribute('aria-expanded', String(open));
        label.textContent = open ? 'Hide clients' : `Show ${what}`;
      };
      fold.addEventListener('click', () => {
        const open = inner.hidden;
        if (open) openLists.add(t.id); else openLists.delete(t.id);
        set(open);
      });
      const text = searchEl.value.trim().toLowerCase();
      const found = text && [...mine, ...subs].some((c) => (c.name || '').toLowerCase().includes(text));
      set(openLists.has(t.id) || Boolean(found));
      box.append(fold, inner);
    } else box.append(inner);
    li.append(box);

    // How to reach them
    const reach = el('div', 'lead-tutor-contact');
    if (t.phone) reach.append(contact('phone', t.phone, `tel:${t.phone.replace(/\D/g, '')}`));
    if (t.email) reach.append(contact('mail', t.email, `mailto:${t.email}`));
    if (t.address) reach.append(contact('pin', t.address, `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(t.address)}`, true));
    if (!reach.children.length) reach.append(el('p', 'lead-app-muted', 'No phone, email or address yet.'));
    li.append(reach);

    if (t.notes) {
      const notes = el('p', 'lead-roster-notes lead-list-clamp', t.notes);
      notes.title = t.notes;
      li.append(notes);
    }

    // Who changed it last, and Move to Past / back
    const foot = el('div', 'lead-roster-foot');
    foot.append(el('span', 'lead-app-muted', edited(t, team)));
    foot.append(t.status === 'current'
      ? pill('Move to Past tutors', 'move', () => askMove(t))
      : pill('Move back to Current', 'back', () => moveBack(t)));
    li.append(foot);

    li.dataset.search = [t.name, t.nickname, t.phone, (t.phone || '').replace(/\D/g, ''), t.email, t.address,
      t.subjects, t.grades, L.gradesText(t.grades), t.notes, ...mine.map((c) => c.name), ...subs.map((c) => c.name)]
      .filter(Boolean).join(' ').toLowerCase();
    return li;
  }

  // Pinterest-style: each card spans as many 1px grid rows as it is tall, so
  // short cards don't leave gaps under them. Order still runs left to right.
  // (Refit whenever a card's height changes: Clients/Subs tab, window width.)
  const fit = new ResizeObserver((entries) => {
    entries.forEach(({ target }) => {
      if (!target.isConnected) { fit.unobserve(target); return; }
      const gap = parseFloat(getComputedStyle(cardsEl).getPropertyValue('--roster-gap')) || 12;
      target.style.gridRowEnd = `span ${Math.ceil(target.getBoundingClientRect().height + gap)}`;
    });
  });

  function renderCards() {
    const text = searchEl.value.trim().toLowerCase();
    const here = inView();
    const shown = here.filter(matches).map(card).filter((li) => !text || li.dataset.search.includes(text));
    cardsEl.replaceChildren(...shown);
    shown.forEach((li) => fit.observe(li));
    cardsEl.hidden = !shown.length;
    emptyEl.hidden = shown.length > 0;
    emptyEl.textContent = here.length === 0
      ? (view === 'past' ? 'No past tutors. Moving a tutor to Past tutors puts them here.' : 'No tutors yet. Add one with Add tutor.')
      : 'No tutors match.';
    countEl.textContent = shown.length === here.length ? `${here.length} total` : `${shown.length} of ${here.length}`;
  }
  function renderAll() {
    renderStats();
    renderFilters();
    renderCards();
  }

  // ---------- Edit mode: a delete button on each card ----------
  const editBtn = document.querySelector('[data-edit-btn]');
  editBtn.addEventListener('click', () => {
    const on = !sectionEl.classList.contains('is-editing');
    sectionEl.classList.toggle('is-editing', on);
    editBtn.setAttribute('aria-pressed', String(on));
    document.querySelector('[data-edit-label]').textContent = on ? 'Done' : 'Edit';
  });

  // ---------- Asks first: Move to Past tutors, Delete ----------
  const ask = document.querySelector('[data-ask-dialog]');
  const confirmFirst = L.asker(ask);

  function askMove(t) {
    const n = teaches(t).length;
    confirmFirst({
      title: `Move ${t.name} to Past tutors?`,
      text: n
        ? `${short(t)} still has ${plural(n, 'current client')}. They stay ${short(t)}’s until you pick a new tutor on the Clients page. ${short(t)} comes off the Tutor Map and the tutor picker.`
        : `${short(t)} comes off the Tutor Map and the tutor picker. Their details stay, and you can move them back anytime.`,
      yes: 'Move to Past tutors',
      busyText: 'Moving…',
      run: () => setStatus(t, 'past'),
    });
  }
  async function moveBack(t) {
    const problem = await setStatus(t, 'current');
    if (problem) window.alert(problem);
  }
  async function setStatus(t, status) {
    const { data: saved, error: saveError } = await client.from('tutors').update({ status }).eq('id', t.id).select(COLS).single();
    if (saveError) return 'Couldn’t move them. Please try again.';
    Object.assign(t, saved);
    renderAll();
    return null;
  }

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
    v.taking_clients = form.elements.taking.value !== 'no';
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
    form.elements.taking.value = !t || t.taking_clients ? 'yes' : 'no';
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
      t.taking_clients ? 'Can take more' : 'Full', teaches(t).length,
      teaches(t).map((c) => c.name).join(', '), subsFor(t).map((c) => c.name).join(', '), t.notes,
    ]);
    downloadCsv(`Mindset2Learn ${view} tutors ${today()}.csv`,
      ['Name', 'Goes by', 'Phone', 'Email', 'Address', 'Subjects', 'Grades', 'New clients', 'Clients', 'Client names', 'Sub for', 'Notes'],
      rows);
  });

  // Scroll to a card and outline it for a moment
  function jumpTo(id) {
    const li = cardsEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!li) return;
    li.scrollIntoView({ block: 'center', behavior: 'instant' });
    li.classList.add('is-active');
    setTimeout(() => li.classList.remove('is-active'), 2000);
  }

  searchEl.addEventListener('input', renderCards);
  renderAll();

  // ?open=ID: jump to that tutor
  const openId = new URLSearchParams(location.search).get('open');
  if (openId) {
    history.replaceState(null, '', location.pathname);
    const t = list.find((x) => x.id === openId);
    if (t) {
      openLists.add(t.id);
      if (t.status !== view) { view = t.status; tabSwitch.set(view); }
      renderAll();
      jumpTo(t.id);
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
