// Inquiries: families who sent the "Get Started" form (Home, Book, How It
// Works; migration 023). Works like Applications: totals, search, a status
// filter, click a column heading to sort, click a row to open everything they
// sent with shared notes (save on their own). Opening one, or pointing at it,
// marks it seen for you; seen rows grey a little, like read mail.
// Each row has a Call button; Edit swaps it for a delete button (asks first).
// It's a free consultation: we never call it an "assessment".
(async () => {
  'use strict';

  const { client } = await window.M2L_APP.start('inquiries');

  // Order = the order in the status dropdown. Colors live in leadership.css.
  const STATUSES = ['New', 'Called', 'Became client', 'Not a fit'];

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

  window.M2L_APP.skeleton(rowsEl, { rows: 5, cols: tableEl.querySelectorAll('thead th').length });

  // ---------- Load ----------
  const loadAll = () => client
    .from('inquiries')
    .select('id, created_at, first_name, last_name, email, phone, address, message, page, status, notes')
    .order('created_at', { ascending: false });
  const loadSeen = () => client.from('inquiry_views').select('inquiry_id');

  // Which inquiries already became a client on the Clients page (inquiry id → client id)
  const asClient = new Map();
  const loadClientLinks = async () => {
    const { data: rows, error: e } = await client.from('clients').select('id, inquiry_id').not('inquiry_id', 'is', null);
    if (e) return;
    asClient.clear();
    rows.forEach((r) => asClient.set(r.inquiry_id, r.id));
  };
  const [{ data, error }, { data: seenRows, error: seenError }] = await Promise.all([loadAll(), loadSeen(), loadClientLinks()]);
  if (error) {
    document.querySelectorAll('[data-stat]').forEach((n) => { n.textContent = '–'; });
    rowsEl.replaceChildren();
    tableEl.hidden = true;
    emptyEl.textContent = error.code === '42P01' || error.code === 'PGRST205'
      ? 'Run migration 023 in Supabase to turn this on.'
      : 'Couldn’t load inquiries. Refresh the page to try again.';
    emptyEl.hidden = false;
    return;
  }

  const list = data;
  const picked = new Set(); // statuses ticked in the Filter menu; none = everyone
  const canMarkSeen = !seenError;
  const seen = new Set((seenRows || []).map((r) => r.inquiry_id));
  const openIds = new Set(); // rows open right now (kept when sorting or filtering)

  // ---------- Formatting (Eastern Time) ----------
  const ET = 'America/New_York';
  const DAY = new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'short', day: 'numeric' });
  const DAY_YEAR = new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'short', day: 'numeric', year: 'numeric' });
  const ET_TIME = new Intl.DateTimeFormat('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' });
  const FULL = new Intl.DateTimeFormat('en-US', { timeZone: ET, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: ET }).format(d); // 2026-12-14
  // "Today", "Yesterday", then "Dec 15"
  const sentDay = (iso) => {
    const d = new Date(iso);
    if (dayKey(d) === dayKey(new Date())) return 'Today';
    if (dayKey(d) === dayKey(new Date(Date.now() - 864e5))) return 'Yesterday';
    const sameYear = new Intl.DateTimeFormat('en-US', { timeZone: ET, year: 'numeric' });
    return (sameYear.format(d) === sameYear.format(new Date()) ? DAY : DAY_YEAR).format(d);
  };
  const name = (q) => `${q.first_name} ${q.last_name}`.trim();
  const firstName = (q) => (q.first_name || '').trim() || name(q);
  const phoneText = (p) => {
    const d = String(p || '').replace(/\D/g, '');
    return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : p;
  };
  const telHref = (p) => `tel:${String(p || '').replace(/[^\d+]/g, '')}`;
  const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);
  // Which page the form was on ("/book" → "Book")
  const PAGES = { '/': 'Home', '/index.html': 'Home', '/book': 'Book', '/book.html': 'Book', '/how-it-works': 'How It Works', '/how-it-works.html': 'How It Works' };
  const pageText = (p) => (p ? PAGES[p] || p : null);

  // ---------- Totals ----------
  function renderStats() {
    const count = (s) => list.filter((q) => q.status === s).length;
    const total = list.length;
    const clients = count('Became client');
    const { countUp } = window.M2L_APP;
    const set = (key, n) => countUp(document.querySelector(`[data-stat="${key}"]`), n);
    set('total', total);
    set('new', count('New'));
    set('called', count('Called'));
    set('clients', clients);
    const weekAgo = Date.now() - 7 * 864e5;
    const thisWeek = list.filter((q) => new Date(q.created_at).getTime() > weekAgo).length;
    document.querySelector('[data-stat-sub="total"]').textContent = `${thisWeek} in the last 7 days`;
    countUp(document.querySelector('[data-stat-sub="clients"]'), pct(clients, total), (n) => `${n}% of inquiries`);
  }

  // ---------- Filter button: a menu of statuses to tick ----------
  function renderFilters() {
    const counts = {};
    list.forEach((q) => { counts[q.status] = (counts[q.status] || 0) + 1; });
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
  function statusSelect(q) {
    const select = el('select', 'lead-status-pick');
    select.dataset.dropdownDots = ''; // round color dot on each status
    select.setAttribute('aria-label', `Status for ${name(q)}`);
    const options = STATUSES.includes(q.status) ? STATUSES : [q.status, ...STATUSES];
    options.forEach((s) => {
      const opt = el('option', null, s);
      opt.value = s;
      opt.selected = s === q.status;
      select.append(opt);
    });
    const dd = window.M2L_DROPDOWN.enhance(select); // the site's dropdown (js/dropdown.js)
    select.addEventListener('change', async () => {
      const before = q.status;
      const next = select.value;
      q.status = next;
      select.disabled = true;
      const { error: saveError } = await client.from('inquiries').update({ status: next }).eq('id', q.id);
      select.disabled = false;
      if (saveError) {
        q.status = before;
        select.value = before;
        dd.sync();
        window.alert('Couldn’t save the new status. Please try again.');
        return;
      }
      renderStats();
      renderFilters();
      clientLink(q); // "Became client" shows Add as client in the open row
    });
    return dd.wrap;
  }

  function cell(label, ...children) {
    const td = el('td');
    td.dataset.label = label;
    td.append(...children);
    return td;
  }

  function row(q) {
    const tr = el('tr', 'lead-app-row');
    tr.classList.toggle('is-seen', seen.has(q.id));
    // Not opened yet: an orange bar down its left edge (CSS). Pointing at it marks it seen.
    if (canMarkSeen && !seen.has(q.id)) {
      tr.classList.add('is-unread');
      tr.addEventListener('mouseenter', () => { tr.classList.add('is-seen'); markSeen(q); }, { once: true });
    }

    // The name is the open/close button; clicking anywhere on the row that
    // isn't a button, link or the status dropdown does the same
    const who = el('div', 'lead-app-who');
    const nameEl = el('button', 'lead-app-name', name(q));
    nameEl.type = 'button';
    nameEl.insertAdjacentHTML('beforeend', '<svg class="icon lead-app-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
    nameEl.setAttribute('aria-expanded', 'false');
    if (canMarkSeen) who.append(el('span', 'sr-only lead-unread-text', 'Not opened yet. '));
    who.append(nameEl, el('span', 'lead-app-email', q.email));
    tr.addEventListener('click', (e) => {
      const hit = e.target.closest('button, a, input, select, .dd');
      if (hit && hit !== nameEl) return;
      if (String(window.getSelection()).trim()) return; // they were selecting text to copy
      toggle(q, tr);
    });

    // Sent: the day, and the time under it in gray (like Applications)
    const when = el('time', 'lead-app-when');
    when.append(el('span', null, sentDay(q.created_at)), el('span', 'lead-app-muted', ET_TIME.format(new Date(q.created_at))));
    when.dateTime = q.created_at;
    when.title = FULL.format(new Date(q.created_at));

    const message = el('span', 'lead-inq-msg', q.message || '—');
    if (q.message) message.title = q.message;

    tr.append(
      cell('Name', who),
      cell('Sent', when),
      cell('Phone', phoneText(q.phone) || '—'),
      cell('Address', el('span', 'lead-inq-addr', q.address || '—')),
      cell('Message', message),
      cell('Status', statusSelect(q)),
      cell('Actions', rowActions(q)),
    );
    tr.dataset.id = q.id; // a notification's link opens this row
    tr.dataset.search = [name(q), q.email, q.phone, (q.phone || '').replace(/\D/g, ''), q.address, q.message, q.notes]
      .filter(Boolean).join(' ').toLowerCase();
    return tr;
  }

  // ---------- Open a row: everything they sent, right under it ----------
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function toggle(q, tr) {
    const btn = tr.querySelector('.lead-app-name');
    const open = tr.nextElementSibling && tr.nextElementSibling.classList.contains('lead-app-detail')
      ? tr.nextElementSibling : null;
    if (open && open.classList.contains('is-open')) {
      if (unsavedNotes.has(q.id)) unsavedNotes.get(q.id)(); // closing right after typing
      openIds.delete(q.id);
      tr.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
      open.classList.remove('is-open');
      if (reduceMotion.matches) open.remove();
      else {
        open.addEventListener('transitionend', () => open.remove(), { once: true });
        setTimeout(() => open.remove(), 500); // in case the slide never runs
      }
      tr.classList.toggle('is-seen', seen.has(q.id));
      return;
    }
    if (open) open.remove(); // was still closing
    openIds.add(q.id);
    tr.classList.add('is-open');
    if (canMarkSeen) tr.classList.add('is-seen');
    btn.setAttribute('aria-expanded', 'true');
    const panel = detail(q, tr);
    tr.after(panel);
    panel.getBoundingClientRect(); // start closed, so it slides open
    panel.classList.add('is-open');
    markSeen(q);
  }

  async function markSeen(q) {
    if (!canMarkSeen || seen.has(q.id)) return;
    seen.add(q.id);
    const { error: markError } = await client.from('inquiry_views').insert({ inquiry_id: q.id });
    if (markError && markError.code !== '23505') seen.delete(q.id); // 23505: already marked
  }

  // ---------- Notes: one shared box per family, saves on its own ----------
  const NOTES_DELAY = 800; // save this long after the last key
  const unsavedNotes = new Map(); // inquiry id → save now
  function notesBox(q) {
    const wrap = el('section', 'lead-app-sec lead-app-notes');
    const head = el('div', 'lead-app-notes-head');
    const label = el('label', 'lead-app-sec-title', 'Notes');
    label.htmlFor = `notes-${q.id}`;
    const state = el('span', 'lead-app-notes-state');
    state.setAttribute('aria-live', 'polite');
    head.append(label, state);

    const box = el('textarea', 'lead-app-notes-box');
    box.id = label.htmlFor;
    box.rows = 3;
    box.maxLength = 4000;
    box.placeholder = 'For the whole team: when you called, what their child needs…';
    box.value = q.draft != null ? q.draft : (q.notes || ''); // what they typed survives a redraw

    let timer = null;
    let queue = Promise.resolve(); // one save at a time, in order
    const save = () => {
      clearTimeout(timer);
      unsavedNotes.delete(q.id);
      queue = queue.then(async () => {
        const text = box.value.trim() ? box.value : null;
        if (text === (q.notes || null)) return;
        state.textContent = 'Saving…';
        state.classList.remove('is-error');
        const { error: saveError } = await client.from('inquiries').update({ notes: text }).eq('id', q.id);
        if (saveError) {
          state.textContent = 'Couldn’t save. It tries again when you click outside the box.';
          state.classList.add('is-error');
          return;
        }
        q.notes = text;
        if (q.draft === box.value) q.draft = null; // nothing newer typed meanwhile
        state.textContent = 'Saved';
      });
      return queue;
    };
    box.addEventListener('input', () => {
      q.draft = box.value;
      clearTimeout(timer);
      state.textContent = '';
      unsavedNotes.set(q.id, save);
      timer = setTimeout(save, NOTES_DELAY);
    });
    box.addEventListener('blur', save);

    wrap.append(head, box);
    return wrap;
  }
  window.addEventListener('pagehide', () => unsavedNotes.forEach((save) => save()));

  function detail(q, rowEl) {
    const tr = el('tr', 'lead-app-detail');
    const td = el('td');
    td.colSpan = [...tableEl.querySelectorAll('thead th')].filter((th) => getComputedStyle(th).display !== 'none').length;
    const slide = el('div', 'lead-app-slide');
    const more = el('div', 'lead-app-more lead-inq-more');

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
    const link = (href, text, external) => {
      const a = el('a', null, text);
      a.href = href;
      if (external) { a.target = '_blank'; a.rel = 'noopener'; }
      return a;
    };

    const msg = section('Message');
    msg.classList.add('lead-inq-message');
    msg.append(q.message ? el('p', 'lead-inq-message-text', q.message) : el('p', 'lead-app-muted', 'No message.'));

    more.append(
      section('Contact', facts([
        ['Phone', q.phone ? link(telHref(q.phone), phoneText(q.phone)) : null],
        ['Email', link(`mailto:${q.email}`, q.email)],
        ['Address', q.address ? link(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q.address)}`, q.address, true) : null],
        ['Sent', FULL.format(new Date(q.created_at))],
        ['From page', pageText(q.page)],
      ])),
      msg,
      notesBox(q),
    );

    // A plain Close button at the end, so nobody has to know the row itself closes it
    const foot = el('div', 'lead-app-foot');
    const close = el('button', 'lead-resume lead-app-close');
    close.type = 'button';
    close.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>';
    close.append('Close');
    close.setAttribute('aria-label', `Close ${name(q)}’s details`);
    close.addEventListener('click', () => {
      toggle(q, rowEl);
      if (rowEl.getBoundingClientRect().top < 0) rowEl.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      rowEl.querySelector('.lead-app-name').focus({ preventScroll: true });
    });
    const holder = el('span', 'lead-inq-client');
    holder.dataset.clientLink = q.id;
    foot.append(holder, close);
    more.append(foot);
    clientLink(q, holder);

    slide.append(more);
    td.append(slide);
    tr.append(td);
    return tr;
  }

  // "Became client": Add as client (the Clients form, filled in from this
  // inquiry), or Open client once they've been added
  function clientLink(q, holder = rowsEl.querySelector(`[data-client-link="${CSS.escape(q.id)}"]`)) {
    if (!holder) return;
    holder.replaceChildren();
    if (q.status !== 'Became client') return;
    const done = asClient.get(q.id);
    const a = el('a', 'lead-resume');
    a.href = done ? `/leadership/clients?open=${done}` : `/leadership/clients?add=${q.id}`;
    a.innerHTML = done
      ? '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'
      : '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
    a.append(done ? 'Open client' : 'Add as client');
    holder.append(a);
  }

  // ---------- Row buttons: call, delete ----------
  function rowActions(q) {
    const wrap = el('div', 'lead-row-actions');
    // "Call" opens the phone app (on a computer, whatever handles phone links)
    const call = el('a', 'lead-resume lead-row-invite');
    call.href = telHref(q.phone);
    call.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>';
    call.append('Call');
    call.dataset.tip = phoneText(q.phone);
    call.setAttribute('aria-label', `Call ${name(q)} at ${phoneText(q.phone)}`);

    const del = el('button', 'lead-row-btn lead-row-delete');
    del.type = 'button';
    del.setAttribute('aria-label', `Delete ${name(q)}’s inquiry`);
    del.dataset.tip = 'Delete';
    del.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
    del.addEventListener('click', () => askDelete(q));

    wrap.append(call, del);
    return wrap;
  }

  // ---------- Edit mode: each row's Call button becomes a delete button ----------
  const editBtn = document.querySelector('[data-edit-btn]');
  const sectionEl = document.querySelector('.lead-apps');
  editBtn.addEventListener('click', () => {
    const on = !sectionEl.classList.contains('is-editing');
    sectionEl.classList.toggle('is-editing', on);
    editBtn.setAttribute('aria-pressed', String(on));
    document.querySelector('[data-edit-label]').textContent = on ? 'Done' : 'Edit';
  });

  // ---------- Delete (asks first, in a popup) ----------
  const dialog = document.querySelector('[data-delete-dialog]');
  const dialogTitle = document.querySelector('[data-delete-title]');
  const dialogError = document.querySelector('[data-delete-error]');
  const confirmBtn = document.querySelector('[data-delete-confirm]');
  const cancelBtn = document.querySelector('[data-delete-cancel]');
  let deleting = null;
  let busy = false;

  function askDelete(q) {
    deleting = q;
    dialogTitle.textContent = `Delete ${firstName(q)}’s inquiry?`;
    dialogError.textContent = '';
    dialog.showModal();
    cancelBtn.focus(); // the safe choice is the default
  }
  const closeDialog = () => { if (!busy) dialog.close(); };
  cancelBtn.addEventListener('click', closeDialog);
  dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); }); // Escape
  dialog.addEventListener('click', (e) => { if (e.target === dialog) closeDialog(); }); // click outside the box

  confirmBtn.addEventListener('click', async () => {
    if (!deleting || busy) return;
    const q = deleting;
    busy = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    confirmBtn.textContent = 'Deleting…';
    dialogError.textContent = '';
    const { data: gone, error: delError } = await client.from('inquiries').delete().eq('id', q.id).select('id');
    busy = false;
    confirmBtn.disabled = false;
    cancelBtn.disabled = false;
    confirmBtn.textContent = 'Delete';
    if (delError || !gone || !gone.length) {
      dialogError.textContent = 'Couldn’t delete it. Please try again.';
      return;
    }
    const at = list.findIndex((x) => x.id === q.id);
    if (at !== -1) list.splice(at, 1);
    dialog.close();
    renderStats();
    renderFilters();
    renderRows();
  });

  // ---------- Sorting: click a column heading; click again to flip ----------
  const SORTS = {
    name: { first: 'asc', value: (q) => name(q).toLowerCase() },
    sent: { first: 'desc', value: (q) => new Date(q.created_at).getTime() },
    status: { first: 'asc', value: (q) => (STATUSES.includes(q.status) ? STATUSES.indexOf(q.status) : STATUSES.length) },
  };
  let sortKey = 'sent';
  let sortDir = 'desc'; // newest first

  function sorted(items) {
    const { value } = SORTS[sortKey];
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...items].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va < vb) return -dir;
      if (va > vb) return dir;
      return new Date(b.created_at) - new Date(a.created_at); // ties: newest first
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
    const shown = sorted(list.filter((q) => picked.size === 0 || picked.has(q.status)))
      .map((q) => [q, row(q)])
      .filter(([, tr]) => !text || tr.dataset.search.includes(text));
    shown.forEach(([q, tr]) => {
      rowsEl.append(tr);
      if (!openIds.has(q.id)) return;
      // Was open before sorting / filtering: stays open (no slide this time)
      const panel = detail(q, tr);
      panel.classList.add('is-open');
      tr.classList.add('is-open');
      tr.querySelector('.lead-app-name').setAttribute('aria-expanded', 'true');
      rowsEl.append(panel);
    });
    tableEl.hidden = shown.length === 0;
    emptyEl.hidden = shown.length > 0;
    emptyEl.textContent = list.length === 0
      ? 'No inquiries yet. They show up here as soon as a family sends the Get Started form.'
      : 'No families match.';
    countEl.textContent = shown.length === list.length ? `${list.length} total` : `${shown.length} of ${list.length}`;
  }

  searchEl.addEventListener('input', renderRows);
  renderStats();
  renderFilters();
  renderRows();

  // ---------- Opened from a notification: /leadership/inquiries?open=ID ----------
  // That family's row opens (and counts as seen), even if a search or filter would hide it
  (function openFromLink() {
    const id = new URLSearchParams(location.search).get('open');
    if (!id) return;
    history.replaceState(null, '', location.pathname); // only once, not on every refresh
    const q = list.find((x) => x.id === id);
    if (!q) return;
    searchEl.value = '';
    if (picked.size && !picked.has(q.status)) { picked.clear(); renderFilters(); }
    renderRows();
    const tr = rowsEl.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
    if (!tr) return;
    if (!tr.classList.contains('is-open')) toggle(q, tr);
    // Jump there now, and again once the details have slid open (before that
    // the page may be too short to bring the row to the top)
    const jump = () => tr.scrollIntoView({ block: 'start', behavior: 'instant' });
    jump();
    const panel = tr.nextElementSibling;
    let done = false;
    const after = () => { if (!done) { done = true; jump(); } };
    if (panel) panel.addEventListener('transitionend', after, { once: true });
    setTimeout(after, 700); // in case the slide never runs
  })();

  // ---------- Live updates (no refreshing needed) ----------
  // A new inquiry makes a notification, and app.js tells this page to reload
  // the list. Open rows stay open and notes being typed are kept. While you're
  // typing in a row or have its status menu open, the redraw waits.
  async function refresh() {
    const [fresh, views] = await Promise.all([loadAll(), canMarkSeen ? loadSeen() : Promise.resolve({ data: [] }), loadClientLinks()]);
    if (fresh.error) return; // try again next time
    const old = new Map(list.map((q) => [q.id, q]));
    list.splice(0, list.length, ...fresh.data.map((r) => {
      const q = old.get(r.id);
      if (!q) return r;
      const typing = q.draft != null;
      const notes = q.notes;
      Object.assign(q, r); // same object, so an open dialog still points at it
      if (typing) q.notes = notes;
      return q;
    }));
    (views.data || []).forEach((v) => seen.add(v.inquiry_id));
    redraw();
  }

  let redrawLater = false;
  function userBusy() {
    const a = document.activeElement;
    if (a && rowsEl.contains(a) && a.matches('textarea, input')) return true;
    return !!rowsEl.querySelector('.dd.is-open');
  }
  function redraw() {
    if (userBusy()) { redrawLater = true; return; }
    redrawLater = false;
    const focused = document.activeElement && document.activeElement.closest && document.activeElement.closest('.lead-app-name');
    const focusName = focused ? focused.textContent : null;
    renderStats();
    renderFilters();
    renderRows();
    if (focusName) {
      const again = [...rowsEl.querySelectorAll('.lead-app-name')].find((b) => b.textContent === focusName);
      if (again) again.focus({ preventScroll: true });
    }
  }
  const catchUp = () => setTimeout(() => { if (redrawLater && !userBusy()) redraw(); }, 0);
  document.addEventListener('focusout', catchUp);
  document.addEventListener('click', catchUp);
  window.M2L_APP.onActivity(refresh);
})();
