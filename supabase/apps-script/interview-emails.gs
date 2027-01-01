/**
 * Mindset2Learn: interview emails (Google Apps Script)
 *
 * Runs in the info@mindset2learn.com Workspace account as its own project
 * at script.google.com, deployed as a Web app (moved from the company Gmail
 * on 2026-12-21; the old project there is now old-company-forwarder.gs).
 * Emails are sent from info@; when an applicant hits Reply, the reply goes
 * to the leader who sent the invite.
 *
 * When a leader clicks "Send invite" on the Interviews page, their
 * browser sends this script the new invite's token plus the leader's
 * sign-in. The script asks Supabase AS THAT LEADER who the invite is for
 * (invite_for_email, migration 011). Supabase only answers for a signed-in
 * leader and a real, unused invite, and the email only goes to the address
 * saved with that invite. So the web address being public is fine: nobody
 * can use it to send mail anywhere else.
 *
 * It also emails each applicant a CONFIRMATION after they book (time and
 * place, or the Google Meet link once the interviewer's calendar has made
 * it). That runs every 5 minutes, and right away when the booking page or
 * a leader's calendar script says "check". It uses a secret from
 * migration 013, kept in Script properties as INTERVIEW_SECRET.
 *
 * The same check emails each new applicant a thank-you (migration 019)
 * and emails all leaders "New tutor application" with the details. After
 * a booking, it emails the interviewer and the note taker their part
 * ("You're the interviewer" / "You're the note taker", migration 022).
 * When a family sends the "Request a Tutor" form, it emails all leaders
 * "New family inquiry" (migration 036).
 *
 * Cancel and reschedule (migration 024): each confirmation email has the
 * applicant's own "Pick a different time" and "Cancel interview" links.
 * When a leader reschedules, the invite email asks for a new time (with
 * the leader's note). Every cancel, move or change of interviewer or note
 * taker emails the leaders it affects, and a cancel emails the applicant.
 *
 * Calendars (migration 025): if a leader's calendar script hasn't checked
 * in for a day, that leader gets one "Your Google Calendar stopped
 * working" email with how to fix it.
 *
 * Reminders (migration 034): about 30 minutes before each interview, the
 * applicant gets a reminder with the time and the Meet link or address.
 *
 * Invite links (migration 035): the invite email says "Please pick a time
 * by Monday, January 4" (7 days), and the link stops working after that day.
 *
 * Setup for confirmations (once): Project Settings (gear) → Script
 * properties → INTERVIEW_SECRET = the value 013 showed. Then pick
 * "setupConfirmations" in the function menu → Run.
 *
 * Nothing secret is in this file. The Supabase URL and publishable key are
 * the same public ones as js/leadership/config.js.
 */

const SUPABASE_URL = 'https://msirwxlnrcyhnsxkyses.supabase.co';
const SUPABASE_KEY = 'sb_publishable_HRnDEMSM1qpMJDJwMH5lmA_nLKFJSys';
const BOOKING_PAGE = 'https://mindset2learn.com/interview';
const FROM_NAME = 'Mindset2Learn Tutoring';
const OFFICE = '9701 Main Street, Office 17, Fairfax, VA 22031';
const TZ = 'America/New_York';

/** Opening the web app's address in a browser shows this (a quick "is it on?" check). */
function doGet() {
  return ContentService.createTextOutput('Mindset2Learn interview emails are running.');
}

/** The Interviews page posts here. Always answers { ok: true } or { ok: false, error }. */
function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return reply_({ ok: false, error: 'bad_request' });
  }
  try {
    if (body.action === 'invite') return reply_(sendInvite_(body));
    if (body.action === 'check') { sendConfirmations(); return reply_({ ok: true }); }
    return reply_({ ok: false, error: 'unknown_action' });
  } catch (err) {
    console.error(err);
    return reply_({ ok: false, error: 'failed' });
  }
}

/** Emails the applicant their private booking link. */
function sendInvite_(body) {
  const jwt = String(body.access_token || '');
  const token = String(body.token || '');
  if (!jwt || !/^[A-Za-z0-9_-]{32}$/.test(token)) return { ok: false, error: 'bad_request' };

  const found = rpc_('invite_for_email', { p_token: token }, jwt);
  if (!found.ok) return found;
  const inv = found.data && found.data[0];
  if (!inv) return { ok: false, error: 'not_found' }; // used, cancelled, or never existed
  if (MailApp.getRemainingDailyQuota() < 1) return { ok: false, error: 'quota' };

  const link = BOOKING_PAGE + '?t=' + encodeURIComponent(token);
  const by = pickBy_();
  const mail = {
    to: inv.applicant_email,
    // A reschedule (migration 024) says which interview it replaces
    subject: inv.moved_from ? 'Please pick a new time for your Mindset2Learn interview' : 'Pick a time for your Mindset2Learn interview',
    name: FROM_NAME,
    htmlBody: inviteHtml_(inv, link, by),
    body: inviteText_(inv, link, by),
  };
  if (inv.sender_email) mail.replyTo = inv.sender_email;
  MailApp.sendEmail(mail);

  rpc_('mark_invite_emailed', { p_token: token }, jwt);
  // The email is out, so a problem here must not look like it failed.
  // Worst case, the link just doesn't expire.
  try {
    rpc_('start_invite_expiry', { p_token: token }, jwt);
  } catch (err) {
    console.error('Invite expiry: ' + err);
  }
  return { ok: true };
}

/** The last day to pick a time: 7 days from today (Eastern Time), "Monday, January 4". */
function pickBy_() {
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd').split('-').map(Number);
  const last = new Date(Date.UTC(today[0], today[1] - 1, today[2] + 7, 12)); // noon, so no time zone can shift the day
  return Utilities.formatDate(last, 'UTC', 'EEEE, MMMM d');
}

/** Calls a Supabase function as the signed-in leader. */
function rpc_(fn, args, jwt) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + jwt },
    payload: JSON.stringify(args),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code === 401 || code === 403) return { ok: false, error: 'not_allowed' };
  if (code >= 300) {
    console.error(fn + ' → ' + code + ': ' + res.getContentText());
    return { ok: false, error: 'supabase' };
  }
  return { ok: true, data: JSON.parse(res.getContentText() || 'null') };
}

// ---------- Confirmations ----------

/** Run once by hand: checks every 5 minutes from now on, and right away. */
function setupConfirmations() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'sendConfirmations')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sendConfirmations').timeBased().everyMinutes(5).create();
  sendConfirmations();
}

/** Emails every applicant whose booking hasn't been confirmed yet. */
function sendConfirmations() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return; // another check is running
  try {
    const secret = PropertiesService.getScriptProperties().getProperty('INTERVIEW_SECRET');
    if (!secret) throw new Error('Add INTERVIEW_SECRET in Project Settings → Script properties (from migration 013).');
    const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/claim_interview_confirmations', {
      method: 'post',
      contentType: 'application/json',
      headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
      payload: JSON.stringify({ p_secret: secret }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() >= 300) {
      throw new Error('Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    }
    const list = JSON.parse(res.getContentText() || '[]') || [];
    list.forEach((iv) => {
      const start = new Date(iv.starts_at);
      const on = Utilities.formatDate(start, TZ, 'EEEE, MMMM d') + ' at ' + Utilities.formatDate(start, TZ, 'h:mm a');
      const what = changeKind_(iv);
      const mail = {
        to: iv.applicant_email,
        subject: what === 'moved' ? 'Your Mindset2Learn interview is now ' + on
          : what === 'mode' ? 'Your Mindset2Learn interview on ' + on + ' is now ' + (iv.mode === 'virtual' ? 'on Google Meet' : 'in person')
            : what === 'meet' ? 'New Google Meet link for your Mindset2Learn interview on ' + on
              : 'You’re booked: Mindset2Learn interview on ' + on,
        name: FROM_NAME,
        htmlBody: confirmHtml_(iv),
        body: confirmText_(iv),
      };
      if (iv.reply_to) mail.replyTo = iv.reply_to;
      MailApp.sendEmail(mail);
    });
    console.log('Confirmed ' + list.length + ' interview(s).');
    sendThanks_(secret);
    sendAlerts_(secret);
    sendInquiryAlerts_(secret);
    sendBookingEmails_(secret);
    sendChangeEmails_(secret);
    sendReminders_(secret);
    sendCalendarWarnings_(secret);
    findMapPins_(secret);
  } finally {
    lock.releaseLock();
  }
}

// ---------- "Thanks for applying" (migration 019) ----------

/** Emails everyone who applied since the last check. Runs inside sendConfirmations. */
function sendThanks_(secret) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/claim_application_thanks', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify({ p_secret: secret }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 404) return; // migration 019 not run yet
  if (res.getResponseCode() >= 300) {
    console.error('Thank-you emails: Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    return;
  }
  const list = JSON.parse(res.getContentText() || '[]') || [];
  list.forEach((a) => {
    MailApp.sendEmail({
      to: a.email,
      subject: 'Thanks for applying to Mindset2Learn',
      name: FROM_NAME,
      htmlBody: thanksHtml_(a),
      body: thanksText_(a),
    });
  });
  console.log('Thanked ' + list.length + ' applicant(s).');
}

function thanksHtml_(a) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const p = (html) => '<p style="margin:0 0 16px">' + html + '</p>';
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1C1B18;max-width:560px">' +
    p('Hi ' + esc(a.first_name) + ',') +
    p('Thanks for applying to tutor with Mindset2Learn! We got your application' +
      (a.role ? ' for <b>' + esc(a.role) + '</b>' : '') + ' and your resume.') +
    p('Our team reads every application. If it looks like a good fit, we’ll email you a link to pick a time for a 45-minute interview, in person at our Fairfax office or on Google Meet.') +
    '<p style="margin:0">Best,<br>The Mindset2Learn team</p>' +
    '</div>';
}

function thanksText_(a) {
  return 'Hi ' + a.first_name + ',\n\n' +
    'Thanks for applying to tutor with Mindset2Learn! We got your application' + (a.role ? ' for ' + a.role : '') + ' and your resume.\n\n' +
    'Our team reads every application. If it looks like a good fit, we’ll email you a link to pick a time for a 45-minute interview, in person at our Fairfax office or on Google Meet.\n\n' +
    'Best,\nThe Mindset2Learn team';
}

// ---------- "Someone applied" email to leaders (migration 019) ----------

const ACCOUNT_PAGE = 'https://mindset2learn.com/leadership/account';
const APPLICATIONS_PAGE = 'https://mindset2learn.com/leadership/applications';

/** Emails all leaders about each new application. Runs inside sendConfirmations. */
function sendAlerts_(secret) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/claim_application_alerts', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify({ p_secret: secret }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 404) return; // not in the database yet
  if (res.getResponseCode() >= 300) {
    console.error('Leader emails: Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    return;
  }
  const out = JSON.parse(res.getContentText() || '{}') || {};
  const to = (out.to || []).join(',');
  const apps = out.apps || [];
  if (!to) return;
  apps.forEach((a) => {
    const name = (a.first_name + ' ' + a.last_name).trim();
    MailApp.sendEmail({
      to: to,
      subject: 'New tutor application: ' + name,
      name: 'Mindset2Learn Website',
      replyTo: a.email, // Reply writes to the applicant
      htmlBody: alertHtml_(a, name),
      body: alertText_(a, name),
    });
  });
  console.log('Told leaders about ' + apps.length + ' new application(s).');
}

/** The details in the leader email, in order. */
function alertDetails_(a) {
  const list = (v) => (v && v.length ? v.join(', ') : '—');
  return [
    ['Applied', Utilities.formatDate(new Date(a.created_at), TZ, 'EEE, MMM d, yyyy h:mm a')],
    ['Email', a.email],
    ['Phone', a.phone || '—'],
    ['Lives in', a.town || '—'],
    ['Available', availabilityText_(a.availability)],
    ['Hours a week', a.hours_per_week ? a.hours_per_week + ' hrs' : '—'],
    ['Will drive', a.drive_time === '0' ? 'Doesn’t drive' : a.drive_time ? a.drive_time + ' min' : '—'],
    ['Subjects', list(a.subjects)],
    ['Math grades', a.math_grades || '—'],
    ['Reading/writing grades', a.reading_grades || '—'],
    ['Heard about us', a.heard_from || '—'],
  ];
}

/** ["Mon 3 PM", "Mon 4 PM", "Sat 9 AM"] → "Mon 3 PM–5 PM; Sat 9 AM–10 AM (3 hrs/week)" */
function availabilityText_(slots) {
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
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

function alertHtml_(a, name) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rows = alertDetails_(a).map(([k, v]) =>
    '<tr><td style="padding:6px 16px 6px 0;color:#5F5D56;vertical-align:top;white-space:nowrap">' + esc(k) +
    '</td><td style="padding:6px 0;color:#1C1B18">' + esc(v) + '</td></tr>').join('');
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1C1B18;max-width:560px">' +
    '<p style="margin:0 0 4px;color:#F26A1B;font-weight:bold">New ' + esc(a.role || 'tutor') + ' application</p>' +
    '<h2 style="margin:0 0 16px;font-size:22px">' + esc(name) + '</h2>' +
    '<table style="border-collapse:collapse">' + rows + '</table>' +
    '<p style="margin:24px 0">' +
    '<a href="' + APPLICATIONS_PAGE + '" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#F26A1B;color:#FFFFFF;font-weight:bold;text-decoration:none">Open Applications</a>' +
    '</p>' +
    '<p style="margin:0;color:#5F5D56;font-size:13px">The resume is on the Applications page. Reply to this email to write to the applicant.</p>' +
    '</div>';
}

function alertText_(a, name) {
  return 'New ' + (a.role || 'tutor') + ' application: ' + name + '\n\n' +
    alertDetails_(a).map(([k, v]) => k + ': ' + v).join('\n') +
    '\n\nOpen Applications: ' + APPLICATIONS_PAGE +
    '\nThe resume is on the Applications page. Reply to this email to write to the applicant.';
}

// ---------- "New family inquiry" email to leaders (migration 036) ----------

const INQUIRIES_PAGE = 'https://mindset2learn.com/leadership/inquiries';

/** Emails all leaders about each new "Request a Tutor" form. Runs inside sendConfirmations. */
function sendInquiryAlerts_(secret) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/claim_inquiry_alerts', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify({ p_secret: secret }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 404) return; // migration 036 not run yet
  if (res.getResponseCode() >= 300) {
    console.error('Inquiry emails: Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    return;
  }
  const out = JSON.parse(res.getContentText() || '{}') || {};
  const to = (out.to || []).join(',');
  const list = out.inquiries || [];
  if (!to) return;
  let sent = 0;
  list.forEach((q) => {
    const name = (q.first_name + ' ' + q.last_name).trim();
    // One that can't be sent must not stop the others (it's still on Inquiries)
    try {
      MailApp.sendEmail({
        to: to,
        subject: 'New family inquiry: ' + name,
        name: 'Mindset2Learn Website',
        replyTo: q.email, // Reply writes to the family
        htmlBody: inquiryHtml_(q, name),
        body: inquiryText_(q, name),
      });
      sent++;
    } catch (err) {
      console.error('Inquiry email: ' + err);
    }
  });
  console.log('Told leaders about ' + sent + ' new inquiry(s).');
}

/** The details in the inquiry email, in order. */
function inquiryDetails_(q) {
  const d = String(q.phone || '').replace(/\D/g, '');
  return [
    ['Phone', d.length === 10 ? d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6) : (q.phone || '—')],
    ['Email', q.email],
    ['Address', q.address || '—'],
    ['Sent', Utilities.formatDate(new Date(q.created_at), TZ, 'EEE, MMM d, yyyy h:mm a')],
  ];
}

/** Opens that family's row on the Inquiries page. */
function inquiryLink_(q) {
  return INQUIRIES_PAGE + (q.id ? '?open=' + encodeURIComponent(q.id) : '');
}

function inquiryHtml_(q, name) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rows = inquiryDetails_(q).map(([k, v]) =>
    '<tr><td style="padding:6px 16px 6px 0;color:#5F5D56;vertical-align:top;white-space:nowrap">' + esc(k) +
    '</td><td style="padding:6px 0;color:#1C1B18">' + esc(v) + '</td></tr>').join('');
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1C1B18;max-width:560px">' +
    '<p style="margin:0 0 4px;color:#F26A1B;font-weight:bold">New family inquiry</p>' +
    '<h2 style="margin:0 0 16px;font-size:22px">' + esc(name) + '</h2>' +
    '<p style="margin:0 0 16px">They sent the Request a Tutor form. Please give them a call for their free consultation.</p>' +
    '<table style="border-collapse:collapse">' + rows + '</table>' +
    (q.message ? '<p style="margin:16px 0 4px;color:#5F5D56">Their message</p><p style="margin:0;white-space:pre-wrap">' + esc(q.message) + '</p>' : '') +
    '<p style="margin:24px 0">' +
    '<a href="' + esc(inquiryLink_(q)) + '" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#F26A1B;color:#FFFFFF;font-weight:bold;text-decoration:none">Open Inquiries</a>' +
    '</p>' +
    '<p style="margin:0;color:#5F5D56;font-size:13px">Reply to this email to write to the family.</p>' +
    '</div>';
}

function inquiryText_(q, name) {
  return 'New family inquiry: ' + name + '\n\n' +
    'They sent the Request a Tutor form. Please give them a call for their free consultation.\n\n' +
    inquiryDetails_(q).map(([k, v]) => k + ': ' + v).join('\n') +
    (q.message ? '\n\nTheir message:\n' + q.message : '') +
    '\n\nOpen Inquiries: ' + inquiryLink_(q) +
    '\nReply to this email to write to the family.';
}

// ---------- "Interview booked" email to the two leaders (migration 022) ----------

/**
 * Emails the interviewer and the note taker about each new booking, each
 * with their own part. Runs inside sendConfirmations.
 */
function sendBookingEmails_(secret) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/claim_booking_emails', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify({ p_secret: secret }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 404) return; // not in the database yet
  if (res.getResponseCode() >= 300) {
    console.error('Booking emails: Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    return;
  }
  const list = JSON.parse(res.getContentText() || '[]') || [];
  list.forEach((iv) => {
    const start = new Date(iv.starts_at);
    const when = Utilities.formatDate(start, TZ, 'EEE, MMM d') + ' at ' + Utilities.formatDate(start, TZ, 'h:mm a');
    [['host', iv.host_email], ['notes', iv.notes_email]].forEach(([role, to]) => {
      if (!to) return;
      MailApp.sendEmail({
        to: to,
        subject: (role === 'host' ? 'You’re the interviewer: ' : 'You’re the note taker: ') + iv.applicant_name + ', ' + when,
        name: 'Mindset2Learn Website',
        replyTo: iv.applicant_email, // Reply writes to the applicant
        htmlBody: bookedHtml_(iv, role),
        body: bookedText_(iv, role),
      });
    });
  });
  console.log('Told leaders about ' + list.length + ' booking(s).');
}

/** What this leader does, in plain words. role = 'host' or 'notes'. */
function bookedSteps_(iv, role) {
  const first = (n) => String(n || '').trim().split(' ')[0];
  const who = first(iv.applicant_name) || 'the applicant';
  const host = first(iv.host_name) || 'The interviewer';
  const notes = iv.notes_name ? first(iv.notes_name) : '';
  if (iv.mode !== 'virtual') {
    return role === 'host'
      ? ['You’re the interviewer. It’s in person at the office.', notes ? notes + ' takes notes.' : 'Nobody is taking notes this time.']
      : ['You’re the note taker. It’s in person at the office.', host + ' is the interviewer.'];
  }
  return role === 'host'
    ? ['You’re the interviewer, so you host the Google Meet.',
       'Open the Meet a few minutes early. ' + who + ' will be waiting in the lobby: click Admit to let them in. Only you can let them in.',
       notes ? notes + ' takes notes and joins on their own.' : 'Nobody is taking notes this time.']
    : ['You’re the note taker.',
       'Join with the Meet link below; you go straight in.',
       host + ' is the interviewer and lets ' + who + ' in.'];
}

function bookedHtml_(iv, role) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const row = (k, v) => '<tr><td style="padding:6px 16px 6px 0;color:#5F5D56;vertical-align:top;white-space:nowrap">' + esc(k) +
    '</td><td style="padding:6px 0;color:#1C1B18">' + v + '</td></tr>';
  const virtual = iv.mode === 'virtual';
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1C1B18;max-width:560px">' +
    '<p style="margin:0 0 4px;color:#F26A1B;font-weight:bold">' + (role === 'host' ? 'You’re the interviewer' : 'You’re the note taker') + '</p>' +
    '<h2 style="margin:0 0 16px;font-size:22px">Tutor interview: ' + esc(iv.applicant_name) + '</h2>' +
    bookedSteps_(iv, role).map((t) => '<p style="margin:0 0 8px">' + esc(t) + '</p>').join('') +
    '<table style="border-collapse:collapse;margin:16px 0 0">' +
    row('When', esc(whenText_(iv)) + ' (Eastern Time)') +
    row('Where', virtual ? 'Google Meet' : esc(OFFICE)) +
    row('Interviewer', esc(iv.host_name || '—')) +
    row('Note taker', esc(iv.notes_name || 'Nobody')) +
    row('Applicant', esc(iv.applicant_name) + ' (' + esc(iv.applicant_email) + ')') +
    '</table>' +
    '<p style="margin:24px 0">' +
    (virtual ? '<a href="' + esc(iv.meet_url) + '" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#F26A1B;color:#FFFFFF;font-weight:bold;text-decoration:none;margin:0 8px 8px 0">Open Google Meet</a>' : '') +
    '<a href="' + APPLICATIONS_PAGE + '" style="display:inline-block;padding:11px 27px;border-radius:999px;border:1px solid #1C1B18;color:#1C1B18;font-weight:bold;text-decoration:none">Their application</a>' +
    '</p>' +
    '<p style="margin:0;color:#5F5D56;font-size:13px">It’s on your Google Calendar too. Reply to this email to write to the applicant.</p>' +
    '</div>';
}

function bookedText_(iv, role) {
  const virtual = iv.mode === 'virtual';
  return (role === 'host' ? 'You’re the interviewer' : 'You’re the note taker') + ': ' + iv.applicant_name + '\n\n' +
    bookedSteps_(iv, role).join('\n') + '\n\n' +
    'When: ' + whenText_(iv) + ' (Eastern Time)\n' +
    'Where: ' + (virtual ? 'Google Meet, ' + iv.meet_url : OFFICE) + '\n' +
    'Interviewer: ' + (iv.host_name || '—') + '\n' +
    'Note taker: ' + (iv.notes_name || 'Nobody') + '\n' +
    'Applicant: ' + iv.applicant_name + ' (' + iv.applicant_email + ')\n\n' +
    'Their application: ' + APPLICATIONS_PAGE + '\n' +
    'It’s on your Google Calendar too. Reply to this email to write to the applicant.';
}

/** "Friday, December 18, 10:15 – 11:00 AM" (Eastern Time) */
function whenText_(iv) {
  const s = new Date(iv.starts_at);
  const e = new Date(iv.ends_at);
  const a = Utilities.formatDate(s, TZ, 'h:mm a');
  const b = Utilities.formatDate(e, TZ, 'h:mm a');
  const range = a.slice(-2) === b.slice(-2) ? a.slice(0, -3) + ' – ' + b : a + ' – ' + b;
  return Utilities.formatDate(s, TZ, 'EEEE, MMMM d') + ', ' + range;
}

/**
 * A Google Calendar "add this event" link for the applicant. They aren't a
 * guest on the leaders' calendar event (so Meet always makes them "Ask to
 * join" and the interviewer lets them in), so this puts it on their calendar.
 */
function calendarLink_(iv) {
  const t = (d) => Utilities.formatDate(new Date(d), 'UTC', "yyyyMMdd'T'HHmmss'Z'");
  const virtual = iv.mode === 'virtual';
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE' +
    '&text=' + encodeURIComponent('Mindset2Learn tutor interview') +
    '&dates=' + t(iv.starts_at) + '/' + t(iv.ends_at) +
    '&details=' + encodeURIComponent(virtual
      ? 'Google Meet: ' + iv.meet_url + '\nWhen you open the link, click "Ask to join" and your interviewer will let you in.'
      : 'In person at our office: ' + OFFICE) +
    '&location=' + encodeURIComponent(virtual ? iv.meet_url : OFFICE);
}

/**
 * What a confirmation is about (migration 024): '' = a new booking,
 * 'moved' = a new time, 'mode' = same time, now in person / on Meet,
 * 'meet' = same time, a new Meet link (a new interviewer).
 */
function changeKind_(iv) {
  if (!iv.changed) return '';
  if (iv.old_starts_at && new Date(iv.old_starts_at).getTime() !== new Date(iv.starts_at).getTime()) return 'moved';
  if (iv.old_mode && iv.old_mode !== iv.mode) return 'mode';
  return 'meet';
}

/** The opening line of a confirmation. */
function confirmIntro_(iv) {
  const what = changeKind_(iv);
  if (what === 'moved') {
    return 'Your tutor interview with Mindset2Learn has a new time (it was ' + shortWhen_(iv.old_starts_at) + '). Here are the new details.';
  }
  if (what === 'mode') return 'Your tutor interview with Mindset2Learn is now ' + (iv.mode === 'virtual' ? 'on Google Meet' : 'in person at our office') + '. Same time as before.';
  if (what === 'meet') return 'Your tutor interview with Mindset2Learn has a new Google Meet link. Please use this one; the old link won’t work. Same time as before.';
  return 'You’re all set for your tutor interview with Mindset2Learn. It takes about 45 minutes.';
}

/** "Mon, Dec 21 at 12:45 PM" (Eastern Time) */
function shortWhen_(iso) {
  const d = new Date(iso);
  return Utilities.formatDate(d, TZ, 'EEE, MMM d') + ' at ' + Utilities.formatDate(d, TZ, 'h:mm a');
}

/** The applicant's own links to change or cancel (until 12 hours before). */
function manageLinks_(iv) {
  if (!iv.manage_token) return null;
  const base = BOOKING_PAGE + '?t=' + encodeURIComponent(iv.manage_token);
  return { change: base + '&do=change', cancel: base + '&do=cancel', until: shortWhen_(iv.change_until) };
}

function confirmHtml_(iv) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const p = (html) => '<p style="margin:0 0 16px">' + html + '</p>';
  const links = manageLinks_(iv);
  const row = (k, v) => '<tr><td style="padding:6px 16px 6px 0;color:#5F5D56;vertical-align:top;white-space:nowrap">' + k +
    '</td><td style="padding:6px 0;color:#1C1B18">' + v + '</td></tr>';
  const virtual = iv.mode === 'virtual';
  const maps = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(OFFICE);
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1C1B18;max-width:560px">' +
    p('Hi ' + esc(iv.applicant_name) + ',') +
    p(esc(confirmIntro_(iv))) +
    '<table style="border-collapse:collapse;margin:0 0 16px">' +
    row('When', esc(whenText_(iv)) + ' (Eastern Time)<br><a href="' + esc(calendarLink_(iv)) + '" style="color:#F26A1B">Add to my calendar</a>') +
    (virtual
      ? row('Where', 'Google Meet')
      : row('Where', esc(OFFICE) + '<br><a href="' + maps + '" style="color:#F26A1B">Open in Google Maps</a>')) +
    '</table>' +
    (virtual
      ? '<p style="margin:24px 0">' +
        '<a href="' + esc(iv.meet_url) + '" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#F26A1B;color:#FFFFFF;font-weight:bold;text-decoration:none">Join Google Meet</a>' +
        '</p>' +
        p('When you open the link, click <b>Ask to join</b> and your interviewer will let you in.')
      : '') +
    (links
      ? p('Need to change it? <a href="' + esc(links.change) + '" style="color:#F26A1B">Pick a different time</a> or ' +
          '<a href="' + esc(links.cancel) + '" style="color:#F26A1B">cancel the interview</a> until ' + esc(links.until) +
          '. After that, just reply to this email.')
      : p('Need to change the time? Just reply to this email.')) +
    '<p style="margin:0">See you soon!<br>' + esc(iv.sender_name ? iv.sender_name : 'The Mindset2Learn team') +
    (iv.sender_name ? '<br>' + FROM_NAME : '') + '</p>' +
    (virtual
      ? '<p style="margin:24px 0 0;font-size:13px;color:#5F5D56">Meet link: <a href="' + esc(iv.meet_url) + '" style="color:#5F5D56">' + esc(iv.meet_url) + '</a></p>'
      : '') +
    '</div>';
}

function confirmText_(iv) {
  const virtual = iv.mode === 'virtual';
  const links = manageLinks_(iv);
  return 'Hi ' + iv.applicant_name + ',\n\n' +
    confirmIntro_(iv) + '\n\n' +
    'When: ' + whenText_(iv) + ' (Eastern Time)\n' +
    'Add to my calendar: ' + calendarLink_(iv) + '\n' +
    (virtual
      ? 'Where: Google Meet, ' + iv.meet_url + '\nWhen you open the link, click "Ask to join" and your interviewer will let you in.\n\n'
      : 'Where: ' + OFFICE + '\n\n') +
    (links
      ? 'Need to change it? Until ' + links.until + ' you can:\nPick a different time: ' + links.change + '\nCancel the interview: ' + links.cancel + '\nAfter that, just reply to this email.\n\n'
      : 'Need to change the time? Just reply to this email.\n\n') +
    'See you soon!\n' + (iv.sender_name ? iv.sender_name + '\n' + FROM_NAME : 'The Mindset2Learn team');
}

// ---------- Cancels, moves and changes (migration 024) ----------

/**
 * One email per leader each change affects (not the leader who made it;
 * they saw it on screen), and for a cancel, one to the applicant.
 * Runs inside sendConfirmations.
 */
function sendChangeEmails_(secret) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/claim_change_emails', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify({ p_secret: secret }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 404) return; // migration 024 not run yet
  if (res.getResponseCode() >= 300) {
    console.error('Change emails: Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    return;
  }
  const list = JSON.parse(res.getContentText() || '[]') || [];
  let sent = 0;
  list.forEach((c) => {
    if (c.past) return; // it already happened: nothing useful to say
    (c.people || []).forEach((person) => {
      if (!person.email) return;
      const m = leaderChange_(c, person);
      MailApp.sendEmail({
        to: person.email,
        subject: m.subject,
        name: 'Mindset2Learn Website',
        replyTo: c.applicant_email, // Reply writes to the applicant
        htmlBody: leaderChangeHtml_(c, m),
        body: leaderChangeText_(c, m),
      });
      sent++;
    });
    if (c.kind === 'interview_cancelled' && c.email_applicant && c.applicant_email) {
      const mail = {
        to: c.applicant_email,
        subject: c.by_applicant
          ? 'You cancelled your Mindset2Learn interview'
          : 'Your Mindset2Learn interview on ' + Utilities.formatDate(new Date(c.starts_at), TZ, 'EEEE, MMMM d') + ' is cancelled',
        name: FROM_NAME,
        htmlBody: cancelHtml_(c),
        body: cancelText_(c),
      };
      const replyTo = c.by_applicant ? c.sender_email : c.actor_email;
      if (replyTo) mail.replyTo = replyTo;
      MailApp.sendEmail(mail);
      sent++;
    }
  });
  console.log('Sent ' + sent + ' email(s) about ' + list.length + ' change(s).');
}

// ---------- Reminder 30 minutes before (migration 034) ----------

/**
 * Emails each applicant whose interview starts in the next 35 minutes and
 * hasn't had a reminder yet (one each). Checks run every 5 minutes, so it
 * goes out about 30 minutes before. Runs inside sendConfirmations.
 */
function sendReminders_(secret) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/claim_interview_reminders', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify({ p_secret: secret }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 404) return; // migration 034 not run yet
  if (res.getResponseCode() >= 300) {
    console.error('Reminders: Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    return;
  }
  const list = JSON.parse(res.getContentText() || '[]') || [];
  list.forEach((iv) => {
    const mail = {
      to: iv.applicant_email,
      subject: 'Reminder: your Mindset2Learn interview today at ' + Utilities.formatDate(new Date(iv.starts_at), TZ, 'h:mm a'),
      name: FROM_NAME,
      htmlBody: reminderHtml_(iv),
      body: reminderText_(iv),
    };
    if (iv.reply_to) mail.replyTo = iv.reply_to;
    MailApp.sendEmail(mail);
  });
  console.log('Sent ' + list.length + ' reminder(s).');
}

function reminderHtml_(iv) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const p = (html) => '<p style="margin:0 0 16px">' + html + '</p>';
  const row = (k, v) => '<tr><td style="padding:6px 16px 6px 0;color:#5F5D56;vertical-align:top;white-space:nowrap">' + k +
    '</td><td style="padding:6px 0;color:#1C1B18">' + v + '</td></tr>';
  const virtual = iv.mode === 'virtual';
  const maps = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(OFFICE);
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1C1B18;max-width:560px">' +
    p('Hi ' + esc(iv.applicant_name) + ',') +
    p('Just a reminder: your tutor interview with Mindset2Learn starts soon.') +
    '<table style="border-collapse:collapse;margin:0 0 16px">' +
    row('When', esc(whenText_(iv)) + ' (Eastern Time)') +
    (virtual
      ? row('Where', 'Google Meet')
      : row('Where', esc(OFFICE) + '<br><a href="' + maps + '" style="color:#F26A1B">Open in Google Maps</a>')) +
    '</table>' +
    (virtual
      ? '<p style="margin:24px 0">' +
        '<a href="' + esc(iv.meet_url) + '" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#F26A1B;color:#FFFFFF;font-weight:bold;text-decoration:none">Join Google Meet</a>' +
        '</p>' +
        p('When you open the link, click <b>Ask to join</b> and your interviewer will let you in.')
      : '') +
    p('Running late or can’t make it? Just reply to this email.') +
    '<p style="margin:0">See you soon!<br>' + esc(iv.sender_name ? iv.sender_name : 'The Mindset2Learn team') +
    (iv.sender_name ? '<br>' + FROM_NAME : '') + '</p>' +
    (virtual
      ? '<p style="margin:24px 0 0;font-size:13px;color:#5F5D56">Meet link: <a href="' + esc(iv.meet_url) + '" style="color:#5F5D56">' + esc(iv.meet_url) + '</a></p>'
      : '') +
    '</div>';
}

function reminderText_(iv) {
  const virtual = iv.mode === 'virtual';
  return 'Hi ' + iv.applicant_name + ',\n\n' +
    'Just a reminder: your tutor interview with Mindset2Learn starts soon.\n\n' +
    'When: ' + whenText_(iv) + ' (Eastern Time)\n' +
    (virtual
      ? 'Where: Google Meet, ' + iv.meet_url + '\nWhen you open the link, click "Ask to join" and your interviewer will let you in.\n\n'
      : 'Where: ' + OFFICE + '\n\n') +
    'Running late or can’t make it? Just reply to this email.\n\n' +
    'See you soon!\n' + (iv.sender_name ? iv.sender_name + '\n' + FROM_NAME : 'The Mindset2Learn team');
}

// ---------- Tutor Map pins (migration 026) ----------

/**
 * A tutor added or given a new address on the Tutors page has no map pin
 * yet. This looks up where each one is (Google's free lookup, the same one
 * the old Sheet used) and saves the spot. Runs inside sendConfirmations.
 */
function findMapPins_(secret) {
  const call = (fn, args) => UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify(Object.assign({ p_secret: secret }, args)),
    muteHttpExceptions: true,
  });
  const res = call('claim_geocodes', {});
  if (res.getResponseCode() === 404) return; // migration 026 not run yet
  if (res.getResponseCode() >= 300) {
    console.error('Map pins: Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    return;
  }
  const list = JSON.parse(res.getContentText() || '[]') || [];
  if (!list.length) return;
  const geocoder = Maps.newGeocoder().setRegion('us');
  const rows = list.map((t) => {
    let lat = null;
    let lng = null;
    try {
      const found = geocoder.geocode(t.address);
      const spot = found.status === 'OK' && found.results[0] && found.results[0].geometry.location;
      if (spot) { lat = spot.lat; lng = spot.lng; }
    } catch (err) {
      console.error('Map pins: lookup failed for one address: ' + err);
    }
    return { id: t.id, address: t.address, lat: lat, lng: lng };
  });
  const saved = call('save_geocodes', { p_rows: rows });
  if (saved.getResponseCode() >= 300) console.error('Map pins: saving said ' + saved.getResponseCode() + ': ' + saved.getContentText());
  else console.log('Map pins: looked up ' + rows.length + ', found ' + rows.filter((r) => r.lat != null).length + '.');
}

// ---------- "Your Google Calendar stopped working" (migration 025) ----------

/** One email to a leader whose calendar script hasn't checked in for a day. */
function sendCalendarWarnings_(secret) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/claim_calendar_warnings', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify({ p_secret: secret }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 404) return; // migration 025 not run yet
  if (res.getResponseCode() >= 300) {
    console.error('Calendar warnings: Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    return;
  }
  const list = JSON.parse(res.getContentText() || '[]') || [];
  list.forEach((w) => {
    MailApp.sendEmail({
      to: w.email,
      subject: 'Your Google Calendar stopped working with the Mindset2Learn website',
      name: 'Mindset2Learn Website',
      htmlBody: calendarWarningHtml_(w),
      body: calendarWarningText_(w),
    });
  });
  if (list.length) console.log('Sent ' + list.length + ' calendar warning(s).');
}

function calendarWarningLines_(w) {
  const first = String(w.name || '').trim().split(' ')[0] || 'there';
  const last = w.last_seen_at
    ? 'Your calendar script last checked in on ' + Utilities.formatDate(new Date(w.last_seen_at), TZ, 'EEEE, MMMM d') + ' at ' + Utilities.formatDate(new Date(w.last_seen_at), TZ, 'h:mm a') + '.'
    : 'Your calendar script hasn’t checked in since you made your calendar key.';
  return {
    hi: 'Hi ' + first + ',',
    intro: last + ' Until it’s fixed, applicants can’t book you as the interviewer (you can still be the note taker).',
    steps: [
      'Go to script.google.com, signed in to your own Google account, and open your calendar script.',
      'In the menu at the top, pick setup, then click Run.',
      'If Google asks, click Review permissions, pick your account and click Allow.',
    ],
    after: 'Within 5 minutes your Account page should say "Working". If it still doesn’t, reply to this email.',
  };
}

function calendarWarningHtml_(w) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const m = calendarWarningLines_(w);
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1C1B18;max-width:560px">' +
    '<p style="margin:0 0 4px;color:#F26A1B;font-weight:bold">Google Calendar</p>' +
    '<h2 style="margin:0 0 16px;font-size:22px">Your calendar stopped working with the website</h2>' +
    '<p style="margin:0 0 8px">' + esc(m.hi) + '</p>' +
    '<p style="margin:0 0 16px">' + esc(m.intro) + '</p>' +
    '<p style="margin:0 0 8px;font-weight:bold">To fix it (2 minutes):</p>' +
    '<ol style="margin:0 0 16px;padding-left:22px">' + m.steps.map((t) => '<li style="margin:0 0 6px">' + esc(t) + '</li>').join('') + '</ol>' +
    '<p style="margin:0 0 24px">' + esc(m.after) + '</p>' +
    '<p style="margin:0"><a href="' + ACCOUNT_PAGE + '" style="display:inline-block;padding:11px 27px;border-radius:999px;border:1px solid #1C1B18;color:#1C1B18;font-weight:bold;text-decoration:none">Open my Account page</a></p>' +
    '</div>';
}

function calendarWarningText_(w) {
  const m = calendarWarningLines_(w);
  return m.hi + '\n\n' + m.intro + '\n\nTo fix it (2 minutes):\n' +
    m.steps.map((t, i) => (i + 1) + '. ' + t).join('\n') + '\n\n' + m.after + '\n\nYour Account page: ' + ACCOUNT_PAGE;
}

/**
 * What one leader is told about one change, in plain words.
 * person.was / person.now: 'host', 'notes' or empty (their part before and after).
 * Returns { subject, eyebrow, lines, details } (details: show the interview as it is now).
 */
function leaderChange_(c, person) {
  const first = (n) => String(n || '').trim().split(' ')[0];
  const name = c.applicant_name || 'the applicant';
  const who = first(c.applicant_name) || 'The applicant';
  const actor = c.by_applicant ? who : first(c.actor_name) || 'A leader';
  const virtual = c.mode === 'virtual';
  const was = c.kind === 'interview_moved' ? shortWhen_(c.old_starts_at) : shortWhen_(c.starts_at);
  const now = shortWhen_(c.starts_at);
  const part = (r) => (r === 'host' ? 'the interviewer' : 'the note taker');
  const offCalendar = 'It comes off your Google Calendar within a few minutes. Nothing else to do.';
  const iv = { applicant_name: c.applicant_name, mode: c.mode, host_name: c.host_name, notes_name: c.notes_name };
  const team = (first(c.host_name) || 'Nobody') + (virtual ? ' hosts' : ' interviews') +
    (c.notes_name ? ', ' + first(c.notes_name) + ' takes notes' : '');

  if (c.kind === 'interview_cancelled') {
    return {
      subject: 'Cancelled: ' + name + ', ' + was,
      eyebrow: 'Interview cancelled',
      lines: [
        c.by_applicant ? who + ' cancelled their interview.'
          : !c.email_applicant ? actor + ' deleted ' + who + '’s application, so the interview is cancelled.'
            : actor + ' cancelled it, and we emailed ' + who + ' to let them know.',
        offCalendar,
      ],
    };
  }
  if (c.kind === 'interview_rescheduled') {
    return {
      subject: 'Cancelled: ' + name + ', ' + was,
      eyebrow: 'Interview cancelled',
      lines: [
        actor + ' asked ' + who + ' to pick a new time, so this one is off.',
        'It comes off your Google Calendar within a few minutes. If you’re on the new time ' + who + ' picks, you’ll get another email.',
      ],
    };
  }

  // Moved by the applicant, or a leader changed who's on it
  const moved = c.kind === 'interview_moved';
  if (!person.now) {
    return {
      subject: 'You’re off: ' + name + '’s interview, ' + was,
      eyebrow: 'You’re no longer on this interview',
      lines: moved
        ? [who + ' moved their interview to ' + now + ', and you’re not on the new time.', 'The old time comes off your Google Calendar within a few minutes. Nothing else to do.']
        : [actor + ' changed who’s on it: now ' + team + '.', offCalendar],
    };
  }
  const steps = bookedSteps_(iv, person.now);
  const mine = (person.now === 'host' ? 'You’re the interviewer: ' : 'You’re the note taker: ') + name + ', ' + now;
  if (!person.was) {
    return {
      subject: mine,
      eyebrow: person.now === 'host' ? 'You’re the interviewer' : 'You’re the note taker',
      lines: [moved ? who + ' moved their interview to this time.' : actor + ' added you to this interview.'].concat(steps),
      details: true,
    };
  }
  if (moved) {
    return {
      subject: 'New time: ' + name + ', ' + now,
      eyebrow: 'New time',
      lines: [who + ' moved their interview from ' + was + ' to ' + now + '. Your calendar updates within a few minutes.'].concat(steps),
      details: true,
    };
  }
  if (person.was !== person.now) {
    return {
      subject: 'You’re now ' + part(person.now) + ': ' + name + ', ' + now,
      eyebrow: 'You’re now ' + part(person.now),
      lines: [actor + ' changed who’s on it. You’re now ' + part(person.now) + '.'].concat(steps),
      details: true,
    };
  }
  if (person.now === 'host') {
    return {
      subject: 'New note taker: ' + name + ', ' + now,
      eyebrow: 'New note taker',
      lines: [actor + ' changed the note taker: ' + (c.notes_name ? first(c.notes_name) + ' takes notes now.' : 'nobody is taking notes now.')].concat(steps),
      details: true,
    };
  }
  return {
    subject: 'New interviewer: ' + name + ', ' + now,
    eyebrow: 'New interviewer',
    lines: [actor + ' changed the interviewer: ' + (first(c.host_name) || 'someone else') + ' interviews now.' +
      (virtual ? ' That means a new Google Meet: use the new link below, the old one won’t work.' : '')].concat(steps),
    details: true,
  };
}

function leaderChangeHtml_(c, m) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const row = (k, v) => '<tr><td style="padding:6px 16px 6px 0;color:#5F5D56;vertical-align:top;white-space:nowrap">' + esc(k) +
    '</td><td style="padding:6px 0;color:#1C1B18">' + v + '</td></tr>';
  const virtual = c.mode === 'virtual';
  const meet = m.details && virtual && c.meet_url;
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1C1B18;max-width:560px">' +
    '<p style="margin:0 0 4px;color:#F26A1B;font-weight:bold">' + esc(m.eyebrow) + '</p>' +
    '<h2 style="margin:0 0 16px;font-size:22px">Tutor interview: ' + esc(c.applicant_name) + '</h2>' +
    m.lines.map((t) => '<p style="margin:0 0 8px">' + esc(t) + '</p>').join('') +
    (m.details
      ? '<table style="border-collapse:collapse;margin:16px 0 0">' +
        row('When', esc(whenText_(c)) + ' (Eastern Time)') +
        row('Where', virtual ? 'Google Meet' : esc(OFFICE)) +
        row('Interviewer', esc(c.host_name || '—')) +
        row('Note taker', esc(c.notes_name || 'Nobody')) +
        row('Applicant', esc(c.applicant_name) + ' (' + esc(c.applicant_email) + ')') +
        '</table>'
      : '') +
    '<p style="margin:24px 0">' +
    (meet ? '<a href="' + esc(c.meet_url) + '" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#F26A1B;color:#FFFFFF;font-weight:bold;text-decoration:none;margin:0 8px 8px 0">Open Google Meet</a>' : '') +
    '<a href="' + APPLICATIONS_PAGE + '" style="display:inline-block;padding:11px 27px;border-radius:999px;border:1px solid #1C1B18;color:#1C1B18;font-weight:bold;text-decoration:none">Their application</a>' +
    '</p>' +
    '<p style="margin:0;color:#5F5D56;font-size:13px">Reply to this email to write to the applicant.</p>' +
    '</div>';
}

function leaderChangeText_(c, m) {
  const virtual = c.mode === 'virtual';
  return m.eyebrow + ': ' + c.applicant_name + '\n\n' +
    m.lines.join('\n') + '\n\n' +
    (m.details
      ? 'When: ' + whenText_(c) + ' (Eastern Time)\n' +
        'Where: ' + (virtual ? 'Google Meet' + (c.meet_url ? ', ' + c.meet_url : '') : OFFICE) + '\n' +
        'Interviewer: ' + (c.host_name || '—') + '\n' +
        'Note taker: ' + (c.notes_name || 'Nobody') + '\n' +
        'Applicant: ' + c.applicant_name + ' (' + c.applicant_email + ')\n\n'
      : '') +
    'Their application: ' + APPLICATIONS_PAGE + '\n' +
    'Reply to this email to write to the applicant.';
}

/** A leader's optional note to the applicant, as a quote. */
function noteHtml_(note, from) {
  if (!note) return '';
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const first = String(from || '').trim().split(' ')[0];
  return '<div style="margin:0 0 16px;padding:12px 16px;border-left:3px solid #F26A1B">' +
    (first ? '<p style="margin:0 0 4px;color:#5F5D56;font-size:13px">A note from ' + esc(first) + '</p>' : '') +
    '<p style="margin:0;white-space:pre-wrap">' + esc(note) + '</p></div>';
}

function noteText_(note, from) {
  if (!note) return '';
  const first = String(from || '').trim().split(' ')[0];
  return (first ? 'A note from ' + first + ':\n' : '') + note + '\n\n';
}

/** The applicant's "cancelled" email: a leader cancelled it, or they did. */
function cancelHtml_(c) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const p = (html) => '<p style="margin:0 0 16px">' + html + '</p>';
  const from = c.by_applicant ? c.sender_name : c.actor_name;
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1C1B18;max-width:560px">' +
    p('Hi ' + esc(c.applicant_name) + ',') +
    (c.by_applicant
      ? p('Your tutor interview on ' + esc(whenText_(c)) + ' (Eastern Time) is cancelled, as you asked.') +
        p('If you change your mind or have any questions, just reply to this email.')
      : p('We’re sorry, but we had to cancel your tutor interview on ' + esc(whenText_(c)) + ' (Eastern Time).') +
        noteHtml_(c.note, c.actor_name) +
        p('If you have any questions, just reply to this email.')) +
    '<p style="margin:0">Best,<br>' + (from ? esc(from) + '<br>' + FROM_NAME : 'The Mindset2Learn team') + '</p>' +
    '</div>';
}

function cancelText_(c) {
  const from = c.by_applicant ? c.sender_name : c.actor_name;
  return 'Hi ' + c.applicant_name + ',\n\n' +
    (c.by_applicant
      ? 'Your tutor interview on ' + whenText_(c) + ' (Eastern Time) is cancelled, as you asked.\n\n' +
        'If you change your mind or have any questions, just reply to this email.\n\n'
      : 'We’re sorry, but we had to cancel your tutor interview on ' + whenText_(c) + ' (Eastern Time).\n\n' +
        noteText_(c.note, c.actor_name) +
        'If you have any questions, just reply to this email.\n\n') +
    'Best,\n' + (from ? from + '\n' + FROM_NAME : 'The Mindset2Learn team');
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- The invite email ----------

function signOff_(inv) {
  return inv.sender_name ? [inv.sender_name, FROM_NAME] : ['The Mindset2Learn team'];
}

function inviteHtml_(inv, link, by) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const p = (html) => '<p style="margin:0 0 16px">' + html + '</p>';
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1C1B18;max-width:560px">' +
    p('Hi ' + esc(inv.applicant_name) + ',') +
    (inv.moved_from
      ? p('We need to move your tutor interview on ' + esc(shortWhen_(inv.moved_from)) + '. Sorry about that!') +
        noteHtml_(inv.note, inv.sender_name) +
        p('Please pick a new time for your 45-minute interview. You can meet us in person at our Fairfax office or virtually on Google Meet.')
      : p('Thanks for applying to tutor with Mindset2Learn! We’d love to meet you.') +
        p('Please pick a time for a 45-minute interview. You can meet us in person at our Fairfax office or virtually on Google Meet.')) +
    '<p style="margin:24px 0">' +
    '<a href="' + esc(link) + '" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#F26A1B;color:#FFFFFF;font-weight:bold;text-decoration:none">' + (inv.moved_from ? 'Pick a new time' : 'Pick a time') + '</a>' +
    '</p>' +
    p('Please pick a time by <b>' + esc(by) + '</b>. After that, the link stops working.') +
    p('This link is just for you, so please don’t share it. If none of the times work, reply to this email and we’ll figure something out.') +
    '<p style="margin:0">Best,<br>' + signOff_(inv).map(esc).join('<br>') + '</p>' +
    '<p style="margin:24px 0 0;font-size:13px;color:#5F5D56">If the button doesn’t work, copy this link into your browser:<br>' +
    '<a href="' + esc(link) + '" style="color:#5F5D56;word-break:break-all">' + esc(link) + '</a></p>' +
    '</div>';
}

function inviteText_(inv, link, by) {
  return 'Hi ' + inv.applicant_name + ',\n\n' +
    (inv.moved_from
      ? 'We need to move your tutor interview on ' + shortWhen_(inv.moved_from) + '. Sorry about that!\n\n' +
        noteText_(inv.note, inv.sender_name) +
        'Please pick a new time for your 45-minute interview. You can meet us in person at our Fairfax office or virtually on Google Meet.\n\n' +
        'Pick a new time: ' + link + '\n\n'
      : 'Thanks for applying to tutor with Mindset2Learn! We’d love to meet you.\n\n' +
        'Please pick a time for a 45-minute interview. You can meet us in person at our Fairfax office or virtually on Google Meet.\n\n' +
        'Pick a time: ' + link + '\n\n') +
    'Please pick a time by ' + by + '. After that, the link stops working.\n\n' +
    'This link is just for you, so please don’t share it. If none of the times work, reply to this email and we’ll figure something out.\n\n' +
    'Best,\n' + signOff_(inv).join('\n');
}
