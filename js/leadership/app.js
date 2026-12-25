// Signed-in leadership pages: checks the leader, then draws the sidebar.
// Usage in a page script:  const { leader } = await M2L_APP.start('map');
(() => {
  'use strict';

  const { configured, PATHS, getSession, getLeader, signOut, client } = window.M2L;

  const ICONS = {
    home: '<rect x="3" y="3" width="7.5" height="9" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="5" rx="1.5"/><rect x="13.5" y="11" width="7.5" height="10" rx="1.5"/><rect x="3" y="15" width="7.5" height="6" rx="1.5"/>',
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
    applications: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    notifications: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    appointments: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
    inquiries: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    tutors: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="m16 11 2 2 4-4"/>',
    clients: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 3.5a4 4 0 0 1 0 9M22 21a7 7 0 0 0-4.5-6.5"/>',
    collapse: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 10l-2 2 2 2"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    signout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  };
  const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

  // Ordered by how often they're used: overview, then running the business
  // day to day, then what's coming in (new families, then hiring)
  const NAV = [
    { id: 'home', label: 'Dashboard', href: '/leadership/' },
    { id: 'notifications', label: 'Notifications', href: '/leadership/notifications', badge: true },
    // The website's own lists (migration 026; the Google Sheet before that)
    { id: 'clients', label: 'Clients', href: '/leadership/clients' },
    // Tutors, with the Tutor Map right under it (each tutor's profile opens from the list)
    { id: 'tutors', label: 'Tutors', href: '/leadership/tutors', children: [
      { id: 'map', label: 'Tutor Map', href: '/leadership/map' },
    ] },
    // Families from the "Get Started" form (migration 023)
    { id: 'inquiries', label: 'Inquiries', href: '/leadership/inquiries' },
    { id: 'applications', label: 'Applications', href: '/leadership/applications' },
    { id: 'appointments', label: 'Interviews', href: '/leadership/appointments' },
  ];

  // ---------- The team and each leader's color ----------
  // leaders.color (migration 010) is used everywhere: profile pictures,
  // Everyone's times, Upcoming interviews. Leaders without one get a free
  // color in name order. Gold is light, so it gets dark text.
  const PALETTE = {
    gold: ['var(--yellow)', 'var(--ink)'],
    orange: ['var(--orange)', '#fff'],
    blue: ['var(--chart-blue)', '#fff'],
    brown: ['#8B5A2B', '#fff'],
    purple: ['#8A4FBF', '#fff'],
    teal: ['#1C8C8C', '#fff'],
    red: ['var(--error)', '#fff'],
    gray: ['var(--muted)', '#fff'],
    burgundy: ['#800020', '#fff'],
  };
  // Team lists go by name, with test accounts ("Tester") last
  const isTest = (name) => /^test/i.test(name || '');
  const byName = (a, b) => isTest(a) - isTest(b) || (a || '').localeCompare(b || '');

  let teamPromise = null;
  let teamNow = null; // the loaded team, once it's here
  // Loaded once per page: names, colors and a few helpers
  function team() {
    if (teamPromise) return teamPromise;
    teamPromise = (async () => {
      let { data: rows, error } = await client.from('leaders').select('user_id, full_name, color');
      if (error && error.code === '42703') ({ data: rows } = await client.from('leaders').select('user_id, full_name')); // before migration 010
      rows = rows || [];
      const names = new Map(rows.map((l) => [l.user_id, l.full_name]));
      const colors = new Map(); // leader id → [color, text color]
      rows.forEach((l) => { if (PALETTE[l.color]) colors.set(l.user_id, PALETTE[l.color]); });
      const spare = Object.keys(PALETTE).filter((k) => ![...colors.values()].includes(PALETTE[k]));
      rows
        .filter((l) => !colors.has(l.user_id))
        .sort((a, b) => a.full_name.localeCompare(b.full_name))
        .forEach((l, i) => colors.set(l.user_id, PALETTE[spare[i % spare.length] || 'gray']));
      const colorOf = (id) => (colors.get(id) || PALETTE.gray)[0];
      const inkOf = (id) => (colors.get(id) || PALETTE.gray)[1];
      teamNow = {
        names,
        firstName: (id) => (names.get(id) || 'Leader').split(' ')[0],
        colorOf,
        // paint something in a leader's color (CSS reads --c and --ci)
        tint: (node, id) => { node.style.setProperty('--c', colorOf(id)); node.style.setProperty('--ci', inkOf(id)); },
        // everyone except me, by name
        others: (me) => [...colors.keys()].filter((id) => id !== me && names.has(id))
          .sort((a, b) => byName(names.get(a), names.get(b))),
      };
      return teamNow;
    })();
    return teamPromise;
  }

  // Letter avatar (like Google's): first letter of the name, in the
  // leader's color (pass their id); brand orange if there's no id
  function avatar(name, id) {
    const text = String(name || '?').trim();
    const el = document.createElement('span');
    el.className = 'lead-avatar';
    el.setAttribute('aria-hidden', 'true');
    el.textContent = (text[0] || '?').toUpperCase();
    if (id) {
      if (teamNow) teamNow.tint(el, id);
      else team().then((t) => t.tint(el, id), () => {});
    }
    return el;
  }

  // ---------- Skeletons ----------
  // Gray shapes where content is still loading. CSS keeps them invisible for
  // the first 0.15s, so a quick load never flashes them, and nothing ever
  // waits on purpose. The page draws its real content over them as soon as
  // it has it, and that content fades in once.
  const bar = (cls, width) => {
    const b = document.createElement('i');
    b.className = cls ? `lead-skel ${cls}` : 'lead-skel';
    if (width) b.style.width = width;
    return b;
  };
  // rows of shapes in a list (li), table body (tr, one bar per column) or box
  // lead: 'circle' (avatar or icon) or 'box' (date box) before the lines
  function skeleton(host, { rows = 3, lead = '', lines = 2, cls = '', cols = 0 } = {}) {
    if (!host) return;
    const tag = { UL: 'li', OL: 'li', TBODY: 'tr' }[host.tagName] || 'div';
    const widths = ['62%', '48%', '55%', '40%'];
    const items = [];
    for (let i = 0; i < rows; i++) {
      const item = document.createElement(tag);
      item.className = `lead-skel-item ${cls}`.trim();
      item.setAttribute('aria-hidden', 'true');
      if (tag === 'tr') {
        for (let c = 0; c < cols; c++) {
          const td = document.createElement('td');
          td.append(bar('', c === 0 ? '7.5rem' : '65%'));
          item.append(td);
        }
      } else {
        if (lead) item.append(bar(`lead-skel--${lead}`));
        const text = document.createElement('span');
        text.className = 'lead-skel-lines';
        for (let l = 0; l < lines; l++) text.append(bar('', l === 0 ? widths[i % widths.length] : '30%'));
        item.append(text);
      }
      items.push(item);
    }
    host.replaceChildren(...items);
    reveal(host);
  }
  // Once the page replaces a box's shapes with real content, fade it in (once)
  function reveal(host) {
    if (host.hasAttribute('aria-busy')) return;
    host.setAttribute('aria-busy', 'true');
    const done = new MutationObserver(() => {
      if (host.querySelector(':scope > .lead-skel-item, :scope > .lead-skel')) return;
      done.disconnect();
      host.removeAttribute('aria-busy');
      host.classList.add('lead-in');
      setTimeout(() => host.classList.remove('lead-in'), 400);
    });
    done.observe(host, { childList: true });
  }

  const STORE = 'm2l-sidebar';
  const root = document.documentElement;
  const mobile = window.matchMedia('(max-width: 900px)');
  // In between phone and full width, the sidebar shrinks to icons on its own
  // (more room for the page). Clicking can still open it for a moment, but
  // only a choice made at full width is remembered.
  const medium = window.matchMedia('(min-width: 901px) and (max-width: 1200px)');
  const saved = () => { try { return localStorage.getItem(STORE); } catch { return null; } };

  function buildSidebar(page, leader) {
    // One sidebar link (the page under Tutors gets the smaller, indented look)
    const navLink = (item, extra = '') => {
      const here = item.id === page;
      return `<a class="lead-nav-item${extra ? ` ${extra}` : ''}${here ? ' is-active' : ''}" href="${item.href}" data-tip="${item.label}" data-tip-side="right"${here ? ' aria-current="page"' : ''}>${icon(item.id)}<span class="lead-nav-label">${item.label}</span>${item.badge ? '<span class="lead-nav-badge" data-nav-badge hidden></span>' : ''}</a>`;
    };
    const side = document.createElement('aside');
    side.className = 'lead-side';
    side.id = 'lead-side';
    side.innerHTML = `
      <div class="lead-side-top">
        <a class="logo lead-side-logo" href="/leadership/" aria-label="Leadership dashboard">
          <img class="logo-mark" src="/assets/images/logo-icon.png" alt="" width="200" height="255">
          <img class="logo-word" src="/assets/images/logo-wordmark.png" alt="" width="1376" height="155">
        </a>
        <button type="button" class="lead-side-toggle" data-side-toggle aria-controls="lead-side">${icon('collapse')}</button>
      </div>
      <nav class="lead-nav" aria-label="Leadership">
        <ul>
          ${NAV.map((item) => `<li>${navLink(item)}${item.children ? `<ul class="lead-nav-sub">${item.children.map((sub) => `<li>${navLink(sub, 'lead-nav-subitem')}</li>`).join('')}</ul>` : ''}</li>`).join('')}
        </ul>
      </nav>
      <div class="lead-side-user">
        <a class="lead-nav-item lead-signout${page === 'account' ? ' is-active' : ''}" href="/leadership/account" data-tip="Account" data-tip-side="right"${page === 'account' ? ' aria-current="page"' : ''}>${icon('account')}<span class="lead-nav-label">Account</span></a>
        <button type="button" class="lead-nav-item lead-signout" data-signout data-tip="Sign out" data-tip-side="right">${icon('signout')}<span class="lead-nav-label">Sign out</span></button>
        <div class="lead-profile">
          <span class="lead-profile-text">
            <span class="lead-profile-name" data-user-name></span>
            <span class="lead-profile-role" data-user-role></span>
          </span>
        </div>
      </div>`;
    const profile = side.querySelector('.lead-profile');
    profile.prepend(avatar(leader.full_name || leader.email, leader.user_id));
    profile.dataset.tip = leader.role ? `${leader.full_name}\n${leader.role}` : leader.full_name;
    profile.dataset.tipSide = 'right';
    side.querySelector('[data-user-name]').textContent = leader.full_name;
    const role = side.querySelector('[data-user-role]');
    if (leader.role) role.textContent = leader.role; else role.remove();
    side.querySelector('[data-signout]').addEventListener('click', signOut);
    return side;
  }

  // Phones: a top bar with a menu button opens the sidebar as a drawer
  function buildTopbar() {
    const bar = document.createElement('header');
    bar.className = 'lead-topbar';
    bar.innerHTML = `
      <button type="button" class="lead-side-toggle" data-side-open aria-controls="lead-side" aria-label="Open menu">${icon('menu')}</button>
      <a class="logo" href="/leadership/" aria-label="Leadership dashboard">
        <img class="logo-mark" src="/assets/images/logo-icon.png" alt="" width="200" height="255">
        <img class="logo-word" src="/assets/images/logo-wordmark.png" alt="" width="1376" height="155">
      </a>`;
    return bar;
  }

  function wireToggle(side) {
    const toggle = side.querySelector('[data-side-toggle]');
    const opener = document.querySelector('[data-side-open]');
    const scrim = document.querySelector('.lead-scrim');

    const label = () => {
      if (mobile.matches) {
        toggle.setAttribute('aria-label', 'Close menu');
        toggle.setAttribute('aria-expanded', String(root.classList.contains('side-open')));
      } else {
        const collapsed = root.classList.contains('side-collapsed');
        toggle.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.dataset.tip = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
        toggle.dataset.tipSide = 'right';
      }
    };
    const setOpen = (open) => {
      root.classList.toggle('side-open', open);
      if (opener) opener.setAttribute('aria-expanded', String(open));
      label();
    };

    toggle.addEventListener('click', () => {
      if (mobile.matches) return setOpen(false);
      const collapsed = root.classList.toggle('side-collapsed');
      if (!medium.matches) {
        try { localStorage.setItem(STORE, collapsed ? 'collapsed' : 'open'); } catch { /* fine */ }
      }
      label();
      window.dispatchEvent(new Event('m2l:layout')); // lets the map resize
    });
    if (medium.matches) root.classList.add('side-collapsed'); // (each page's <head> also does this before drawing)
    // Window resized into or out of the in-between width
    medium.addEventListener('change', () => {
      root.classList.toggle('side-collapsed', medium.matches || saved() === 'collapsed');
      label();
      window.dispatchEvent(new Event('m2l:layout'));
    });
    if (opener) opener.addEventListener('click', () => setOpen(true));
    if (scrim) scrim.addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && root.classList.contains('side-open')) setOpen(false);
    });
    mobile.addEventListener('change', () => { setOpen(false); label(); });
    label();
  }

  async function start(page) {
    const loading = document.querySelector('[data-loading]');
    const fail = (text) => { if (loading) loading.textContent = text; };

    if (!configured) { fail('The leadership area isn’t connected to Supabase yet.'); return new Promise(() => {}); }

    const session = await getSession();
    if (!session) { location.replace(PATHS.login); return new Promise(() => {}); }

    const teamReady = team().catch(() => null); // loads alongside, so the profile picture has its color right away
    let leader;
    try {
      leader = await getLeader(session);
    } catch {
      fail('Couldn’t load your account. Refresh the page to try again.');
      return new Promise(() => {});
    }
    if (!leader) { await signOut(); return new Promise(() => {}); }
    await teamReady;

    client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') location.replace(PATHS.login);
    });

    const scrim = document.createElement('div');
    scrim.className = 'lead-scrim';
    const side = buildSidebar(page, leader);
    document.body.prepend(buildTopbar(), side, scrim);
    wireToggle(side);

    // Shapes written into the page itself (numbers, graph, week view) fade
    // out the same way when the page fills them in
    document.querySelectorAll('[data-app] .lead-skel').forEach((s) => { if (s.parentElement) reveal(s.parentElement); });
    if (loading) loading.hidden = true;
    document.querySelector('[data-app]').hidden = false;
    me = leader.user_id;
    onPage = page;
    if (page !== 'notifications') refreshNotifications();
    watchActivity();
    return { leader, session, client };
  }

  // ---------- Live updates (no refreshing needed) ----------
  // Every 20 seconds while the tab is showing, and straight away when you come
  // back to it, looks at the newest event. When something new has happened,
  // the badge recounts and anything a page asked for (onActivity) redraws.
  const ACTIVITY_EVERY = 20000;
  const activityListeners = [];
  const onActivity = (fn) => activityListeners.push(fn);
  let onPage = '';
  let newestId; // undefined until the first look
  let checking = false;
  async function checkActivity() {
    if (checking || document.hidden || !me) return;
    checking = true;
    try {
      const { data, error } = await client
        .from('activity')
        .select('id')
        .order('created_at', { ascending: false })
        .limit(1);
      if (error) return;
      const newest = data[0] ? data[0].id : null;
      if (newestId === undefined) { newestId = newest; return; }
      if (newest === newestId) return;
      newestId = newest;
      if (onPage !== 'notifications') await refreshNotifications();
      for (const fn of activityListeners) {
        try { await fn(); } catch (e) { console.error(e); }
      }
    } finally {
      checking = false;
    }
  }
  function watchActivity() {
    checkActivity();
    setInterval(checkActivity, ACTIVITY_EVERY);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      // Back on the tab: the count may have changed in another tab too
      if (onPage !== 'notifications') refreshNotifications();
      checkActivity();
    });
  }

  // ---------- Unread notifications (badge on the sidebar's Notifications) ----------
  // Counts what happened since this leader last opened Notifications,
  // leaving out their own actions. Quietly shows nothing before migration 009.
  let me = null;
  async function refreshNotifications() {
    const badge = document.querySelector('[data-nav-badge]');
    if (!badge || !me) return;
    const { data: mine } = await client.from('leaders').select('notifications_seen_at').eq('user_id', me).maybeSingle();
    let q = client.from('activity').select('id', { count: 'exact', head: true }).or(`actor_id.is.null,actor_id.neq.${me}`);
    if (mine && mine.notifications_seen_at) q = q.gt('created_at', mine.notifications_seen_at);
    const { count, error } = await q;
    const n = error ? 0 : count || 0;
    badge.hidden = !n;
    badge.textContent = n > 99 ? '99+' : String(n);
    const link = badge.closest('a');
    link.dataset.tip = n ? `Notifications (${n} new)` : 'Notifications';
    link.setAttribute('aria-label', n ? `Notifications, ${n} new` : 'Notifications');
  }

  // ---------- Tooltips ----------
  // Anything with data-tip gets the site's tooltip on mouse hover or keyboard
  // focus (a title attribute is turned into data-tip, so the browser's plain
  // one never shows). "\n" starts a new line; with two or more lines the first
  // is bold. data-tip-side="right" puts it to the right (sidebar); otherwise
  // it sits above, or below when there's no room.
  const tip = document.createElement('div');
  tip.className = 'lead-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let tipFor = null;
  let tipTimer = 0;
  let tipHiddenAt = 0;
  let tipByKeyboard = false;

  function tipTarget(node) {
    const t = node && node.closest ? node.closest('[data-tip], [title]') : null;
    if (t && t.hasAttribute('title')) { t.dataset.tip = t.title; t.removeAttribute('title'); }
    return t;
  }
  function showTip(t) {
    // Sidebar items only need it when collapsed to icons (label hidden)
    const own = t.querySelector('.lead-nav-label, .lead-profile-text');
    if (own && own.offsetWidth > 0) return;
    const lines = (t.dataset.tip || '').split('\n').filter(Boolean);
    if (!lines.length) return;
    tip.replaceChildren(...lines.map((line, i) => {
      const part = document.createElement(i === 0 && lines.length > 1 ? 'strong' : 'span');
      part.textContent = line;
      return part;
    }));
    tip.hidden = false;
    const r = t.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const gap = 8;
    let side = t.dataset.tipSide === 'right' ? 'right' : 'top';
    let x;
    let y;
    if (side === 'right') {
      x = r.right + gap + 2;
      y = r.top + r.height / 2 - h / 2;
    } else {
      x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
      y = r.top - h - gap;
      if (y < 8) { side = 'bottom'; y = r.bottom + gap; }
    }
    tip.dataset.side = side;
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
    tip.style.setProperty('--ax', `${Math.round(r.left + r.width / 2 - x)}px`); // arrow points at the middle
  }
  function hideTip() {
    clearTimeout(tipTimer);
    if (!tip.hidden) tipHiddenAt = Date.now();
    tip.hidden = true;
    tipFor = null;
  }
  // Wait a moment before the first one; after that, moving to the next
  // thing (e.g. across the availability grid) updates it right away
  function queueTip(t) {
    clearTimeout(tipTimer);
    tipFor = t;
    tipByKeyboard = false;
    if (!tip.hidden || Date.now() - tipHiddenAt < 400) showTip(t);
    else tipTimer = setTimeout(() => showTip(t), 350);
  }
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const t = tipTarget(e.target);
    if (t === tipFor) return;
    if (t) queueTip(t); else hideTip();
  });
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget) hideTip(); });
  document.addEventListener('focusin', (e) => {
    const t = tipTarget(e.target);
    // the focused thing, or the box inside a grid cell
    if (t && e.target.matches(':focus-visible')) { tipFor = t; tipByKeyboard = true; showTip(t); }
  });
  document.addEventListener('focusout', () => { if (tipByKeyboard) hideTip(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
  window.addEventListener('scroll', hideTip, true);

  // Counts a number up (or down) to its new value, e.g. 0 → 42 when a page loads.
  // format turns the number into text (default 1,234). Skipped for reduced motion.
  const shown = new WeakMap(); // the number each element shows right now
  const frames = new WeakMap();
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  function countUp(el, to, format = (n) => n.toLocaleString()) {
    if (!el) return;
    const from = shown.get(el) || 0;
    shown.set(el, to);
    cancelAnimationFrame(frames.get(el));
    if (calm.matches || from === to) { el.textContent = format(to); return; }
    const ms = 900;
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      const eased = 1 - (1 - t) ** 3; // fast start, soft landing
      el.textContent = format(Math.round(from + (to - from) * eased));
      if (t < 1) frames.set(el, requestAnimationFrame(step));
    };
    frames.set(el, requestAnimationFrame(step));
  }

  // ---------- Wide tables: a sideways scroll bar that's always on screen ----------
  // Shows only when a table is wider than its box. Drag it, or click beside it.
  // Also tells the CSS how much of the table shows (--table-room), so an open row fits.
  document.querySelectorAll('.lead-table-wrap').forEach((wrap) => {
    const bar = document.createElement('div');
    bar.className = 'lead-hbar';
    bar.setAttribute('aria-hidden', 'true'); // mouse only: the keyboard already scrolls the table
    bar.hidden = true;
    bar.innerHTML = '<div class="lead-hbar-track"><div class="lead-hbar-thumb"></div></div>';
    wrap.after(bar);
    const track = bar.firstElementChild;
    const thumb = track.firstElementChild;
    const extra = () => wrap.scrollWidth - wrap.clientWidth;
    const free = () => track.clientWidth - thumb.offsetWidth; // how far the thumb can travel

    const move = () => { thumb.style.transform = `translateX(${extra() > 0 ? (wrap.scrollLeft / extra()) * free() : 0}px)`; };
    const fit = () => {
      wrap.style.setProperty('--table-room', `${wrap.clientWidth}px`);
      bar.hidden = getComputedStyle(wrap).overflowX === 'visible' || extra() < 2; // phones show cards, not a table
      if (bar.hidden) return;
      thumb.style.width = `${Math.max(48, (wrap.clientWidth / wrap.scrollWidth) * track.clientWidth)}px`;
      move();
    };
    const sizes = new ResizeObserver(fit);
    sizes.observe(wrap);
    sizes.observe(wrap.querySelector('table'));
    wrap.addEventListener('scroll', move, { passive: true });

    let grab = null; // where on the thumb it was grabbed
    const to = (x) => { wrap.scrollLeft = ((x - track.getBoundingClientRect().left - grab) / free()) * extra(); };
    track.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      const t = thumb.getBoundingClientRect();
      grab = e.target === thumb ? e.clientX - t.left : t.width / 2;
      track.setPointerCapture(e.pointerId);
      track.classList.add('is-dragging');
      to(e.clientX);
    });
    track.addEventListener('pointermove', (e) => { if (grab !== null) to(e.clientX); });
    track.addEventListener('lostpointercapture', () => { grab = null; track.classList.remove('is-dragging'); });
  });

  window.M2L_APP = { start, avatar, team, byName, skeleton, countUp, refreshNotifications, onActivity };
})();
