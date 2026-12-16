// Notifications: what's happened, for every leader to see (new tutor
// applications, invites sent, interviews booked or cancelled). Opening this page clears
// your unread count. The rows themselves are drawn by notes-feed.js.
// New events show up on their own (app.js checks every 20 seconds).
(async () => {
  'use strict';

  const { client, leader } = await window.M2L_APP.start('notifications');

  const listEl = document.querySelector('[data-notes]');
  const emptyEl = document.querySelector('[data-notes-empty]');
  window.M2L_APP.skeleton(listEl, { rows: 5, lead: 'circle', cls: 'lead-note' });

  // "New" means newer than your last visit, worked out once when the page
  // opens, so redraws keep those highlighted and add any that arrive
  let seenAt;
  async function draw() {
    const { error, count, seenAt: used } = await window.M2L_NOTES.show(client, leader.user_id, listEl, { hoverRead: true, seenAt });
    if (error) {
      listEl.replaceChildren();
      emptyEl.hidden = false;
      emptyEl.textContent = error.code === 'PGRST205' || error.code === '42P01'
        ? 'Run migration 009 in Supabase to turn this on.'
        : 'Couldn’t load notifications. Refresh to try again.';
      return false;
    }
    if (seenAt === undefined) seenAt = used;
    emptyEl.hidden = count > 0;
    // Opened = seen (the "new" highlight stays until you leave the page)
    await client.rpc('mark_notifications_seen');
    return true;
  }

  if (await draw()) window.M2L_APP.onActivity(draw);
})();
