// Set-password page: where invite emails and password-reset emails land.
// The link signs the person in for this one visit; here they pick a password.
(async () => {
  'use strict';

  const { client, configured, PATHS, MIN_PASSWORD, initialHash, explain, getSession, getLeader, setStatus, setBusy, showNotConfigured } = window.M2L;

  const views = document.querySelectorAll('[data-view]');
  const show = (name) => views.forEach((v) => { v.hidden = v.dataset.view !== name; });

  const form = document.querySelector('[data-password-form]');
  const status = form.querySelector('[data-status]');

  if (!configured) {
    show('form');
    showNotConfigured(status);
    form.querySelector('[type="submit"]').disabled = true;
    return;
  }

  // Supabase puts error_code=otp_expired (etc.) in the link when it's used up
  if (initialHash.get('error') || initialHash.get('error_code')) {
    show('expired');
    return;
  }

  const session = await getSession();
  if (!session) {
    show('expired');
    return;
  }

  if (initialHash.get('type') === 'invite') {
    document.querySelector('[data-title]').textContent = 'Welcome! Set your password';
    document.querySelector('[data-sub]').textContent = `You’ll use this with ${session.user.email} to sign in. Use at least ${MIN_PASSWORD} characters.`;
  }
  form.querySelector('[data-username]').value = session.user.email;
  show('form');
  form.password.focus();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = form.password.value;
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

    const submit = form.querySelector('[type="submit"]');
    setBusy(submit, 'Saving…');
    setStatus(status, '');
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;

      const leader = await getLeader(session);
      if (!leader) {
        await client.auth.signOut();
        setBusy(submit, null);
        submit.disabled = true; // signed out now, so saving again would fail
        setStatus(status, 'Password saved, but this account doesn’t have leadership access yet. Ask another leader to add you.', 'error');
        return;
      }
      setBusy(submit, 'Password saved ✓');
      setTimeout(() => location.replace(PATHS.home), 800);
    } catch (err) {
      setStatus(status, explain(err), 'error');
      setBusy(submit, null);
    }
  });
})();
