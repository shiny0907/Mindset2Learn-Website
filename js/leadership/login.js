// Leadership sign-in page: sign in, or ask for a password-reset email.
(async () => {
  'use strict';

  const { client, configured, PATHS, explain, getSession, getLeader, setStatus, setBusy, showNotConfigured } = window.M2L;

  const views = document.querySelectorAll('[data-view]');
  const show = (name) => {
    views.forEach((v) => { v.hidden = v.dataset.view !== name; });
    const first = document.querySelector(`[data-view="${name}"] input`);
    if (first) first.focus();
  };
  document.querySelectorAll('[data-show]').forEach((btn) => {
    btn.addEventListener('click', () => show(btn.dataset.show));
  });
  // set-password links here with #forgot when a link has expired
  if (location.hash === '#forgot') show('forgot');

  const signinForm = document.querySelector('[data-signin]');
  const forgotForm = document.querySelector('[data-forgot]');
  const signinStatus = signinForm.querySelector('[data-status]');
  const forgotStatus = forgotForm.querySelector('[data-status]');

  if (!configured) {
    showNotConfigured(signinStatus);
    showNotConfigured(forgotStatus);
    return;
  }

  // Already signed in as a leader? Go straight in.
  try {
    const session = await getSession();
    if (session && await getLeader(session)) {
      location.replace(PATHS.home);
      return;
    }
  } catch { /* stay on the sign-in page */ }

  const busy = (form, text) => setBusy(form.querySelector('[type="submit"]'), text);

  signinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = signinForm.email.value.trim();
    const password = signinForm.password.value;
    if (!email || !password) {
      setStatus(signinStatus, 'Enter your email and password.', 'error');
      return;
    }

    busy(signinForm, 'Signing in…');
    setStatus(signinStatus, '');
    let leaving = false;
    try {
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      const leader = await getLeader(data.session);
      if (!leader) {
        await client.auth.signOut();
        setStatus(signinStatus, 'This account doesn’t have leadership access.', 'error');
        return;
      }
      leaving = true; // keep "Signing in…" on the button while the next page loads
      location.replace(PATHS.home);
    } catch (err) {
      setStatus(signinStatus, explain(err), 'error');
    } finally {
      if (!leaving) busy(signinForm, null);
    }
  });

  forgotForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = forgotForm.email.value.trim();
    if (!email) {
      setStatus(forgotStatus, 'Enter your email.', 'error');
      return;
    }

    busy(forgotForm, 'Sending…');
    setStatus(forgotStatus, '');
    try {
      const { error } = await client.auth.resetPasswordForEmail(email, {
        redirectTo: location.origin + PATHS.setPassword,
      });
      if (error) throw error;
      // Same message either way, so this form can't be used to test which emails have accounts
      setStatus(forgotStatus, 'If that email has a leadership account, a reset link is on its way. Check your inbox (and spam).');
      forgotForm.reset();
    } catch (err) {
      setStatus(forgotStatus, explain(err), 'error');
    } finally {
      busy(forgotForm, null);
    }
  });
})();
