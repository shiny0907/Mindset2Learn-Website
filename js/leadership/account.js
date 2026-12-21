// Account page: change your own password (no email needed).
(async () => {
  'use strict';

  const { client, MIN_PASSWORD, explain, setStatus, setBusy } = window.M2L;
  const { session } = await window.M2L_APP.start('account');
  const email = session.user.email;

  document.querySelector('[data-signed-in-as]').textContent = `Signed in as ${email}`;

  const form = document.querySelector('[data-change-password]');
  const status = form.querySelector('[data-status]');
  const submit = form.querySelector('[type="submit"]');
  form.querySelector('[data-username]').value = email;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const current = form.current.value;
    const password = form.password.value;
    if (!current) {
      setStatus(status, 'Enter your current password.', 'error');
      form.current.focus();
      return;
    }
    if (password.length < MIN_PASSWORD) {
      setStatus(status, `Use at least ${MIN_PASSWORD} characters.`, 'error');
      form.password.focus();
      return;
    }
    if (password !== form.confirm.value) {
      setStatus(status, 'The two passwords don’t match.', 'error');
      form.confirm.focus();
      return;
    }

    setBusy(submit, 'Saving…');
    setStatus(status, '');
    try {
      // Check the current password first, so someone at an unlocked
      // computer can't change it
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

  // ---------- Google Calendar key ----------
  // For the calendar script in this leader's own Google account
  // (supabase/apps-script/leader-calendar.gs). Shown once; only a hash is kept.
  const makeBtn = document.querySelector('[data-cal-make]');
  const keyBox = document.querySelector('[data-cal-box]');
  const keyInput = document.querySelector('[data-cal-key]');
  const keyCopy = document.querySelector('[data-cal-copy]');
  const keyStatus = document.querySelector('[data-cal-status]');

  makeBtn.addEventListener('click', async () => {
    setBusy(makeBtn, 'Making…');
    setStatus(keyStatus, '');
    const { data, error } = await client.rpc('create_my_calendar_key');
    setBusy(makeBtn, null);
    if (error || !data) {
      setStatus(keyStatus, error && (error.code === 'PGRST202' || error.code === '42883')
        ? 'Run migration 013 in Supabase to turn this on.'
        : 'Couldn’t make a key. Check your connection and try again.', 'error');
      return;
    }
    keyInput.value = data;
    keyBox.hidden = false;
    loadState(); // a new key: "waiting" until the script checks in with it
    makeBtn.dataset.label = 'Make a new key';
    makeBtn.textContent = 'Make a new key';
  });

  // ---------- Is the calendar working? (migration 025) ----------
  // The calendar script checks in every 5 minutes. Only someone whose
  // calendar checked in within the last hour can be the interviewer.
  const stateBox = document.querySelector('[data-cal-state]');
  const stateText = document.querySelector('[data-cal-state-text]');
  const stateHelp = document.querySelector('[data-cal-state-help]');
  let calStatus = null;

  function ago(iso) {
    const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
    const days = Math.round(hours / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }

  function drawState() {
    const s = calStatus;
    if (!s) return;
    const state = s.working ? 'working' : !s.connected ? 'none' : s.last_seen_at ? 'stopped' : 'waiting';
    stateBox.dataset.state = state;
    stateText.textContent = {
      working: `Working · last checked ${s.last_seen_at && ago(s.last_seen_at)}`,
      none: 'Not connected yet',
      waiting: 'Waiting for your calendar script to check in',
      stopped: `Not working · last checked ${s.last_seen_at && ago(s.last_seen_at)}`,
    }[state];
    stateHelp.textContent = {
      working: '',
      none: 'Until it is, you can be the note taker but not the interviewer.',
      waiting: 'Paste your key into your calendar script, then pick setup and click Run. It checks in within 5 minutes.',
      stopped: 'You can’t be the interviewer until it’s fixed. Open your calendar script at script.google.com, pick setup in the menu at the top and click Run, then allow the permissions if it asks. Still not working 5 minutes later? Ask Shining.',
    }[state];
    stateHelp.hidden = !stateHelp.textContent;
    stateBox.hidden = false;
    if (s.connected && !makeBtn.dataset.label) makeBtn.textContent = 'Make a new key';
  }

  async function loadState() {
    const { data, error } = await client.rpc('my_calendar_status');
    if (error || !data) return; // before migration 025: just the key button, as before
    calStatus = data;
    drawState();
  }
  loadState();
  window.M2L_APP.onActivity(loadState);
  setInterval(drawState, 30000); // "3 min ago" stays right

  keyCopy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(keyInput.value);
    } catch {
      keyInput.select();
      document.execCommand('copy');
    }
    keyCopy.textContent = 'Copied';
    setTimeout(() => { keyCopy.textContent = 'Copy key'; }, 1600);
  });
  keyInput.addEventListener('focus', () => keyInput.select());
})();
