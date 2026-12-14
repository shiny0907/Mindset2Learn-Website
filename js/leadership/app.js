// Signed-in leadership pages: checks the leader, then draws the sidebar.
// Usage in a page script:  const { leader } = await M2L_APP.start('map');
(() => {
  'use strict';

  const { configured, PATHS, getSession, getLeader, signOut, client } = window.M2L;

  const ICONS = {
    home: '<rect x="3" y="3" width="7.5" height="9" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="5" rx="1.5"/><rect x="13.5" y="11" width="7.5" height="10" rx="1.5"/><rect x="3" y="15" width="7.5" height="6" rx="1.5"/>',
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
    applications: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    appointments: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
    collapse: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 10l-2 2 2 2"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    signout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  };
  const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

  const NAV = [
    { id: 'home', label: 'Dashboard', href: '/leadership/' },
    { id: 'map', label: 'Tutor Map', href: '/leadership/map' },
    { id: 'applications', label: 'Applications', href: '/leadership/applications' },
    { id: 'appointments', label: 'Appointments', soon: true },
  ];

  // Letter avatar (like Google's): first letter of the name, in brand orange
  function avatar(name) {
    const text = String(name || '?').trim();
    const el = document.createElement('span');
    el.className = 'lead-avatar';
    el.setAttribute('aria-hidden', 'true');
    el.textContent = (text[0] || '?').toUpperCase();
    return el;
  }

  const STORE = 'm2l-sidebar';
  const root = document.documentElement;
  const mobile = window.matchMedia('(max-width: 900px)');

  function buildSidebar(page, leader) {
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
          ${NAV.map((item) => item.soon
            ? `<li><span class="lead-nav-item is-soon" title="${item.label} (coming soon)">${icon(item.id)}<span class="lead-nav-label">${item.label}</span></span></li>`
            : `<li><a class="lead-nav-item${item.id === page ? ' is-active' : ''}" href="${item.href}" title="${item.label}"${item.id === page ? ' aria-current="page"' : ''}>${icon(item.id)}<span class="lead-nav-label">${item.label}</span></a></li>`
          ).join('')}
        </ul>
      </nav>
      <div class="lead-side-user">
        <a class="lead-nav-item lead-signout${page === 'account' ? ' is-active' : ''}" href="/leadership/account" title="Your account"${page === 'account' ? ' aria-current="page"' : ''}>${icon('account')}<span class="lead-nav-label">Account</span></a>
        <button type="button" class="lead-nav-item lead-signout" data-signout title="Sign out">${icon('signout')}<span class="lead-nav-label">Sign out</span></button>
        <div class="lead-profile">
          <span class="lead-profile-text">
            <span class="lead-profile-name" data-user-name></span>
            <span class="lead-profile-role" data-user-role></span>
          </span>
        </div>
      </div>`;
    const profile = side.querySelector('.lead-profile');
    profile.prepend(avatar(leader.full_name || leader.email));
    profile.title = leader.role ? `${leader.full_name} · ${leader.role}` : leader.full_name;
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
        toggle.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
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
      try { localStorage.setItem(STORE, collapsed ? 'collapsed' : 'open'); } catch { /* fine */ }
      label();
      window.dispatchEvent(new Event('m2l:layout')); // lets the map resize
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

    let leader;
    try {
      leader = await getLeader(session);
    } catch {
      fail('Couldn’t load your account. Refresh the page to try again.');
      return new Promise(() => {});
    }
    if (!leader) { await signOut(); return new Promise(() => {}); }

    client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') location.replace(PATHS.login);
    });

    const scrim = document.createElement('div');
    scrim.className = 'lead-scrim';
    const side = buildSidebar(page, leader);
    document.body.prepend(buildTopbar(), side, scrim);
    wireToggle(side);

    if (loading) loading.hidden = true;
    document.querySelector('[data-app]').hidden = false;
    return { leader, session, client };
  }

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

  window.M2L_APP = { start, avatar, countUp };
})();
