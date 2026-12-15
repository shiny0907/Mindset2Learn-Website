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
    makeBtn.dataset.label = 'Make a new key';
    makeBtn.textContent = 'Make a new key';
  });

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
