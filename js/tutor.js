// The tutor area (/tutor/, migrations 030 and 031): a tutor's own page. Their
// numbers, their week (Sunday to Saturday), their students with the parents'
// names and phones and where they meet, their own details and "Meet your
// tutor" sheet, and Change your password.
// Tutors change things here too (031): Edit on Your details (phone, address,
// subjects, grades, can take more), Edit on each of their own students (grade,
// subjects, days and times, where; not the ones they sub for), and Request a
// change on their sheet. Each one makes a notification for the leaders.
// Everything comes from tutor_page() in the database, which only ever returns
// the signed-in tutor's own students. Leaders open any tutor's page from the
// profile ("Tutor view", ?as=ID): exactly what that tutor sees, with the
// buttons that change things turned off and no password box.
// Redraws on its own every 20 seconds and when you come back.
(async () => {
  'use strict';

  const { client, configured, PATHS, MIN_PASSWORD, explain, getSession, getLeader, setStatus, setBusy, signOut } = window.M2L;
  const L = window.M2L_LISTS;
  const { el } = L;
  const $ = (sel) => document.querySelector(sel);

  const loading = $('[data-loading]');
  const fail = (text) => { loading.textContent = text; };
  if (!configured) { fail('The tutor area isn’t connected yet.'); return; }

  const session = await getSession();
  if (!session) { location.replace(`${PATHS.login}?to=tutor`); return; }

  // Tutor view: a leader seeing one tutor's page
  const asId = new URLSearchParams(location.search).get('as');
  let leader = null;
  try { leader = await getLeader(session); } catch { /* not a leader */ }
  if (asId && !leader) { location.replace(PATHS.tutor); return; }
  // A leader with no tutor picked goes to the Tutors list to pick one
  if (!asId && leader) {
    const { data: mine } = await client.rpc('my_tutor_id');
    if (!mine) { location.replace('/leadership/tutors'); return; }
  }

  async function load() {
    const { data, error } = await client.rpc('tutor_page', asId ? { p_tutor: asId } : {});
    if (error) return { error };
    return { data };
  }

  let page = await load();
  if (page.error) { fail('Couldn’t load your page. Refresh to try again.'); return; }
  if (!page.data) {
    // Signed in, but not a current tutor (or the tutor was deleted)
    if (asId) { fail('That tutor isn’t on the list anymore.'); return; }
    fail('This account isn’t set up as a tutor yet. Please contact Mindset2Learn.');
    const out = $('[data-signout]');
    out.hidden = false;
    out.addEventListener('click', () => signOut());
    return;
  }

  client.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') location.replace(`${PATHS.login}?to=tutor`); });

  // ---------- Top of the page ----------
  const signOutBtn = $('[data-signout]');
  if (asId) {
    $('[data-as-banner]').hidden = false;
    $('[data-as-back]').href = `/leadership/tutor?id=${encodeURIComponent(asId)}`;
  } else {
    signOutBtn.hidden = false;
    signOutBtn.addEventListener('click', () => { setBusy(signOutBtn, 'Signing out…'); signOut(); });
    $('[data-password-panel]').hidden = false;
    if (leader) $('[data-to-leadership]').hidden = false; // a leader who tutors too
  }
  loading.hidden = true;
  $('[data-app]').hidden = false;

  // ---------- Little bits of text ----------
  const OFFICE = '9701 Main Street, Office 17, Fairfax, VA 22031';
  const PLACES = { virtual: 'Virtual', home: 'Student’s home', library: 'Library', office: 'Our office', other: 'Somewhere else' };
  const needsWhere = (place) => place === 'home' || place === 'library' || place === 'other';
  const canEdit = !asId; // Tutor view: buttons that change things are off
  const short = (t) => t.nickname || t.name.split(' ')[0];
  const telHref = (p) => `tel:${String(p).replace(/\D/g, '')}`;
  const mapHref = (a) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`;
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
  // Where they meet: the place, with the address as a map link
  function where(c) {
    if (c.place === 'office') return link(`Our office, ${OFFICE}`, mapHref(OFFICE), true);
    if (c.place === 'virtual') return 'Virtual';
    if (c.location) return /\d/.test(c.location) ? link(c.location, mapHref(c.location), true) : c.location;
    return PLACES[c.place] || null;
  }
  const ICON = {
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
  };
  const pill = (text, icon, go) => {
    const b = el('button', 'lead-resume');
    b.type = 'button';
    b.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON[icon]}</svg>`;
    b.append(text);
    b.addEventListener('click', go);
    return b;
  };
  // A button that changes something: off in Tutor view
  const changer = (b) => {
    if (!canEdit) { b.disabled = true; b.title = 'Only the tutor can use this'; }
    return b;
  };

  // ---------- Your week ----------
  function renderWeek(clients) {
    const days = L.DAYS.map(() => []);
    const loose = [];
    clients.forEach((c) => {
      if (!c.sessions.length) loose.push(c);
      c.sessions.forEach((s) => {
        const at = L.dayIndex(s.day);
        if (at !== -1) days[at].push({ c, s });
      });
    });
    const startOf = (x) => (x.s.start ? L.minutes(x.s.start) : 24 * 60);
    $('[data-week]').replaceChildren(...L.DAYS.map(([shortDay, longDay], i) => {
      const li = el('li', 'lead-prof-day');
      if (!days[i].length) li.classList.add('is-empty');
      const head = el('span', 'lead-prof-day-name', shortDay);
      head.title = longDay;
      li.append(head);
      const items = days[i].sort((a, b) => startOf(a) - startOf(b) || a.c.name.localeCompare(b.c.name));
      if (!items.length) li.append(el('span', 'lead-prof-day-none', 'Free'));
      items.forEach(({ c, s }) => {
        const box = el('a', `lead-prof-session${c.is_sub ? ' is-sub' : ''}`);
        box.href = `#student-${c.id}`;
        box.append(el('span', 'lead-prof-session-time', L.rangeText(s.start, s.end) || 'Time not set'));
        box.append(el('span', 'lead-prof-session-who', c.name));
        if (c.is_sub) box.append(el('span', 'lead-prof-session-tag', 'Sub'));
        li.append(box);
      });
      return li;
    }));
    const looseEl = $('[data-loose]');
    looseEl.hidden = !loose.length;
    looseEl.textContent = loose.length
      ? `No set day yet: ${loose.map((c) => `${c.name}${c.is_sub ? ' (sub)' : ''}${c.schedule_note ? ` (${c.schedule_note})` : ''}`).join(', ')}.`
      : '';
  }

  // ---------- Your students ----------
  const people = (list) => list.map((p) => {
    const span = el('span', null, short(p));
    if (p.phone) span.append(' ', link(p.phone, telHref(p.phone)));
    return span;
  });
  const joined = (nodes) => {
    const frag = document.createDocumentFragment();
    nodes.forEach((n, i) => { if (i) frag.append(', '); frag.append(n); });
    return frag;
  };
  function studentCard(c) {
    const li = el('li', 'lead-tutor-student');
    li.id = `student-${c.id}`;
    const head = el('div', 'lead-tutor-student-head');
    head.append(el('h3', 'lead-tutor-student-name', c.name));
    if (c.is_sub) head.append(el('span', 'lead-tutor-tag', 'You’re the sub'));
    // Their own students only (the main tutor keeps the days and times right)
    else {
      const edit = changer(pill('Edit', 'edit', () => openStudent(c.id)));
      edit.classList.add('lead-tutor-student-edit');
      edit.setAttribute('aria-label', `Edit ${c.name}’s details`);
      head.append(edit);
    }
    li.append(head);
    const pairs = [
      ['Grade', c.grade],
      ['Subjects', c.subjects],
      ['When', L.scheduleText(c.sessions, c.schedule_note)],
      ['Where', where(c)],
    ];
    (c.parents.length ? c.parents : [{}]).forEach((p, i) => {
      const box = el('span', 'lead-tutor-parent');
      if (p.name) box.append(el('span', null, p.role ? `${p.name} (${p.role})` : p.name));
      if (p.phone) box.append(link(p.phone, telHref(p.phone)));
      if (p.email) box.append(link(p.email, `mailto:${p.email}`));
      pairs.push([i === 0 ? (c.parents.length > 1 ? 'Parents' : 'Parent') : '', box.childNodes.length ? box : null]);
    });
    if (c.is_sub && c.tutors.length) pairs.push(['Their tutor', joined(people(c.tutors))]);
    if (c.subs.length) pairs.push([c.is_sub ? 'Other subs' : 'Sub', joined(people(c.subs))]);
    li.append(facts(pairs));
    return li;
  }
  function renderClients(clients) {
    const host = $('[data-clients]');
    if (!clients.length) {
      host.replaceChildren(el('p', 'lead-app-muted lead-tutor-none', 'No students right now. The office will let you know when you have one.'));
      return;
    }
    const own = clients.filter((c) => !c.is_sub);
    const subs = clients.filter((c) => c.is_sub);
    const parts = [];
    if (own.length) { const ul = el('ul', 'lead-tutor-students'); own.forEach((c) => ul.append(studentCard(c))); parts.push(ul); }
    if (subs.length) {
      parts.push(el('h3', 'lead-app-sec-title lead-prof-subs-title', `You sub for (${subs.length})`));
      const ul = el('ul', 'lead-tutor-students');
      subs.forEach((c) => ul.append(studentCard(c)));
      parts.push(ul);
    }
    host.replaceChildren(...parts);
  }

  // ---------- Your details, your sheet ----------
  const sheetError = $('[data-sheet-error]');
  async function openSheet(t, download) {
    sheetError.textContent = '';
    const tab = download ? null : window.open('', '_blank');
    const { data: link2, error } = await client.storage.from('tutor-sheets').createSignedUrl(
      t.sheet_path, 60 * 5, download ? { download: `${t.name} - Meet your tutor.pdf` } : undefined,
    );
    if (error || !link2) {
      if (tab) tab.close();
      sheetError.textContent = 'Couldn’t open it. Please try again.';
      return;
    }
    if (tab) { tab.opener = null; tab.location = link2.signedUrl; } else location.href = link2.signedUrl;
  }
  function renderSide(t) {
    $('[data-details]').replaceChildren(facts([
      ['Phone', t.phone ? link(t.phone, telHref(t.phone)) : null],
      ['Email', t.email],
      ['Address', t.address],
      ['Subjects', t.subjects],
      ['Grades', L.gradesText(t.grades)],
    ]));
    $('[data-sheet-sub]').textContent = t.sheet_path
      ? 'The one-page PDF families get about you.'
      : 'You don’t have one yet. It’s the one-page PDF families get about you.';
    $('[data-sheet]').replaceChildren(...(t.sheet_path ? [
      pill('View', 'file', () => openSheet(t, false)),
      pill('Download', 'download', () => openSheet(t, true)),
    ] : []), changer(pill(t.sheet_path ? 'Request a change' : 'Ask for one', 'message', openRequest)));
  }

  // ---------- Changing things (031): your details, a student, the sheet ----------
  const confirmFirst = L.asker($('[data-ask-dialog]'));
  const clearError = (node) => node.closest('.field')?.classList.remove('has-error');
  const showProblem = (form, box, message) => {
    form.querySelectorAll('.field.has-error').forEach((x) => x.classList.remove('has-error'));
    if (box) { box.closest('.field')?.classList.add('has-error'); box.focus(); }
    form.querySelector('[data-form-error]').textContent = message;
  };
  const saveProblem = (error) => (error && error.code === '42501'
    ? 'This can’t be changed from your page. Please let the office know.'
    : 'Couldn’t save. Check your connection and try again.');
  // Save, then load the page again so everything shows the change
  async function afterSave() {
    const next = await load();
    if (!next.error && next.data) { page = next; render(); }
  }
  // One popup's Cancel / × / Esc / click outside, Save busy text, and errors
  function formSetup(dialog, state, save) {
    const form = dialog.querySelector('form');
    const saveBtn = form.querySelector('[data-form-save]');
    const cancelBtn = form.querySelector('[data-form-cancel]');
    let busy = false;
    const popup = L.formPopup({ dialog, state, ask: confirmFirst, busy: () => busy });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      cancelBtn.disabled = true;
      setBusy(saveBtn, saveBtn.dataset.busy || 'Saving…');
      form.querySelector('[data-form-error]').textContent = '';
      const problem = await save(form);
      busy = false;
      cancelBtn.disabled = false;
      setBusy(saveBtn, null);
      if (problem) { if (problem !== true) showProblem(form, null, problem); return; }
      dialog.close();
    });
    return {
      form,
      open() {
        form.querySelectorAll('.field.has-error').forEach((x) => x.classList.remove('has-error'));
        form.querySelector('[data-form-error]').textContent = '';
        dialog.showModal();
        popup.opened();
      },
    };
  }

  // Your details: phone, address, subjects, grades, can take more
  const detailsDialog = $('[data-details-dialog]');
  const dForm = detailsDialog.querySelector('form');
  const dSubjects = L.chipPicker(dForm.querySelector('[data-subjects]'), L.SUBJECTS);
  const dGrades = L.chipPicker(dForm.querySelector('[data-grades]'), L.GRADES);
  L.phoneBox(dForm.elements.phone);
  dForm.elements.phone.addEventListener('input', () => clearError(dForm.elements.phone));
  const detailsValues = () => ({
    phone: dForm.elements.phone.value.trim(),
    address: dForm.elements.address.value.trim(),
    subjects: dSubjects.get(),
    grades: dGrades.get(),
  });
  const details = formSetup(detailsDialog, () => JSON.stringify([detailsValues(), dSubjects.typed()]), async (form) => {
    dSubjects.finish();
    const v = detailsValues();
    if (v.phone && v.phone.replace(/\D/g, '').length !== 10) { showProblem(form, form.elements.phone, 'Phone numbers need all 10 digits.'); return true; }
    const { error } = await client.rpc('tutor_save_details', { p: v });
    if (error) return saveProblem(error);
    await afterSave();
    return null;
  });
  function openDetails() {
    const t = page.data.tutor;
    dForm.elements.phone.value = L.phoneText(t.phone) || t.phone || '';
    dForm.elements.address.value = t.address || '';
    dSubjects.set(t.subjects);
    dGrades.set(t.grades);
    details.open();
    dForm.elements.phone.focus();
  }
  changer($('[data-details-edit]')).addEventListener('click', openDetails);

  // A student: grade, subjects, days and times, where
  const studentDialog = $('[data-student-dialog]');
  const sForm = studentDialog.querySelector('form');
  const sGrade = sForm.querySelector('[data-grade-pick]');
  const sSubjects = L.chipPicker(sForm.querySelector('[data-subjects]'), L.SUBJECTS);
  const sSessions = L.sessionPicker(sForm.querySelector('[data-days]'), sForm.querySelector('[data-times]'));
  const placeSel = sForm.querySelector('[data-place-pick]');
  const whereField = sForm.querySelector('[data-where-field]');
  const whereLabel = sForm.querySelector('[data-where-label]');
  const whereInput = sForm.querySelector('[data-where-input]');
  const WHERE = {
    home: ['Address', 'Street, city'],
    library: ['Which library', 'Centreville Library'],
    other: ['Where', 'Describe the place'],
  };
  function syncPlace() {
    const kind = placeSel.value;
    whereField.hidden = !WHERE[kind];
    sForm.querySelector('[data-office-note]').hidden = kind !== 'office';
    if (WHERE[kind]) [whereLabel.textContent, whereInput.placeholder] = WHERE[kind];
  }
  placeSel.addEventListener('change', syncPlace);
  let editingId = null;
  const studentValues = () => {
    const place = placeSel.value || null;
    return {
      grade: sGrade.value || null,
      subjects: sSubjects.get() || null,
      sessions: sSessions.get(),
      schedule_note: sForm.elements.schedule_note.value.trim() || null,
      place,
      location: needsWhere(place) ? whereInput.value.trim() || null : null,
    };
  };
  const student = formSetup(studentDialog, () => JSON.stringify([studentValues(), sSubjects.typed(), whereInput.value.trim()]), async () => {
    sSubjects.finish();
    const { error } = await client.rpc('tutor_save_client', { p_client: editingId, p: studentValues() });
    if (error) return saveProblem(error);
    await afterSave();
    return null;
  });
  function openStudent(id) {
    const c = page.data.clients.find((x) => x.id === id);
    if (!c || c.is_sub) return;
    editingId = c.id;
    $('[data-student-title]').textContent = `Edit ${c.name}’s details`;
    L.fillSelect(sGrade, 'Pick a grade', L.GRADES.map((g) => [g, g]), c.grade);
    sSubjects.set(c.subjects);
    sSessions.set(c.sessions);
    sForm.elements.schedule_note.value = c.schedule_note || '';
    placeSel.value = c.place || '';
    window.M2L_DROPDOWN.enhance(placeSel).sync();
    whereInput.value = c.location || '';
    syncPlace();
    student.open();
  }

  // Request a change to the sheet: a message in the leaders' Notifications
  const requestDialog = $('[data-request-dialog]');
  const rForm = requestDialog.querySelector('form');
  rForm.querySelector('[data-form-save]').dataset.busy = 'Sending…';
  const sheetDone = $('[data-sheet-done]');
  const request = formSetup(requestDialog, () => rForm.elements.message.value.trim(), async (form) => {
    const message = form.elements.message.value.trim();
    if (!message) { showProblem(form, form.elements.message, 'Write what should change.'); return true; }
    const { error } = await client.rpc('tutor_request_sheet_change', { p_message: message });
    if (error) {
      return error.code === '54000'
        ? 'You’ve sent a few already. Please try again in an hour.'
        : 'Couldn’t send it. Check your connection and try again.';
    }
    setStatus(sheetDone, 'Sent. The office will update your sheet and let you know.');
    return null;
  });
    function openRequest() {
    rForm.reset();
    setStatus(sheetDone, '');
    request.open();
    rForm.elements.message.focus();
  }

  // Your availability (032): hours a week, can take more, the hours you're free
  const avail = window.M2L_AVAIL.setup({
    root: $('[data-avail]'),
    ask: confirmFirst,
    you: true,
    canEdit,
    save: async (v) => {
      const { error } = await client.rpc('tutor_save_availability', { p: v });
      if (error) return saveProblem(error);
      await afterSave();
      return null;
    },
  });

  // ---------- The whole page ----------
  function render() {
    const { tutor: t, clients } = page.data;
    document.title = `${asId ? `${t.name} (tutor view)` : 'My tutoring'} | Mindset2Learn`;
    $('[data-hello]').textContent = `Hi, ${short(t)}!`;
    if (asId) $('[data-as-text]').textContent = `This is exactly what ${short(t)} sees when they sign in. The buttons that change things are off here.`;

    const own = clients.filter((c) => !c.is_sub);
    const sessions = own.flatMap((c) => c.sessions);
    const timed = sessions.filter((s) => s.start && s.end);
    const hours = timed.reduce((sum, s) => sum + (L.minutes(s.end) - L.minutes(s.start)) / 60, 0);
    const { countUp } = window.M2L_APP;
    countUp($('[data-stat="clients"]'), own.length);
    countUp($('[data-stat="subs"]'), clients.length - own.length);
    countUp($('[data-stat="sessions"]'), sessions.length);
    const h = Math.round(hours * 4) / 4;
    $('[data-stat="hours"]').textContent = timed.length ? (Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0$/, '')) : '—';
    $('[data-hours-sub]').textContent = timed.length < sessions.length ? `${sessions.length - timed.length} without set times` : 'Sessions with set times';

    renderWeek(clients);
    renderClients(clients);
    renderSide(t);
    avail.render(t, clients.filter((c) => !c.is_sub));
  }
  render();

  // ---------- Change your password (own page only) ----------
  const form = $('[data-change-password]');
  if (!asId) {
    const email = session.user.email;
    const status = form.querySelector('[data-status]');
    const submit = form.querySelector('[type="submit"]');
    form.querySelector('[data-username]').value = email;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const current = form.current.value;
      const password = form.password.value;
      if (!current) { setStatus(status, 'Enter your current password.', 'error'); form.current.focus(); return; }
      if (password.length < MIN_PASSWORD) { setStatus(status, `Use at least ${MIN_PASSWORD} characters.`, 'error'); form.password.focus(); return; }
      if (password !== form.confirm.value) { setStatus(status, 'The two passwords don’t match.', 'error'); form.confirm.focus(); return; }
      if (password === current) { setStatus(status, 'Pick a new password that’s different from the current one.', 'error'); form.password.focus(); return; }
      setBusy(submit, 'Saving…');
      setStatus(status, '');
      try {
        // Check the current password first, so someone at an unlocked computer can't change it
        const check = await client.auth.signInWithPassword({ email, password: current });
        if (check.error) {
          const wrong = (check.error.message || '').toLowerCase().includes('invalid login credentials');
          setStatus(status, wrong ? 'Your current password isn’t right.' : explain(check.error), 'error');
          setBusy(submit, null);
          form.current.focus();
          return;
        }
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
        form.reset();
        setBusy(submit, null);
        setStatus(status, 'Password changed. Use the new one next time you sign in.');
      } catch (err) {
        setStatus(status, explain(err), 'error');
        setBusy(submit, null);
      }
    });
  }

  // ---------- Live updates (no refreshing needed) ----------
  let busy = false;
  async function refresh() {
    if (busy || document.hidden) return;
    busy = true;
    const next = await load();
    busy = false;
    if (next.error || !next.data) return;
    if (JSON.stringify(next.data) === JSON.stringify(page.data)) return;
    page = next;
    render();
  }
  setInterval(refresh, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
