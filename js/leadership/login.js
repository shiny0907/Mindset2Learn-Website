// Sign-in page for leaders and tutors: sign in, or ask for a password-reset
// email. Leaders go to the leadership area, tutors to their page (/tutor/,
// migration 030). /leadership/login?to=tutor says "Tutors" at the top.
(async () => {
  'use strict';

  const { client, configured, PATHS, explain, getSession, getLeader, getTutorId, setStatus, setBusy, showNotConfigured } = window.M2L;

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

  const forTutors = new URLSearchParams(location.search).get('to') === 'tutor';
  if (forTutors) document.querySelectorAll('[data-who]').forEach((e) => { e.textContent = 'Tutors'; });

  // Where this account goes: leaders to the leadership area, tutors to their page
  async function destination(session) {
    if (await getLeader(session)) return PATHS.home;
    if (await getTutorId(session)) return PATHS.tutor;
    return null;
  }

  // Already signed in? Go straight in.
  try {
    const session = await getSession();
    const to = session && await destination(session);
    if (to) {
      location.replace(to);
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
      const to = await destination(data.session);
      if (!to) {
        await client.auth.signOut();
        setStatus(signinStatus, 'This account doesn’t have access yet. Please contact Mindset2Learn.', 'error');
        return;
      }
      leaving = true; // keep "Signing in…" on the button while the next page loads
      location.replace(to);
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
      setStatus(forgotStatus, 'If that email has an account, a reset link is on its way. Check your inbox (and spam).');
      forgotForm.reset();
    } catch (err) {
      setStatus(forgotStatus, explain(err), 'error');
    } finally {
      busy(forgotForm, null);
    }
  });
})();
