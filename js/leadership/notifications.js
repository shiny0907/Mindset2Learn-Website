// Notifications: what's happened, for every leader to see (new tutor
// applications, invites sent, interviews booked or cancelled). Opening this page clears
// your unread count. The rows themselves are drawn by notes-feed.js.
(async () => {
  'use strict';

  const { client, leader } = await window.M2L_APP.start('notifications');

  const listEl = document.querySelector('[data-notes]');
  const emptyEl = document.querySelector('[data-notes-empty]');
  window.M2L_APP.skeleton(listEl, { rows: 5, lead: 'circle', cls: 'lead-note' });

  const { error, count } = await window.M2L_NOTES.show(client, leader.user_id, listEl, { hoverRead: true });
  if (error) {
    listEl.replaceChildren();
    emptyEl.hidden = false;
    emptyEl.textContent = error.code === 'PGRST205' || error.code === '42P01'
      ? 'Run migration 009 in Supabase to turn this on.'
      : 'Couldn’t load notifications. Refresh to try again.';
    return;
  }
  emptyEl.hidden = count > 0;

  // Opened = seen (the "new" highlight stays until you leave the page)
  await client.rpc('mark_notifications_seen');
})();
