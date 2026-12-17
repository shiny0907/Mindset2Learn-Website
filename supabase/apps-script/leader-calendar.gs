/**
 * Mindset2Learn: my interviews on my Google Calendar (Google Apps Script)
 *
 * Each leader runs their OWN copy of this, in their own Google account
 * (script.google.com → New project). Every 5 minutes it puts the
 * interviews applicants booked with you on your calendar:
 *   • in person: an event with the office address
 *   • virtual: an event with a Google Meet link that YOU host, so you can
 *     let the applicant in when they ask to join
 * The applicant is invited as a guest, so Google emails them a calendar
 * invite and the event shows on BOTH calendars (Meet link included). You're
 * the organizer and Meet host; they can't edit it or see other guests.
 * If a second leader is taking notes, they're invited to the same event
 * (same Meet link); the applicant doesn't see them on the guest list.
 * If an interview is cancelled, the event is deleted and Google tells them.
 * (The company Gmail also emails them a confirmation.)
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
const OFFICE = '9701 Main Street, Office 17, Fairfax, VA 22031';
const TZ = 'America/New_York';

/** Run once by hand: checks every 5 minutes from now on, and right away. */
function setup() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'syncInterviews')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncInterviews').timeBased().everyMinutes(5).create();
  syncInterviews();
}

/** Adds new interviews to your calendar and removes cancelled ones. */
function syncInterviews() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return; // the last check is still running
  try {
    const key = PropertiesService.getScriptProperties().getProperty('CALENDAR_KEY');
    if (!key) throw new Error('Add CALENDAR_KEY in Project Settings → Script properties (from your Account page).');
    if (typeof Calendar === 'undefined') throw new Error('Add the Google Calendar API under Services (+ on the left).');

    const todo = rpc_('calendar_todo', { p_key: key });
    let added = 0;
    let removed = 0;

    (todo.add || []).forEach((iv) => {
      const ev = findOrCreateEvent_(iv);
      const meet = ev.hangoutLink || '';
      // A virtual interview isn't done until its Meet link exists; try again next time
      if (iv.mode === 'virtual' && !meet) return;
      rpc_('calendar_report', { p_key: key, p_interview: iv.id, p_event_id: ev.id, p_meet_url: meet, p_removed: false });
      added++;
    });

    (todo.remove || []).forEach((iv) => {
      try {
        Calendar.Events.remove('primary', iv.event_id, { sendUpdates: 'all' }); // the applicant gets a cancellation
      } catch (err) {
        // already deleted by hand: fine
      }
      rpc_('calendar_report', { p_key: key, p_interview: iv.id, p_event_id: '', p_meet_url: '', p_removed: true });
      removed++;
    });

    if (added) pingEmailScript_();
    console.log('Added ' + added + ', removed ' + removed + ' interview(s) for ' + (todo.name || 'you') + '.');
  } finally {
    lock.releaseLock();
  }
}

/**
 * Each interview gets a fixed event id ("m2l" + its id), so a check that
 * stopped halfway never makes a second copy.
 */
function findOrCreateEvent_(iv) {
  const id = 'm2l' + iv.id.replace(/-/g, '');
  let ev = null;
  try {
    ev = Calendar.Events.get('primary', id);
  } catch (err) {
    ev = null; // not made yet
  }

  if (!ev) {
    const virtual = iv.mode === 'virtual';
    // The applicant sees this event too, so it's written for them
    const resource = {
      id: id,
      summary: 'Mindset2Learn tutor interview: ' + iv.applicant_name,
      description: 'Your 45-minute tutor interview with Mindset2Learn.\n\n' +
        (virtual
          ? 'Join with the Google Meet link in this event. If it asks, click "Ask to join" and you’ll be let in.'
          : 'In person at our office: ' + OFFICE) +
        '\n\nNeed to change the time? Reply to the confirmation email from Mindset2Learn Tutoring.',
      start: { dateTime: iv.starts_at, timeZone: TZ },
      end: { dateTime: iv.ends_at, timeZone: TZ },
      attendees: [{ email: iv.applicant_email, displayName: iv.applicant_name }]
        // The second leader, taking notes (migration 020)
        .concat(iv.note_taker_email ? [{ email: iv.note_taker_email, displayName: iv.note_taker_name }] : []),
      guestsCanModify: false,
      guestsCanInviteOthers: false,
      guestsCanSeeOtherGuests: false,
      reminders: { useDefault: true },
    };
    if (virtual) {
      resource.conferenceData = { createRequest: { requestId: id, conferenceSolutionKey: { type: 'hangoutsMeet' } } };
    } else {
      resource.location = OFFICE;
    }
    // sendUpdates 'all' = Google emails the applicant the calendar invite
    ev = Calendar.Events.insert(resource, 'primary', { conferenceDataVersion: 1, sendUpdates: 'all' });
  }

  // Google sometimes needs a moment to finish the Meet link
  if (iv.mode === 'virtual' && !ev.hangoutLink) {
    Utilities.sleep(3000);
    ev = Calendar.Events.get('primary', id);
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
