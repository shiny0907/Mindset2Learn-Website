// Leadership home: greeting + team list.
(async () => {
  'use strict';

  const { leader, client } = await window.M2L_APP.start('home');

  document.querySelector('[data-greeting]').textContent = `Welcome, ${leader.full_name.split(' ')[0]}`;

  // Leadership team list. Also a live check that RLS lets leaders read data.
  const list = document.querySelector('[data-team]');
  const { data: team, error } = await client
    .from('leaders')
    .select('full_name, email')
    .order('full_name');
  if (error) {
    list.innerHTML = '<li class="lead-team-empty">Couldn’t load the team list.</li>';
    return;
  }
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
})();
