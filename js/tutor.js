// The tutor area (/tutor/, migration 030): a tutor's own page. Their numbers,
// their week (Sunday to Saturday), their students with the parents' names and
// phones and where they meet, their own details and "Meet your tutor" sheet,
// and Change your password.
// Everything comes from tutor_page() in the database, which only ever returns
// the signed-in tutor's own students. Leaders open any tutor's page from the
// profile ("Tutor view", ?as=ID): exactly what that tutor sees, without the
// password box. Redraws on its own every 20 seconds and when you come back.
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
  }
  loading.hidden = true;
  $('[data-app]').hidden = false;

  // ---------- Little bits of text ----------
  const OFFICE = '9701 Main Street, Office 17, Fairfax, VA 22031';
  const PLACES = { virtual: 'Virtual', home: 'Student’s home', library: 'Library', office: 'Our office', other: 'Somewhere else' };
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
  };
  const pill = (text, icon, go) => {
    const b = el('button', 'lead-resume');
    b.type = 'button';
    b.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON[icon]}</svg>`;
    b.append(text);
    b.addEventListener('click', go);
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
    const sheetPanel = $('[data-sheet-panel]');
    sheetPanel.hidden = !t.sheet_path;
    if (t.sheet_path) {
      $('[data-sheet]').replaceChildren(
        pill('View', 'file', () => openSheet(t, false)),
        pill('Download', 'download', () => openSheet(t, true)),
      );
    }
  }

  // ---------- The whole page ----------
  function render() {
    const { tutor: t, clients } = page.data;
    document.title = `${asId ? `${t.name} (tutor view)` : 'My tutoring'} | Mindset2Learn`;
    $('[data-hello]').textContent = `Hi, ${short(t)}!`;
    if (asId) $('[data-as-text]').textContent = `This is exactly what ${short(t)} sees when they sign in.`;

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
