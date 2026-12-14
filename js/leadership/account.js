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
})();
