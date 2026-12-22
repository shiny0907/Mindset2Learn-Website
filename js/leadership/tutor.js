// Tutor profile: everything about one tutor on one page.
// /leadership/tutor?id=ID shows: their numbers (clients, subs, sessions and
// hours a week), their week (Sunday to Saturday, every session with their
// clients), their clients and the ones they sub for, how to reach them, and
// what they teach, and their "Meet your tutor" sheet (a PDF: View, Download,
// Replace, Remove; private bucket "tutor-sheets", migration 029).
// Opened by clicking a tutor on the Tutors page (no ?id= goes back there).
// Edit details opens the form on the Tutors page and comes back here; Move to
// Past tutors asks first. Availability (032): their hours a week and the
// hours they're free, with their sessions dark; Edit changes them.
// Redraws on its own (onActivity).
(async () => {
  'use strict';

  const id = new URLSearchParams(location.search).get('id');
  if (!id) { location.replace('/leadership/tutors'); return; }

  const { client } = await window.M2L_APP.start('tutors'); // Tutors stays lit in the sidebar
  const L = window.M2L_LISTS;
  const { el, edited } = L;

  const $ = (sel) => document.querySelector(sel);
  const nameEl = $('[data-name]');
  const subEl = $('[data-sub]');
  const pickWrap = $('[data-pick-wrap]');
  const pickEl = $('[data-pick]');
  const profileEl = $('[data-profile]');
  const errorEl = $('[data-error]');

  const PLACES = { virtual: 'Virtual', home: 'Student’s home', library: 'Library', office: 'Our office', other: 'Somewhere else' };

  // ---------- Load ----------
  const TUTOR_COLS = 'id, created_at, updated_at, updated_by, updated_by_tutor, name, nickname, status, phone, email, address, subjects, grades, taking_clients, notes, sheet_path, free_hours, max_hours, availability_updated_at';
  const loadTutors = () => client.from('tutors').select(TUTOR_COLS).order('name');
  const loadClients = () => client.from('clients')
    .select('id, name, grade, subjects, sessions, schedule_note, place, location, tutor_ids, sub_tutor_ids')
    .eq('status', 'current').order('name');

  profileEl.hidden = false;
  window.M2L_APP.skeleton($('[data-week]'), { rows: 7, lines: 2 });
  window.M2L_APP.skeleton($('[data-clients]'), { rows: 3 });

  let tutors = [];
  let clients = [];
  let team = null;
  // Your own profile, if you're a tutor too: "My tutor page" instead of "Tutor view"
  const { data: myTutorId } = await client.rpc('my_tutor_id');

  async function load() {
    const [t, c, tm] = await Promise.all([loadTutors(), loadClients(), team ? team : window.M2L_APP.team().catch(() => null)]);
    if (t.error) return false;
    tutors = t.data;
    if (!c.error) clients = c.data;
    team = tm;
    return true;
  }

  if (!(await load())) {
    profileEl.hidden = true;
    errorEl.textContent = 'Couldn’t load tutors. Refresh the page to try again.';
    errorEl.hidden = false;
    return;
  }

  // ---------- Little bits of text ----------
  const short = (t) => t.nickname || t.name.split(' ')[0];
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const mineOf = (t) => clients.filter((c) => c.tutor_ids.includes(t.id));
  const subsOf = (t) => clients.filter((c) => c.sub_tutor_ids.includes(t.id) && !c.tutor_ids.includes(t.id));
  const link = (text, href, external) => {
    const a = el('a', 'lead-list-link', text);
    a.href = href;
    if (external) { a.target = '_blank'; a.rel = 'noopener'; }
    return a;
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
  const ICON = {
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    move: '<path d="M4 7h16v13H4z"/><path d="M9 3h6v4M9 13h6"/>',
    back: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
    upload: '<path d="M12 15V4"/><path d="m7 9 5-5 5 5"/><path d="M5 20h14"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
  };
  // An outlined pill: a link (href) or a button (a function)
  const pill = (text, icon, go) => {
    const a = el(typeof go === 'function' ? 'button' : 'a', 'lead-resume');
    if (typeof go === 'function') { a.type = 'button'; a.addEventListener('click', go); } else a.href = go;
    a.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON[icon]}</svg>`;
    a.append(text);
    return a;
  };

  // ---------- Move to Past tutors (asks first) / back to Current ----------
  const confirmFirst = L.asker($('[data-ask-dialog]'));
  async function setStatus(t, status) {
    const { data: saved, error } = await client.from('tutors').update({ status }).eq('id', t.id).select(TUTOR_COLS).single();
    if (error) return 'Couldn’t move them. Please try again.';
    Object.assign(t, saved);
    render();
    return null;
  }
  function askMove(t) {
    const n = mineOf(t).length;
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
  async function moveBack(t, button) {
    window.M2L.setBusy(button, 'Moving…');
    const problem = await setStatus(t, 'current');
    if (problem) { window.M2L.setBusy(button, null); window.alert(problem); }
  }

  // ---------- Switch tutor (top right) ----------
  function renderPicker(t) {
    const options = [...tutors]
      .sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'current' ? -1 : 1))
      .map((x) => {
        const o = el('option', null, x.status === 'past' ? `${x.name} (past)` : x.name);
        o.value = x.id;
        return o;
      });
    pickEl.replaceChildren(...options);
    pickEl.value = t.id;
    if (!pickEl.dataset.ready) {
      pickEl.dataset.ready = '1';
      pickEl.addEventListener('change', () => { if (pickEl.value && pickEl.value !== id) location.href = `/leadership/tutor?id=${pickEl.value}`; });
    }
    const dd = window.M2L_DROPDOWN && window.M2L_DROPDOWN.enhance(pickEl);
    if (dd) dd.refresh();
    pickWrap.hidden = false;
  }

  // ---------- Their week: one column per day, sessions in time order ----------
  function renderWeek(t) {
    const weekEl = $('[data-week]');
    const own = mineOf(t);
    const subs = subsOf(t);
    const days = L.DAYS.map(() => []);
    const loose = []; // clients with no set day
    [[own, false], [subs, true]].forEach(([group, isSub]) => group.forEach((c) => {
      const sessions = c.sessions || [];
      if (!sessions.length) loose.push([c, isSub]);
      sessions.forEach((s) => {
        const at = L.dayIndex(s.day);
        if (at !== -1) days[at].push({ c, s, isSub });
      });
    }));
    const startOf = (x) => (x.s.start ? L.minutes(x.s.start) : 24 * 60);
    weekEl.replaceChildren(...L.DAYS.map(([shortDay, longDay], i) => {
      const li = el('li', 'lead-prof-day');
      if (!days[i].length) li.classList.add('is-empty');
      const head = el('span', 'lead-prof-day-name', shortDay);
      head.title = longDay;
      li.append(head);
      const items = days[i].sort((a, b) => startOf(a) - startOf(b) || a.c.name.localeCompare(b.c.name));
      if (!items.length) li.append(el('span', 'lead-prof-day-none', 'Free'));
      items.forEach(({ c, s, isSub }) => {
        const box = el('a', `lead-prof-session${isSub ? ' is-sub' : ''}`);
        box.href = `/leadership/clients?open=${c.id}`;
        box.append(el('span', 'lead-prof-session-time', L.rangeText(s.start, s.end) || 'Time not set'));
        box.append(el('span', 'lead-prof-session-who', c.name));
        if (isSub) box.append(el('span', 'lead-prof-session-tag', 'Sub'));
        li.append(box);
      });
      return li;
    }));
    const looseEl = $('[data-loose]');
    looseEl.hidden = !loose.length;
    looseEl.textContent = loose.length
      ? `No set day yet: ${loose.map(([c, isSub]) => `${c.name}${isSub ? ' (sub)' : ''}${c.schedule_note ? ` (${c.schedule_note})` : ''}`).join(', ')}.`
      : '';
  }

  // ---------- Their clients ----------
  function clientList(items, empty) {
    if (!items.length) return el('p', 'lead-app-muted', empty);
    const ul = el('ul', 'lead-prof-clients');
    items.forEach((c) => {
      const li = el('li', 'lead-prof-client');
      li.append(link(c.name, `/leadership/clients?open=${c.id}`));
      const line1 = [c.grade, c.subjects].filter(Boolean).join(' · ');
      const where = c.place === 'virtual' || c.place === 'office' ? PLACES[c.place] : (c.location || PLACES[c.place] || '');
      const line2 = [L.scheduleText(c.sessions, c.schedule_note), where].filter(Boolean).join(' · ');
      if (line1) li.append(el('span', 'lead-prof-client-facts', line1));
      if (line2) li.append(el('span', 'lead-prof-client-facts', line2));
      ul.append(li);
    });
    return ul;
  }
  function renderClients(t) {
    const host = $('[data-clients]');
    const own = mineOf(t);
    const subs = subsOf(t);
    const parts = [clientList(own, t.status === 'past' ? 'No current clients.' : 'No clients right now.')];
    if (subs.length) {
      parts.push(el('h3', 'lead-app-sec-title lead-prof-subs-title', `Sub for (${subs.length})`), clientList(subs, ''));
    }
    host.replaceChildren(...parts);
  }

  // ---------- Contact, what they teach ----------
  function renderSide(t) {
    $('[data-contact]').replaceChildren(facts([
      ['Phone', t.phone ? link(t.phone, `tel:${t.phone.replace(/\D/g, '')}`) : null],
      ['Email', t.email ? link(t.email, `mailto:${t.email}`) : null],
      ['Address', t.address ? link(t.address, `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(t.address)}`, true) : null],
    ]));
    $('[data-teach]').replaceChildren(facts([
      ['Subjects', t.subjects],
      ['Grades', L.gradesText(t.grades)],
      ['New clients', t.status === 'past' ? 'Past tutor' : t.taking_clients === true ? 'Can take more' : t.taking_clients === false ? 'Full right now' : 'Not set yet'],
    ]));
    $('[data-notes-panel]').hidden = !t.notes;
    $('[data-notes]').textContent = t.notes || '';
    $('[data-edited]').textContent = edited(t, team, tutors);
    document.querySelectorAll('[data-edit-link]').forEach((a) => { a.href = `/leadership/tutors?edit=${t.id}&from=profile`; });
  }

  // ---------- Meet your tutor sheet: one PDF per tutor ----------
  const SHEETS = client.storage.from('tutor-sheets');
  const sheetEl = $('[data-sheet]');
  const sheetSub = $('[data-sheet-sub]');
  const sheetFile = $('[data-sheet-file]');
  const sheetError = $('[data-sheet-error]');
  let sheetBusy = false; // no redraws while a file is uploading

  async function openSheet(t, download) {
    sheetError.textContent = '';
    // Open the tab right away (so it isn't blocked), then point it at the file
    const tab = download ? null : window.open('', '_blank');
    const { data: link, error } = await SHEETS.createSignedUrl(
      t.sheet_path, 60 * 5, download ? { download: `${t.name} - Meet your tutor.pdf` } : undefined,
    );
    if (error || !link) {
      if (tab) tab.close();
      sheetError.textContent = 'Couldn’t open the sheet. Please try again.';
      return;
    }
    if (tab) { tab.opener = null; tab.location = link.signedUrl; } else location.href = link.signedUrl;
  }

  function askRemoveSheet(t) {
    confirmFirst({
      title: `Remove ${short(t)}’s sheet?`,
      text: 'The PDF is deleted for good. You can add a new one anytime.',
      yes: 'Remove',
      busyText: 'Removing…',
      danger: true,
      run: async () => {
        const old = t.sheet_path;
        const { data: saved, error } = await client.from('tutors').update({ sheet_path: null }).eq('id', t.id).select(TUTOR_COLS).single();
        if (error) return 'Couldn’t remove it. Please try again.';
        SHEETS.remove([old]);
        Object.assign(t, saved);
        render();
        return null;
      },
    });
  }

  // Add PDF / Replace: pick a file, upload it, then point the tutor at it
  sheetFile.addEventListener('change', async () => {
    const file = sheetFile.files[0];
    sheetFile.value = '';
    const t = tutors.find((x) => x.id === id);
    if (!file || !t) return;
    sheetError.textContent = '';
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) { sheetError.textContent = 'Please pick a PDF file.'; return; }
    if (file.size > 10 * 1024 * 1024) { sheetError.textContent = 'That file is over 10 MB. Please pick a smaller PDF.'; return; }
    const button = sheetEl.querySelector('[data-sheet-pick]');
    sheetBusy = true;
    window.M2L.setBusy(button, 'Uploading…');
    const safe = file.name.replace(/\.pdf$/i, '').replace(/[^\w-]+/g, '_').slice(0, 60) || 'sheet';
    const path = `${t.id}/${Date.now()}-${safe}.pdf`;
    const old = t.sheet_path;
    let problem = null;
    const { error: upError } = await SHEETS.upload(path, file, { contentType: 'application/pdf' });
    if (upError) problem = 'Couldn’t upload it. Check your connection and try again.';
    else {
      const { data: saved, error } = await client.from('tutors').update({ sheet_path: path }).eq('id', t.id).select(TUTOR_COLS).single();
      if (error) { problem = 'Couldn’t save it. Please try again.'; SHEETS.remove([path]); }
      else { Object.assign(t, saved); if (old) SHEETS.remove([old]); }
    }
    sheetBusy = false;
    window.M2L.setBusy(button, null);
    render();
    sheetError.textContent = problem || '';
  });

  function renderSheet(t) {
    if (sheetBusy) return;
    const pickPill = (label) => {
      const b = pill(label, 'upload', () => sheetFile.click());
      b.dataset.sheetPick = '';
      return b;
    };
    if (t.sheet_path) {
      sheetSub.textContent = 'The one-page PDF about them for families.';
      sheetEl.replaceChildren(
        pill('View', 'file', () => openSheet(t, false)),
        pill('Download', 'download', () => openSheet(t, true)),
        pickPill('Replace'),
        pill('Remove', 'trash', () => askRemoveSheet(t)),
      );
    } else {
      sheetSub.textContent = 'None yet. Add the one-page PDF about them for families.';
      sheetEl.replaceChildren(pickPill('Add PDF'));
    }
  }

  // ---------- Availability (032): hours a week, can take more, free hours ----------
  const avail = window.M2L_AVAIL.setup({
    root: $('[data-avail]'),
    ask: confirmFirst,
    you: false,
    canEdit: true,
    save: async (v) => {
      const t = tutors.find((x) => x.id === id);
      const { data: saved, error } = await client.from('tutors')
        .update({ free_hours: v.free_hours, max_hours: v.max_hours, taking_clients: v.taking === 'yes' ? true : v.taking === 'no' ? false : null })
        .eq('id', id).select(TUTOR_COLS).single();
      if (error) return 'Couldn’t save. Check your connection and try again.';
      Object.assign(t, saved);
      render();
      return null;
    },
  });

  // ---------- The whole profile ----------
  function render() {
    const t = tutors.find((x) => x.id === id);
    if (!t) {
      profileEl.hidden = true;
      nameEl.textContent = 'Tutor not found';
      subEl.textContent = 'They may have been deleted. Go back to All tutors to pick someone else.';
      return;
    }
    document.title = `${t.name} | Tutor profile | Mindset2Learn Leadership`;
    nameEl.textContent = t.name;
    subEl.textContent = t.status === 'past' ? 'Past tutor' : 'Current tutor';
    renderPicker(t);

    const actions = $('[data-actions]');
    const buttons = [pill('Edit details', 'edit', `/leadership/tutors?edit=${t.id}&from=profile`)];
    // What this tutor sees when they sign in (/tutor/, migration 030); your own
    // profile opens your own tutor page instead, where you can change things
    if (t.id === myTutorId) buttons.push(pill('My tutor page', 'eye', '/tutor/'));
    else buttons.push(pill('Tutor view', 'eye', `/tutor/?as=${t.id}`));
    if (t.phone) buttons.push(pill('Call', 'phone', `tel:${t.phone.replace(/\D/g, '')}`));
    if (t.email) buttons.push(pill('Email', 'mail', `mailto:${t.email}`));
    if (t.status === 'current') buttons.push(pill('Move to Past tutors', 'move', () => askMove(t)));
    else {
      const backBtn = pill('Move back to Current', 'back', () => moveBack(t, backBtn));
      buttons.push(backBtn);
    }
    // Back link: to the tab they're on
    $('[data-back]').href = t.status === 'past' ? '/leadership/tutors?view=past' : '/leadership/tutors';
    actions.replaceChildren(...buttons);

    // Numbers
    const own = mineOf(t);
    const sessions = own.flatMap((c) => c.sessions || []);
    const timed = sessions.filter((s) => s.start && s.end);
    const hours = timed.reduce((sum, s) => sum + (L.minutes(s.end) - L.minutes(s.start)) / 60, 0);
    const { countUp } = window.M2L_APP;
    countUp($('[data-stat="clients"]'), own.length);
    countUp($('[data-stat="subs"]'), subsOf(t).length);
    countUp($('[data-stat="sessions"]'), sessions.length);
    const hoursEl = $('[data-stat="hours"]');
    // Not counted up: countUp works in whole numbers, and this can be 7.5
    const h = Math.round(hours * 4) / 4;
    hoursEl.textContent = timed.length ? (Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0$/, '')) : '—';
    $('[data-hours-sub]').textContent = timed.length < sessions.length
      ? `${sessions.length - timed.length} without set times`
      : 'Sessions with set times';

    renderWeek(t);
    renderClients(t);
    renderSide(t);
    renderSheet(t);
    avail.render(t, mineOf(t));
    profileEl.hidden = false;
  }

  render();

  // ---------- Live updates (no refreshing needed) ----------
  const ask = $('[data-ask-dialog]');
  let later = false;
  window.M2L_APP.onActivity(async () => {
    if (!(await load())) return;
    if (ask.open) { later = true; return; } // redraw once the question closes
    render();
  });
  ask.addEventListener('close', () => { if (later) { later = false; render(); } });
})();
