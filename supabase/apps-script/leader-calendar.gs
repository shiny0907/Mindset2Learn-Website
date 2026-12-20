/**
 * Mindset2Learn: my interviews on my Google Calendar (Google Apps Script)
 *
 * Each leader runs their OWN copy of this, in their own Google account
 * (script.google.com → New project). Every 5 minutes it asks the website
 * what to do with your calendar, and does it:
 *   • add: interviews booked with you (in person: the office address;
 *     virtual: a Google Meet that YOU host, so you can let the applicant in)
 *   • update: change an event (for example a new note taker)
 *   • remove: take a cancelled interview off (Google tells the guests)
 * The note taker is invited as a guest, so the event shows on their
 * calendar too, with the same Meet link, and they go straight in. The
 * applicant isn't on it (they get the link by email), so they always
 * "Ask to join" and you, the host, let them in.
 *
 * The website builds every event (title, wording, guests, place), so this
 * file shouldn't need updating when interviews change. Paste it once.
 *
 * Setup (once):
 *   1. Services (+ on the left) → Google Calendar API → Add.
 *   2. Project Settings (gear) → Script properties → Add script property:
 *        CALENDAR_KEY = the key from Account → Google Calendar on
 *        mindset2learn.com/leadership (a new key stops the old one working)
 *   3. Pick "setup" in the function menu → Run → allow the permissions.
 *
 * Nothing secret is in this file; your key lives in the Script properties.
 */

const SUPABASE_URL = 'https://msirwxlnrcyhnsxkyses.supabase.co';
const SUPABASE_KEY = 'sb_publishable_HRnDEMSM1qpMJDJwMH5lmA_nLKFJSys';
// The company email script: told to check right away once a Meet link exists
const EMAIL_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwEps1xFzZbrVG4tnZ6ViQbgq0Tn3jJzg8ramdrNZxmpaYvrIMaiLotDpf-68UNPY8hIg/exec';

/** Run once by hand: checks every 5 minutes from now on, and right away. */
function setup() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'syncInterviews')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncInterviews').timeBased().everyMinutes(5).create();
  syncInterviews();
}

/** Does what the website asks: add, update and remove interview events. */
function syncInterviews() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return; // the last check is still running
  try {
    const key = PropertiesService.getScriptProperties().getProperty('CALENDAR_KEY');
    if (!key) throw new Error('Add CALENDAR_KEY in Project Settings → Script properties (from your Account page).');
    if (typeof Calendar === 'undefined') throw new Error('Add the Google Calendar API under Services (+ on the left).');

    const todo = rpc_('calendar_todo', { p_key: key });
    const done = { added: 0, updated: 0, removed: 0, failed: 0 };
    // One bad event never stops the others; it's tried again next time
    const each = (list, what, fn) => (list || []).forEach((item) => {
      try {
        if (fn(item)) done[what]++;
      } catch (err) {
        done.failed++;
        console.error('Interview ' + item.id + ' (' + what + '): ' + err);
      }
    });

    each(todo.add, 'added', (item) => {
      const ev = findOrCreate_(item.event);
      const meet = ev.hangoutLink || '';
      // A virtual interview isn't done until its Meet link exists; try again next time
      if (item.event.conferenceData && !meet) return false;
      rpc_('calendar_report', { p_key: key, p_interview: item.id, p_event_id: ev.id, p_meet_url: meet, p_removed: false });
      return true;
    });

    each(todo.update, 'updated', (item) => {
      Calendar.Events.patch(item.patch, 'primary', item.event_id, { sendUpdates: item.notify === false ? 'none' : 'all' });
      rpc_('calendar_report', { p_key: key, p_interview: item.id, p_event_id: '', p_meet_url: '', p_removed: false, p_updated: true });
      return true;
    });

    each(todo.remove, 'removed', (item) => {
      try {
        Calendar.Events.remove('primary', item.event_id, { sendUpdates: item.notify === false ? 'none' : 'all' });
      } catch (err) {
        // already deleted by hand: fine
      }
      rpc_('calendar_report', { p_key: key, p_interview: item.id, p_event_id: '', p_meet_url: '', p_removed: true });
      return true;
    });

    if (done.added) pingEmailScript_();
    console.log('For ' + (todo.name || 'you') + ': added ' + done.added + ', updated ' + done.updated +
      ', removed ' + done.removed + (done.failed ? ', ' + done.failed + ' to retry' : '') + '.');
  } finally {
    lock.releaseLock();
  }
}

/**
 * Each event has a fixed id from the website, so a check that stopped
 * halfway never makes a second copy.
 */
function findOrCreate_(event) {
  let ev = null;
  try {
    ev = Calendar.Events.get('primary', event.id);
  } catch (err) {
    ev = null; // not made yet
  }
  // sendUpdates 'all' = Google emails the guests the calendar invite
  if (!ev) ev = Calendar.Events.insert(event, 'primary', { conferenceDataVersion: 1, sendUpdates: 'all' });

  // Google sometimes needs a moment to finish the Meet link
  if (event.conferenceData && !ev.hangoutLink) {
    Utilities.sleep(3000);
    ev = Calendar.Events.get('primary', event.id);
  }
  return ev;
}

function rpc_(fn, args) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify(args),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code === 401 || code === 403) throw new Error('Supabase didn’t accept your CALENDAR_KEY. Make a new one on your Account page and paste it in.');
  if (code >= 300) throw new Error('Supabase said ' + code + ': ' + res.getContentText());
  return JSON.parse(res.getContentText() || 'null') || {};
}

/** Tells the company script to send confirmations now instead of in a few minutes. */
function pingEmailScript_() {
  try {
    UrlFetchApp.fetch(EMAIL_SCRIPT_URL, {
      method: 'post',
      contentType: 'text/plain',
      payload: JSON.stringify({ action: 'check' }),
      muteHttpExceptions: true,
    });
  } catch (err) {
    // it checks on its own every 5 minutes anyway
  }
}
