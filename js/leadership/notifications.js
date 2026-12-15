// Notifications: what's happened, for every leader to see (new tutor
// applications, invites sent, interviews booked or cancelled). Opening this page clears
// your unread count. Everything is shown in Eastern Time.
(async () => {
  'use strict';

  const { client, leader } = await window.M2L_APP.start('notifications');
  const me = leader.user_id;
  const TZ = 'America/New_York';

  const listEl = document.querySelector('[data-notes]');
  const emptyEl = document.querySelector('[data-notes-empty]');
  window.M2L_APP.skeleton(listEl, { rows: 5, lead: 'circle', cls: 'lead-note' });

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const ICONS = {
    invite_sent: '<path d="M3 6h18v12H3z"/><path d="m3 7 9 6 9-6"/>',
    invite_cancelled: '<path d="M3 6h18v12H3z"/><path d="m3 7 9 6 9-6"/><path d="M16 15l4 4M20 15l-4 4"/>',
    interview_booked: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M9 16l2 2 4-4"/>',
    interview_cancelled: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M10 14l4 4M14 14l-4 4"/>',
    application_received: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  };

  const names = new Map();
  const [{ data: team }, { data: mine }] = await Promise.all([
    client.from('leaders').select('user_id, full_name'),
    client.from('leaders').select('notifications_seen_at').eq('user_id', me).maybeSingle(),
  ]);
  (team || []).forEach((l) => names.set(l.user_id, l.full_name));
  const who = (id) => (id === me ? 'You' : (names.get(id) || 'A leader').split(' ')[0]);
  const seenAt = mine && mine.notifications_seen_at ? new Date(mine.notifications_seen_at).getTime() : 0;

  const { data, error } = await client
    .from('activity')
    .select('id, created_at, kind, actor_id, interviewer_id, applicant_name, starts_at, mode, application_id')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    listEl.replaceChildren();
    emptyEl.hidden = false;
    emptyEl.textContent = error.code === 'PGRST205' || error.code === '42P01'
      ? 'Run migration 009 in Supabase to turn this on.'
      : 'Couldn’t load notifications. Refresh to try again.';
    return;
  }

  // What each applicant applied for (subjects + grade ranges), for the second line
  const appIds = [...new Set(data.filter((a) => a.application_id).map((a) => a.application_id))];
  const apps = new Map();
  if (appIds.length) {
    const load = (cols) => client.from('applications').select(cols).in('id', appIds);
    let { data: rows, error: appsError } = await load('id, role, subjects, math_grades, reading_grades');
    if (appsError && appsError.code === '42703') ({ data: rows } = await load('id, subjects, math_grades, reading_grades')); // before migration 015
    (rows || []).forEach((r) => apps.set(r.id, r));
  }
  function appliedFor(id) {
    const app = apps.get(id);
    if (!app) return '';
    const subjects = app.subjects || [];
    const shown = subjects.slice(0, 3).join(', ') + (subjects.length > 3 ? `, +${subjects.length - 3} more` : '');
    const grades = [
      app.math_grades && `Math ${app.math_grades.replace(/ to /, '–')}`,
      app.reading_grades && `Reading ${app.reading_grades.replace(/ to /, '–')}`,
    ].filter(Boolean).join(', ');
    return [shown, grades].filter(Boolean).join(' · ');
  }

  // ---------- Dates ----------
  const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d); // 2026-12-14
  const timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  const shortFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric' });
  const fullFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const slotFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  function when(iso) {
    const d = new Date(iso);
    const mins = Math.round((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins} min ago`;
    const today = dayKey(new Date());
    const yesterday = dayKey(new Date(Date.now() - 864e5));
    if (dayKey(d) === today) return `Today, ${timeFmt.format(d)}`;
    if (dayKey(d) === yesterday) return `Yesterday, ${timeFmt.format(d)}`;
    return `${shortFmt.format(d)}, ${timeFmt.format(d)}`;
  }
  const modeText = (m) => (m === 'virtual' ? 'Virtual (Google Meet)' : m === 'in_person' ? 'In person at the office' : '');

  // ---------- One line per event (names inserted as text, never HTML) ----------
  function sentence(a) {
    const p = el('p', 'lead-note-text');
    const b = (text) => el('b', null, text);
    const applicant = a.applicant_name || 'An applicant';
    switch (a.kind) {
      case 'application_received':
        // "Jordan Lee applied for Part-Time Tutor" (the job from their application)
        if (apps.get(a.application_id) && apps.get(a.application_id).role) p.append(b(applicant), ' applied for ', b(apps.get(a.application_id).role));
        else p.append(b(applicant), ' applied for a job');
        break;
      case 'invite_sent':
        p.append(b(who(a.actor_id)), ' invited ', b(applicant), ' to book an interview');
        break;
      case 'invite_cancelled':
        p.append(b(who(a.actor_id)), ' cancelled ', b(applicant), '’s booking link');
        break;
      case 'interview_booked':
        p.append(b(applicant), ' booked an interview with ', b(a.interviewer_id === me ? 'you' : who(a.interviewer_id)));
        break;
      case 'interview_cancelled':
        p.append(b(who(a.actor_id)), ' cancelled ', b(applicant), '’s interview');
        if (a.interviewer_id && a.interviewer_id !== a.actor_id) p.append(' with ', b(a.interviewer_id === me ? 'you' : who(a.interviewer_id)));
        break;
      default:
        p.append(applicant);
    }
    return p;
  }

  listEl.replaceChildren();
  data.forEach((a) => {
    const isNew = new Date(a.created_at).getTime() > seenAt && a.actor_id !== me;
    const li = el('li', `lead-note lead-note--${a.kind}${isNew ? ' is-new' : ''}`);
    // Unread dot on the icon; hovering the row marks it read (the dot fades out)
    if (isNew) li.addEventListener('mouseenter', () => li.classList.remove('is-new'), { once: true });
    const icon = el('span', 'lead-note-icon');
    icon.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[a.kind] || ICONS.invite_sent}</svg>`;
    const body = el('div', 'lead-note-body');
    body.append(sentence(a));
    if (a.kind === 'application_received' && appliedFor(a.application_id)) {
      body.append(el('p', 'lead-note-detail', appliedFor(a.application_id)));
    }
    if (a.starts_at) {
      body.append(el('p', 'lead-note-detail', [slotFmt.format(new Date(a.starts_at)), modeText(a.mode)].filter(Boolean).join(' · ')));
    }
    const time = el('time', 'lead-note-time', when(a.created_at));
    time.dateTime = a.created_at;
    time.dataset.tip = fullFmt.format(new Date(a.created_at));
    if (isNew) li.append(el('span', 'sr-only', 'New: '));
    li.append(icon, body, time);
    listEl.append(li);
  });
  emptyEl.hidden = data.length > 0;

  // Opened = seen (the "new" highlight stays until you leave the page)
  await client.rpc('mark_notifications_seen');
})();
