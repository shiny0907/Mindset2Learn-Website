// Notification rows, shared by the Notifications page and the Dashboard box:
// loads the latest activity and draws one row per event (icon, sentence,
// detail line, time). Everything is shown in Eastern Time.
window.M2L_NOTES = (() => {
  'use strict';

  const TZ = 'America/New_York';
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
    // Cancel / reschedule / change who (migration 024)
    interview_rescheduled: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M8 16h8M13 13l3 3-3 3"/>',
    interview_moved: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M8 16h8M13 13l3 3-3 3"/>',
    interview_changed: '<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><path d="M16 3.13a4 4 0 0 1 0 7.75M21 21v-2a4 4 0 0 0-3-3.85"/>',
    application_received: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    // A leader's calendar script stopped checking in / is back (migration 025)
    calendar_stopped: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M12 14v3M12 19.5v.01"/>',
    calendar_working: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M9 16l2 2 4-4"/>',
    inquiry_received: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    // Tutors' changes from their own page (migration 031)
    tutor_details: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h1"/><path d="M14 21h3l5-5-3-3-5 5z"/>',
    tutor_client: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
    tutor_availability: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M12 14v3l2 1"/>',
    tutor_sheet_request: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
  };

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
    if (dayKey(d) === dayKey(new Date())) return `Today, ${timeFmt.format(d)}`;
    if (dayKey(d) === dayKey(new Date(Date.now() - 864e5))) return `Yesterday, ${timeFmt.format(d)}`;
    return `${shortFmt.format(d)}, ${timeFmt.format(d)}`;
  }
  const modeText = (m) => (m === 'virtual' ? 'Virtual (Google Meet)' : m === 'in_person' ? 'In person at the office' : '');

  // "5 min ago" and the like stay right while the page is open
  setInterval(() => {
    document.querySelectorAll('time.lead-note-time').forEach((t) => { t.textContent = when(t.dateTime); });
  }, 30000);

  // Rows already hovered (their dot faded), per list, so a redraw keeps them read
  const hovered = new WeakMap();

  // Loads and draws the newest `limit` events into listEl. Safe to call again
  // to redraw (live updates).
  // hoverRead: hovering an unread row fades its dot (the Notifications page,
  // which also saves "seen"; elsewhere the dot stays until that page is opened).
  // seenAt: what counts as new (ms); left out = this leader's last visit to
  // Notifications.
  // Returns { error, count, seenAt }.
  async function show(client, me, listEl, { limit = 100, hoverRead = false, seenAt: seenAtGiven } = {}) {
    const [team, { data: mine }, { data, error }] = await Promise.all([
      window.M2L_APP.team(),
      client.from('leaders').select('notifications_seen_at').eq('user_id', me).maybeSingle(),
      client
        .from('activity')
        .select('id, created_at, kind, actor_id, interviewer_id, note_taker_id, applicant_name, starts_at, mode, application_id, old_starts_at, email_applicant, invite_id, inquiry_id, tutor_id, client_id, about, note')
        .order('created_at', { ascending: false })
        .limit(limit),
    ]);
    if (error) return { error, count: 0, seenAt: 0 };
    const who = (id) => (id === me ? 'You' : team.names.has(id) ? team.firstName(id) : 'A leader');
    const seenAt = seenAtGiven != null ? seenAtGiven
      : mine && mine.notifications_seen_at ? new Date(mine.notifications_seen_at).getTime() : 0;
    if (!hovered.has(listEl)) hovered.set(listEl, new Set());
    const read = hovered.get(listEl);

    // Invites and interviews link to the applicant's application, if they applied on the site
    const inviteIds = [...new Set(data.filter((a) => a.invite_id).map((a) => a.invite_id))];
    const inviteApp = new Map(); // invite id → application id
    if (inviteIds.length) {
      const { data: invs } = await client.from('interview_invites').select('id, applicant_id').in('id', inviteIds);
      (invs || []).forEach((i) => { if (i.applicant_id) inviteApp.set(i.id, i.applicant_id); });
    }

    // What each applicant applied for (role, subjects, grade ranges), for the second line
    const appIds = [...new Set([...data.filter((a) => a.application_id).map((a) => a.application_id), ...inviteApp.values()])];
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

    // "you host, Neena takes notes" (in person: "interview(s)")
    function roles(p, a) {
      const b = (text) => el('b', null, text);
      p.append(b(a.interviewer_id === me ? 'you' : who(a.interviewer_id)),
        ` ${a.mode === 'virtual' ? 'host' : 'interview'}${a.interviewer_id === me ? '' : 's'}`);
      if (a.note_taker_id) p.append(', ', b(a.note_taker_id === me ? 'you' : who(a.note_taker_id)), ` take${a.note_taker_id === me ? '' : 's'} notes`);
    }

    // One line per event (names inserted as text, never HTML)
    function sentence(a) {
      const p = el('p', 'lead-note-text');
      const b = (text) => el('b', null, text);
      const applicant = a.applicant_name || 'An applicant';
      switch (a.kind) {
        case 'inquiry_received':
          // "Jane Doe asked about tutoring" (the Get Started form, migration 023)
          p.append(b(a.applicant_name || 'A family'), ' asked about tutoring');
          break;
        case 'application_received': {
          // "Jordan Lee applied for Part-Time Tutor" (the job from their application)
          const app = apps.get(a.application_id);
          if (app && app.role) p.append(b(applicant), ' applied for ', b(app.role));
          else p.append(b(applicant), ' applied for a job');
          break;
        }
        case 'invite_sent':
          p.append(b(who(a.actor_id)), ' invited ', b(applicant), ' to book an interview');
          break;
        case 'invite_cancelled':
          p.append(b(who(a.actor_id)), ' cancelled ', b(applicant), '’s booking link');
          break;
        case 'interview_booked':
          // "Jane booked an interview: you host, Neena takes notes" (migration 020; the host lets them in)
          p.append(b(applicant), ' booked an interview: ');
          roles(p, a);
          break;
        case 'interview_cancelled':
          // No leader = the applicant did it (their confirmation email's link, migration 024)
          if (!a.actor_id) p.append(b(applicant), ' cancelled their interview');
          // Deleting an application cancels its interview (and removes their other notifications)
          else if (a.email_applicant === false) p.append(b(who(a.actor_id)), ' deleted ', b(applicant), '’s application, so the interview is cancelled');
          else p.append(b(who(a.actor_id)), ' cancelled ', b(applicant), '’s interview');
          if (a.interviewer_id && a.interviewer_id !== a.actor_id) p.append(' with ', b(a.interviewer_id === me ? 'you' : who(a.interviewer_id)));
          break;
        case 'interview_rescheduled':
          // "Neena asked Jane to pick a new time" (a new link was emailed)
          p.append(b(who(a.actor_id)), ' asked ', b(applicant), ' to pick a new time');
          break;
        case 'interview_moved':
          // "Jane moved their interview: you host, Tori takes notes"
          p.append(b(applicant), ' moved their interview: ');
          roles(p, a);
          break;
        case 'interview_changed':
          // "Jerome changed who's on Jane's interview: Tori hosts, you take notes"
          p.append(b(who(a.actor_id)), ' changed who’s on ', b(applicant), '’s interview: ');
          roles(p, a);
          if (!a.note_taker_id) p.append(', nobody takes notes');
          break;
        case 'calendar_stopped':
          // "Jerome's Google Calendar stopped working" (no check-in for a day, migration 025)
          if (a.interviewer_id === me) p.append(b('Your'), ' Google Calendar stopped working');
          else p.append(b(who(a.interviewer_id)), '’s Google Calendar stopped working');
          break;
        case 'calendar_working':
          if (a.interviewer_id === me) p.append(b('Your'), ' Google Calendar is working again');
          else p.append(b(who(a.interviewer_id)), '’s Google Calendar is working again');
          break;
        // A tutor changed something on their own page (031): applicant_name is the tutor
        case 'tutor_details':
          // "Hannah updated their details"
          if (a.actor_id === me) p.append(b('You'), ' updated your tutor details');
          else p.append(b(a.applicant_name || 'A tutor'), ' updated their tutor details');
          break;
        case 'tutor_client':
          // "Hannah updated Jane's details"
          p.append(b(a.actor_id === me ? 'You' : a.applicant_name || 'A tutor'), ' updated ', b(a.about || 'a student'), '’s details');
          break;
        case 'tutor_availability':
          // "Hannah updated their availability" (032)
          if (a.actor_id === me) p.append(b('You'), ' updated your availability');
          else p.append(b(a.applicant_name || 'A tutor'), ' updated their availability');
          break;
        case 'tutor_sheet_request':
          // "Hannah asked for a change to their Meet your tutor sheet"
          if (a.actor_id === me) p.append(b('You'), ' asked for a change to your Meet your tutor sheet');
          else p.append(b(a.applicant_name || 'A tutor'), ' asked for a change to their Meet your tutor sheet');
          break;
        default:
          p.append(applicant);
      }
      return p;
    }

    // Where clicking a notification goes: that person's row, opened
    // (Applications or Inquiries), or Interviews if they never applied on the site
    function linkFor(a) {
      if (a.kind === 'calendar_stopped' && a.interviewer_id === me) return '/leadership/account';
      if (a.kind === 'inquiry_received') return a.inquiry_id ? `/leadership/inquiries?open=${a.inquiry_id}` : '';
      if (a.kind === 'tutor_client') return a.client_id ? `/leadership/clients?open=${a.client_id}` : '';
      if (a.kind === 'tutor_details' || a.kind === 'tutor_availability' || a.kind === 'tutor_sheet_request') return a.tutor_id ? `/leadership/tutor?id=${a.tutor_id}` : '';
      const appId = a.application_id || inviteApp.get(a.invite_id);
      if (appId && apps.has(appId)) return `/leadership/applications?open=${appId}`;
      return a.invite_id || a.interview_id ? '/leadership/appointments' : '';
    }

    listEl.replaceChildren();
    data.forEach((a) => {
      const isNew = new Date(a.created_at).getTime() > seenAt && a.actor_id !== me && !read.has(a.id);
      const li = el('li', `lead-note lead-note--${a.kind}${isNew ? ' is-new' : ''}`);
      if (isNew && hoverRead) {
        li.addEventListener('mouseenter', () => { li.classList.remove('is-new'); read.add(a.id); }, { once: true });
      }
      const icon = el('span', 'lead-note-icon');
      icon.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[a.kind] || ICONS.invite_sent}</svg>`;
      const body = el('div', 'lead-note-body');
      body.append(sentence(a));
      if (a.kind === 'calendar_stopped') {
        body.append(el('p', 'lead-note-detail', a.interviewer_id === me
          ? 'You can’t be the interviewer until it’s fixed. Your Account page says how.'
          : 'They can’t be the interviewer until it’s fixed. They were emailed how to fix it.'));
      }
      // What the tutor changed, or what they asked for (in their words)
      if ((a.kind === 'tutor_details' || a.kind === 'tutor_client' || a.kind === 'tutor_availability') && a.note) {
        body.append(el('p', 'lead-note-detail', `Changed: ${a.note}`));
      }
      if (a.kind === 'tutor_sheet_request' && a.note) {
        body.append(el('p', 'lead-note-detail lead-note-quote', `“${a.note}”`));
      }
      if (a.kind === 'application_received' && appliedFor(a.application_id)) {
        body.append(el('p', 'lead-note-detail', appliedFor(a.application_id)));
      }
      if (a.starts_at) {
        body.append(el('p', 'lead-note-detail', [
          slotFmt.format(new Date(a.starts_at)) + (a.old_starts_at ? ` (was ${slotFmt.format(new Date(a.old_starts_at))})` : ''),
          modeText(a.mode),
        ].filter(Boolean).join(' · ')));
      }
      const time = el('time', 'lead-note-time', when(a.created_at));
      time.dateTime = a.created_at;
      time.dataset.tip = fullFmt.format(new Date(a.created_at));
      if (isNew) li.append(el('span', 'sr-only', 'New: '));
      li.append(icon, body, time);
      // The whole row is a link (a see-through one on top, so the layout stays as it is)
      const href = linkFor(a);
      if (href) {
        const go = el('a', 'lead-note-go');
        go.href = href;
        go.setAttribute('aria-label', body.querySelector('.lead-note-text').textContent);
        li.classList.add('is-link');
        li.append(go);
      }
      listEl.append(li);
    });
    return { error: null, count: data.length, seenAt };
  }

  return { show };
})();
