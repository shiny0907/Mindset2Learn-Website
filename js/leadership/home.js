// Leadership home: only shows once a leader is signed in.
(async () => {
  'use strict';

  const { client, configured, PATHS, getSession, getLeader, signOut } = window.M2L;
  const loading = document.querySelector('[data-loading]');

  if (!configured) {
    loading.textContent = 'The leadership area isn’t connected to Supabase yet.';
    return;
  }

  const session = await getSession();
  if (!session) {
    location.replace(PATHS.login);
    return;
  }

  let leader;
  try {
    leader = await getLeader(session);
  } catch {
    loading.textContent = 'Couldn’t load your account. Refresh the page to try again.';
    return;
  }
  if (!leader) {
    await signOut(); // signed in, but not on the leaders list
    return;
  }

  // Signed out in another tab, or the session ran out
  client.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') location.replace(PATHS.login);
  });

  const firstName = leader.full_name.split(' ')[0];
  document.querySelector('[data-greeting]').textContent = `Welcome, ${firstName}`;
  document.querySelector('[data-user-name]').textContent = leader.full_name;
  document.querySelector('[data-user]').hidden = false;
  document.querySelector('[data-signout]').addEventListener('click', signOut);

  // Leadership team list. Also a live check that RLS lets leaders read data.
  const list = document.querySelector('[data-team]');
  const { data: team, error } = await client
    .from('leaders')
    .select('full_name, email')
    .order('full_name');
  if (error) {
    list.innerHTML = '<li class="lead-team-empty">Couldn’t load the team list.</li>';
  } else {
    team.forEach((person) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      const email = document.createElement('span');
      name.className = 'lead-team-name';
      email.className = 'lead-team-email';
      name.textContent = person.full_name;
      email.textContent = person.email;
      li.append(name, email);
      list.append(li);
    });
  }

  loading.hidden = true;
  document.querySelector('[data-app]').hidden = false;
})();
