// Applications: totals, search, status filter and the applicant table.
// Rows can't be opened yet (the detail view comes later).
(async () => {
  'use strict';

  const { client } = await window.M2L_APP.start('applications');

  // Order = the order in the status dropdown. Colors live in leadership.css.
  const STATUSES = [
    'New', 'Interview Scheduled', 'Interviewed', 'Offer Sent', 'Hired',
    'Not Selected', 'Withdrew', 'Offer Declined', 'No Show', 'Former Tutor',
  ];
  const IN_PROGRESS = ['New', 'Interview Scheduled', 'Interviewed', 'Offer Sent'];
  const HIRED = ['Hired', 'Former Tutor'];   // former tutors were hired once
  const REJECTED = ['Not Selected'];

  // Shown only while there are no real applications, so the layout can be seen
  const SAMPLES = [
    {
      id: 'sample-1', sample: true, created_at: new Date(Date.now() - 2 * 864e5).toISOString(),
      first_name: 'Jordan', last_name: 'Lee', email: 'jordan.lee@example.com', phone: '(703) 555-0142',
      subjects: ['Algebra I', 'Geometry', 'Pre-calculus', 'SAT / ACT prep'],
      math_grades: '6 to 12', reading_grades: '6 to 8',
      hours_per_week: '8', drive_time: '30', status: 'Interview Scheduled',
    },
    {
      id: 'sample-2', sample: true, created_at: new Date(Date.now() - 9 * 864e5).toISOString(),
      first_name: 'Priya', last_name: 'Shah', email: 'priya.shah@example.com', phone: '(571) 555-0187',
      subjects: ['Reading comprehension', 'Essay writing'],
      math_grades: 'K to 5', reading_grades: 'K to 8',
      hours_per_week: '5', drive_time: '0', status: 'New',
    },
  ];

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

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  // ---------- Load ----------
  const { data, error } = await client
    .from('applications')
    .select('id, created_at, first_name, last_name, email, phone, subjects, math_grades, reading_grades, hours_per_week, drive_time, resume_path, resume_name, status')
    .order('created_at', { ascending: false });

  if (error) {
    tableEl.hidden = true;
    emptyEl.textContent = 'Couldn’t load applications. Refresh the page to try again.';
    emptyEl.hidden = false;
    return;
  }

  const apps = data.length ? data : SAMPLES;

  // Totals from the old Google Form (migration 007): added to the boxes, not shown as rows
  const { data: pastRow } = await client
    .from('past_application_totals')
    .select('total, hired, not_selected')
    .maybeSingle();
  const past = pastRow || { total: 0, hired: 0, not_selected: 0 };
  const picked = new Set(); // statuses ticked in the Filter menu; none = everyone

  // ---------- Formatting ----------
  const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  const DAY_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const FULL = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  const applied = (iso) => {
    const d = new Date(iso);
    return (d.getFullYear() === new Date().getFullYear() ? DAY : DAY_YEAR).format(d);
  };
  const grades = (text) => String(text || '').replace(/ to /, '–');
  const hours = (n) => (n ? `${n} hr${n === '1' ? '' : 's'}` : '—');
  const drive = (n) => (n === '0' ? 'Doesn’t drive' : n ? `${n} min` : '—');
  const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);
  const name = (a) => `${a.first_name} ${a.last_name}`.trim();

  // ---------- Totals ----------
  // Real applications + the old form's totals (the sample rows never count)
  function renderStats() {
    const count = (list) => data.filter((a) => list.includes(a.status)).length;
    const total = data.length + past.total;
    const hired = count(HIRED) + past.hired;
    const rejected = count(REJECTED) + past.not_selected;
    const set = (key, text) => { document.querySelector(`[data-stat="${key}"]`).textContent = text; };
    set('total', total.toLocaleString());
    set('progress', count(IN_PROGRESS).toLocaleString());
    set('hired', hired.toLocaleString());
    set('rejected', rejected.toLocaleString());

    const weekAgo = Date.now() - 7 * 864e5;
    const thisWeek = data.filter((a) => new Date(a.created_at).getTime() > weekAgo).length;
    document.querySelector('[data-stat-sub="total"]').textContent = `${thisWeek} in the last 7 days`;
    document.querySelector('[data-stat="total"]').closest('.lead-stat').title = past.total
      ? `Includes ${past.total} from the old Google Form`
      : '';
    document.querySelector('[data-stat-sub="hired"]').textContent = `${pct(hired, total)}% of applicants`;
    document.querySelector('[data-stat-sub="rejected"]').textContent = `${pct(rejected, total)}% of applicants`;
  }

  // ---------- Filter button: a menu of statuses to tick ----------
  function renderFilters() {
    const counts = {};
    apps.forEach((a) => { counts[a.status] = (counts[a.status] || 0) + 1; });
    filterOpts.replaceChildren();
    STATUSES.forEach((status) => {
      const label = el('label', 'lead-filter-opt');
      const input = el('input');
      input.type = 'checkbox';
      input.value = status;
      input.checked = picked.has(status);
      input.addEventListener('change', () => {
        if (input.checked) picked.add(status); else picked.delete(status);
        updateFilterButton();
        renderRows();
      });
      const dot = el('i', 'lead-dot');
      dot.dataset.status = status;
      label.append(input, dot, el('span', 'lead-filter-name', status), el('span', 'lead-filter-n', String(counts[status] || 0)));
      filterOpts.append(label);
    });
    updateFilterButton();
  }

  function updateFilterButton() {
    filterBadge.textContent = String(picked.size);
    filterBadge.hidden = picked.size === 0;
    filterBtn.classList.toggle('is-on', picked.size > 0);
    filterBtn.setAttribute('aria-label', picked.size ? `Filter: ${picked.size} status${picked.size === 1 ? '' : 'es'} picked` : 'Filter by status');
  }

  const setMenu = (open) => {
    filterMenu.hidden = !open;
    filterBtn.setAttribute('aria-expanded', String(open));
  };
  filterBtn.addEventListener('click', () => setMenu(filterMenu.hidden));
  document.querySelector('[data-filter-clear]').addEventListener('click', () => {
    picked.clear();
    renderFilters();
    renderRows();
  });
  document.addEventListener('click', (e) => { if (!filterWrap.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !filterMenu.hidden) { setMenu(false); filterBtn.focus(); }
  });

  // ---------- Rows ----------
  function statusSelect(app) {
    const select = el('select', 'lead-status-pick');
    select.dataset.dropdownDots = ''; // round color dot on each status
    select.setAttribute('aria-label', `Status for ${name(app)}`);
    const options = STATUSES.includes(app.status) ? STATUSES : [app.status, ...STATUSES];
    options.forEach((s) => {
      const opt = el('option', null, s);
      opt.value = s;
      opt.selected = s === app.status;
      select.append(opt);
    });
    const dd = window.M2L_DROPDOWN.enhance(select); // the site's dropdown (js/dropdown.js)
    select.addEventListener('change', async () => {
      const before = app.status;
      const next = select.value;
      app.status = next;
      if (!app.sample) {
        select.disabled = true;
        const { error: saveError } = await client.from('applications').update({ status: next }).eq('id', app.id);
        select.disabled = false;
        if (saveError) {
          app.status = before;
          select.value = before;
          dd.sync();
          window.alert('Couldn’t save the new status. Please try again.');
          return;
        }
      }
      renderStats();
      renderFilters();
    });
    return dd.wrap;
  }

  function resumeLink(app) {
    const btn = el('button', 'lead-resume');
    btn.type = 'button';
    btn.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg>';
    btn.append('View');
    if (app.sample) {
      btn.disabled = true;
      btn.title = 'Sample applicant: no file';
      return btn;
    }
    btn.title = app.resume_name ? `Open ${app.resume_name}` : 'Open resume';
    btn.addEventListener('click', async () => {
      // Open the tab right away (so it isn't blocked), then point it at the file
      const tab = window.open('', '_blank');
      const { data: link, error: linkError } = await client.storage
        .from('resumes')
        .createSignedUrl(app.resume_path, 60 * 5);
      if (linkError || !link) {
        if (tab) tab.close();
        window.alert('Couldn’t open the resume. Please try again.');
        return;
      }
      if (tab) { tab.opener = null; tab.location = link.signedUrl; } else { location.href = link.signedUrl; }
    });
    return btn;
  }

  function cell(label, ...children) {
    const td = el('td');
    td.dataset.label = label;
    td.append(...children);
    return td;
  }

  function row(app) {
    const tr = el('tr');

    const who = el('div', 'lead-app-who');
    const nameEl = el('span', 'lead-app-name', name(app));
    who.append(nameEl, el('span', 'lead-app-email', app.email));

    const when = el('time', null, applied(app.created_at));
    when.dateTime = app.created_at;
    when.title = FULL.format(new Date(app.created_at));

    const subjects = el('div', 'lead-app-subjects');
    const list = app.subjects || [];
    const first = list.slice(0, 3).join(', ');
    const more = list.length > 3 ? ` +${list.length - 3} more` : '';
    const subjText = el('span', null, first ? first + more : '—');
    if (list.length) subjText.title = list.join(', ');
    const levels = [
      app.math_grades && `Math ${grades(app.math_grades)}`,
      app.reading_grades && `Reading ${grades(app.reading_grades)}`,
    ].filter(Boolean).join(' · ');
    subjects.append(subjText);
    if (levels) subjects.append(el('span', 'lead-app-muted', levels));

    tr.append(
      cell('Name', who),
      cell('Applied', when),
      cell('Subjects', subjects),
      cell('Hours/week', hours(app.hours_per_week)),
      cell('Drive', drive(app.drive_time)),
      cell('Resume', resumeLink(app)),
      cell('Status', statusSelect(app)),
    );
    tr.dataset.search = [name(app), app.email, app.phone, (app.phone || '').replace(/\D/g, ''), ...(app.subjects || [])]
      .join(' ').toLowerCase();
    return tr;
  }

  function renderRows() {
    const q = searchEl.value.trim().toLowerCase();
    rowsEl.replaceChildren();
    const shown = apps.filter((a) => picked.size === 0 || picked.has(a.status)).map(row)
      .filter((tr) => !q || tr.dataset.search.includes(q));
    rowsEl.append(...shown);

    tableEl.hidden = shown.length === 0;
    emptyEl.hidden = shown.length > 0;
    emptyEl.textContent = apps.length === 0 ? 'No applications yet.' : 'No applicants match.';
    countEl.textContent = shown.length === apps.length
      ? `${apps.length} total`
      : `${shown.length} of ${apps.length}`;
  }

  searchEl.addEventListener('input', renderRows);
  renderStats();
  renderFilters();
  renderRows();
})();
