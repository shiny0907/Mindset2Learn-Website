/**
 * Mindset2Learn — New tutor application emails (Google Apps Script)
 *
 * Add this as a SECOND file in the same Apps Script project as
 * tutor-sync.gs (the "Mindset2Learn-Tutor-Assignments" sheet →
 * Extensions → Apps Script → + → Script → name it "application-alerts").
 *
 * Every 5 minutes it asks Supabase for applications nobody has been
 * emailed about yet, and emails each one to the people in ALERT_EMAILS.
 * Emails are sent from the Google account that owns this script.
 *
 * Uses the same Script properties as the tutor sync, plus one more:
 *   SUPABASE_URL   (already set)
 *   SUPABASE_KEY   (already set)
 *   SYNC_SECRET    (already set)
 *   ALERT_EMAILS   who gets the emails, comma-separated
 */

const LEADERSHIP_URL = 'https://mindset2learn.com/leadership/';

/** Run once by hand: creates the 5-minute timer and checks right away. */
function setupApplicationAlerts() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'sendApplicationAlerts')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sendApplicationAlerts').timeBased().everyMinutes(5).create();
  sendApplicationAlerts();
}

/** Emails leaders about every application they haven't heard about yet. */
function sendApplicationAlerts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return; // a sync or another check is running
  try {
    const props = PropertiesService.getScriptProperties();
    const url = props.getProperty('SUPABASE_URL');
    const key = props.getProperty('SUPABASE_KEY');
    const secret = props.getProperty('SYNC_SECRET');
    const to = props.getProperty('ALERT_EMAILS');
    if (!url || !key || !secret || !to) {
      throw new Error('Missing Script properties (SUPABASE_URL, SUPABASE_KEY, SYNC_SECRET, ALERT_EMAILS).');
    }

    const res = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/claim_new_applications', {
      method: 'post',
      contentType: 'application/json',
      headers: { apikey: key, Authorization: 'Bearer ' + key },
      payload: JSON.stringify({ p_secret: secret }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() >= 300) {
      throw new Error('Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    }

    const apps = JSON.parse(res.getContentText() || '[]');
    apps.forEach((a) => {
      const name = (a.first_name + ' ' + a.last_name).trim();
      MailApp.sendEmail({
        to: to,
        subject: 'New tutor application: ' + name,
        name: 'Mindset2Learn Website',
        replyTo: a.email, // hitting Reply writes to the applicant
        htmlBody: emailHtml_(a, name),
        body: emailText_(a, name),
      });
    });
    console.log('Emailed about ' + apps.length + ' new application(s).');
  } finally {
    lock.releaseLock();
  }
}

/** The details shown in the email, in order. */
function details_(a) {
  const list = (v) => (v && v.length ? v.join(', ') : '—');
  return [
    ['Applied', Utilities.formatDate(new Date(a.created_at), 'America/New_York', 'EEE, MMM d, yyyy h:mm a')],
    ['Email', a.email],
    ['Phone', a.phone],
    ['Lives in', a.town || '—'],
    ['Available', availabilitySummary_(a.availability)],
    ['Hours a week', a.hours_per_week ? a.hours_per_week + ' hrs' : '—'],
    ['Will drive', a.drive_time === '0' ? 'Doesn’t drive' : a.drive_time ? a.drive_time + ' min' : '—'],
    ['Subjects', list(a.subjects)],
    ['Math grades', a.math_grades || '—'],
    ['Reading/writing grades', a.reading_grades || '—'],
    ['Heard about us', a.heard_from || '—'],
    ['Resume', a.resume_name || a.resume_path],
  ];
}

/** ["Mon 3 PM", "Mon 4 PM", "Sat 9 AM"] → "Mon 3 PM–5 PM; Sat 9 AM–10 AM (3 hrs/week)" */
function availabilitySummary_(slots) {
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hourText = (h) => (h % 12 || 12) + (h < 12 || h === 24 ? ' AM' : ' PM');
  const byDay = {};
  (slots || []).forEach((slot) => {
    const m = /^(\w{3}) (\d{1,2}) (AM|PM)$/.exec(slot);
    if (!m) return;
    const h = (Number(m[2]) % 12) + (m[3] === 'PM' ? 12 : 0);
    (byDay[m[1]] = byDay[m[1]] || []).push(h);
  });
  const days = DAYS.filter((d) => byDay[d]).map((d) => {
    const hours = Array.from(new Set(byDay[d])).sort((x, y) => x - y);
    const ranges = [];
    let start = hours[0];
    for (let i = 1; i <= hours.length; i++) {
      if (hours[i] === hours[i - 1] + 1) continue;
      ranges.push(hourText(start) + '–' + hourText(hours[i - 1] + 1));
      start = hours[i];
    }
    return d + ' ' + ranges.join(', ');
  });
  return days.length ? days.join('; ') + ' (' + (slots || []).length + ' hrs/week)' : '—';
}

function emailHtml_(a, name) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rows = details_(a).map(([k, v]) =>
    '<tr><td style="padding:6px 16px 6px 0;color:#5F5D56;vertical-align:top;white-space:nowrap">' + esc(k) +
    '</td><td style="padding:6px 0;color:#1C1B18">' + esc(v) + '</td></tr>').join('');
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1C1B18">' +
    '<p style="margin:0 0 4px;color:#F26A1B;font-weight:bold">New tutor application</p>' +
    '<h2 style="margin:0 0 16px;font-size:22px">' + esc(name) + '</h2>' +
    '<table style="border-collapse:collapse">' + rows + '</table>' +
    '<p style="margin:20px 0 0"><a href="' + LEADERSHIP_URL + '" style="color:#F26A1B;font-weight:bold">Open the leadership area</a></p>' +
    '<p style="margin:8px 0 0;color:#5F5D56;font-size:13px">Reply to this email to write to the applicant.</p>' +
    '</div>';
}

function emailText_(a, name) {
  return 'New tutor application: ' + name + '\n\n' +
    details_(a).map(([k, v]) => k + ': ' + v).join('\n') +
    '\n\nLeadership area: ' + LEADERSHIP_URL + '\nReply to this email to write to the applicant.';
}
