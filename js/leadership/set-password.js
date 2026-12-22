// Set-password page: where invite emails and password-reset emails land.
// The link signs the person in for this one visit; here they pick a password.
(async () => {
  'use strict';

  const { client, configured, PATHS, MIN_PASSWORD, initialHash, explain, getSession, getLeader, getTutorId, setStatus, setBusy, showNotConfigured } = window.M2L;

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

  // New invitees also tell us their name (the leaders list starts with a placeholder)
  const isInvite = initialHash.get('type') === 'invite';
  const nameField = document.querySelector('[data-name-field]');
  if (isInvite) {
    document.querySelector('[data-title]').textContent = 'Welcome! Set up your account';
    document.querySelector('[data-sub]').textContent = `You’ll sign in with ${session.user.email}. Choose a password with at least ${MIN_PASSWORD} characters.`;
    nameField.hidden = false;
  }
  form.querySelector('[data-username]').value = session.user.email;
  show('form');
  (isInvite ? form.full_name : form.password).focus();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = form.password.value;
    const fullName = form.full_name.value.trim().replace(/\s+/g, ' ');
    if (isInvite && fullName.length < 2) {
      setStatus(status, 'Enter your full name.', 'error');
      form.full_name.focus();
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

    const submit = form.querySelector('[type="submit"]');
    setBusy(submit, 'Saving…');
    setStatus(status, '');
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;

      const leader = await getLeader(session);
      // Tutors (migration 030) go to their own page
      if (!leader && await getTutorId(session)) {
        setBusy(submit, 'Password saved ✓');
        setTimeout(() => location.replace(PATHS.tutor), 800);
        return;
      }
      if (!leader) {
        await client.auth.signOut();
        setBusy(submit, null);
        submit.disabled = true; // signed out now, so saving again would fail
        setStatus(status, 'Password saved, but this account doesn’t have leadership access yet. Ask another leader to add you.', 'error');
        return;
      }
      if (isInvite) {
        // Not fatal if it fails: the password is already saved, and the
        // placeholder name can be fixed later
        await client.from('leaders').update({ full_name: fullName }).eq('user_id', session.user.id);
      }
      setBusy(submit, 'Password saved ✓');
      setTimeout(() => location.replace(PATHS.home), 800);
    } catch (err) {
      setStatus(status, explain(err), 'error');
      setBusy(submit, null);
    }
  });
})();
