// Shared sign-in helpers for every leadership page.
// Loaded after the Supabase library and config.js; exposes window.M2L.
//
// Hiding things here is only for a tidy experience. The real protection is
// Row Level Security in the database: without a leader's session, Supabase
// returns no data no matter what this script does.
(() => {
  'use strict';

  // GitHub Pages serves /leadership/login from login.html, but a local test
  // server (VS Code Live Server at 127.0.0.1:5500) needs the ".html". On a
  // local server only, add it to our paths and to clicked /leadership links.
  const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const page = (path) => (LOCAL && !/\/$|\.\w+$/.test(path) ? `${path}.html` : path);
  if (LOCAL) {
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href^="/leadership/"]');
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const url = new URL(a.href);
      const fixed = page(url.pathname);
      if (fixed === url.pathname) return;
      e.preventDefault();
      location.href = fixed + url.search + url.hash;
    });
  }

  const PATHS = {
    home: '/leadership/',
    tutor: '/tutor/', // the tutor area (migration 030)
    login: page('/leadership/login'),
    setPassword: page('/leadership/set-password'),
  };
  const MIN_PASSWORD = 6;

  // Read before the Supabase client cleans the invite/reset link out of the URL
  const initialHash = new URLSearchParams(location.hash.slice(1));

  const cfg = window.M2L_SUPABASE || {};
  const configured = Boolean(cfg.url && cfg.key && !/YOUR-/.test(cfg.url + cfg.key));

  const client = configured && window.supabase
    ? window.supabase.createClient(cfg.url, cfg.key, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      })
    : null;

  // Plain-English versions of Supabase's error messages
  function explain(error) {
    if (!error) return '';
    const msg = (error.message || '').toLowerCase();
    if (error.status === 429 || msg.includes('rate limit') || msg.includes('too many')) {
      return 'Too many tries in a row. Please wait a few minutes and try again.';
    }
    if (msg.includes('invalid login credentials')) return 'That email and password don’t match.';
    if (msg.includes('email not confirmed')) return 'This account hasn’t been activated yet. Use the link in your invite email.';
    if (msg.includes('different from the old')) return 'Your new password needs to be different from your old one.';
    if (msg.includes('password')) return error.message;
    if (msg.includes('fetch') || msg.includes('network')) return 'Couldn’t reach the server. Check your internet connection and try again.';
    return 'Something went wrong. Please try again.';
  }

  async function getSession() {
    if (!client) return null;
    const { data } = await client.auth.getSession();
    return data.session;
  }

  // The signed-in user's row in `leaders`, or null if they aren't a leader.
  async function getLeader(session) {
    if (!client || !session) return null;
    const query = (columns) => client
      .from('leaders')
      .select(columns)
      .eq('user_id', session.user.id)
      .maybeSingle();
    let { data, error } = await query('user_id, full_name, email, role');
    // Before migration 004 there's no role column: load without it
    if (error && error.code === '42703') ({ data, error } = await query('user_id, full_name, email'));
    if (error) throw error;
    return data;
  }

  // The signed-in person's tutor id (a current tutor with this account's
  // email, migration 030), or null
  async function getTutorId(session) {
    if (!client || !session) return null;
    const { data, error } = await client.rpc('my_tutor_id');
    if (error) return null;
    return data || null;
  }

  async function signOut() {
    if (client) await client.auth.signOut();
    location.replace(PATHS.login);
  }

  // Shows a note on pages opened before config.js has the project's details
  function showNotConfigured(el) {
    if (!el) return;
    el.textContent = 'The leadership area isn’t connected to Supabase yet. Add the project URL and publishable key to js/leadership/config.js.';
    el.classList.add('is-error');
  }

  function setStatus(el, text, state) {
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-error', state === 'error');
    el.classList.toggle('is-sending', state === 'sending');
  }

  // While working, the button itself says what's happening ("Signing in…")
  // and can't be clicked again; afterwards it gets its normal label back.
  function setBusy(button, busyText) {
    if (!button) return;
    if (busyText) {
      button.dataset.label = button.dataset.label || button.textContent;
      button.textContent = busyText;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
    } else {
      if (button.dataset.label) button.textContent = button.dataset.label;
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }

  window.M2L = {
    client, configured, PATHS, MIN_PASSWORD, initialHash,
    explain, getSession, getLeader, getTutorId, signOut, showNotConfigured, setStatus, setBusy,
  };
})();
