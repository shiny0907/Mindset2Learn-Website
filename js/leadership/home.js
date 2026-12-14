// Leadership home: greeting + team list.
(async () => {
  'use strict';

  const { leader, client } = await window.M2L_APP.start('home');

  // "Good morning / afternoon / evening", by the time on the visitor's device
  const hour = new Date().getHours();
  const timeOfDay = hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : 'evening';
  document.querySelector('[data-greeting]').textContent = `Good ${timeOfDay}, ${leader.full_name.split(' ')[0]}`;

  // Leadership team list. Also a live check that RLS lets leaders read data.
  const list = document.querySelector('[data-team]');
  const load = (columns) => client.from('leaders').select(columns).order('full_name');
  let { data: team, error } = await load('full_name, email, role');
  // Before migration 004 there's no role column
  if (error && error.code === '42703') ({ data: team, error } = await load('full_name, email'));
  if (error) {
    list.innerHTML = '<li class="lead-team-empty">Couldn’t load the team list.</li>';
    return;
  }
  const span = (cls, text) => {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = text;
    return el;
  };
  team.forEach((person) => {
    const li = document.createElement('li');
    const who = span('lead-team-who', '');
    const text = span('lead-team-text', '');
    text.append(span('lead-team-name', person.full_name));
    if (person.role) text.append(span('lead-team-role', person.role));
    who.append(window.M2L_APP.avatar(person.full_name || person.email), text);
    li.append(who, span('lead-team-email', person.email));
    list.append(li);
  });
})();
