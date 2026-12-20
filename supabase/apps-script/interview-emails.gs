/**
 * Mindset2Learn: interview emails (Google Apps Script)
 *
 * Runs in the COMPANY Gmail (mindset2learntutoring@gmail.com) as its own
 * project at script.google.com, deployed as a Web app. Emails are sent
 * from that account; when an applicant hits Reply, the reply goes to the
 * leader who sent the invite.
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
 * And when a family sends the "Get Started" form, it emails all leaders
 * "New family inquiry" (migration 023).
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
  const mail = {
    to: inv.applicant_email,
    subject: 'Pick a time for your Mindset2Learn interview',
    name: FROM_NAME,
    htmlBody: inviteHtml_(inv, link),
    body: inviteText_(inv, link),
  };
  if (inv.sender_email) mail.replyTo = inv.sender_email;
  MailApp.sendEmail(mail);

  rpc_('mark_invite_emailed', { p_token: token }, jwt);
  return { ok: true };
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
      const mail = {
        to: iv.applicant_email,
        subject: 'You’re booked: Mindset2Learn interview on ' + Utilities.formatDate(start, TZ, 'EEEE, MMMM d') + ' at ' + Utilities.formatDate(start, TZ, 'h:mm a'),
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
    sendBookingEmails_(secret);
    sendInquiryAlerts_(secret);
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

// ---------- "New family inquiry" email to leaders (migration 023) ----------

const INQUIRIES_PAGE = 'https://mindset2learn.com/leadership/inquiries';

/** Emails all leaders about each new "Get Started" form. Runs inside sendConfirmations. */
function sendInquiryAlerts_(secret) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/claim_inquiry_alerts', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify({ p_secret: secret }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 404) return; // not in the database yet
  if (res.getResponseCode() >= 300) {
    console.error('Inquiry emails: Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    return;
  }
  const out = JSON.parse(res.getContentText() || '{}') || {};
  const to = (out.to || []).join(',');
  const list = out.inquiries || [];
  if (!to) return;
  list.forEach((q) => {
    const name = (q.first_name + ' ' + q.last_name).trim();
    MailApp.sendEmail({
      to: to,
      subject: 'New family inquiry: ' + name,
      name: 'Mindset2Learn Website',
      replyTo: q.email, // Reply writes to the family
      htmlBody: inquiryHtml_(q, name),
      body: inquiryText_(q, name),
    });
  });
  console.log('Told leaders about ' + list.length + ' new inquiry(s).');
}

/** The details in the inquiry email, in order. */
function inquiryDetails_(q) {
  const d = String(q.phone || '').replace(/\D/g, '');
  return [
    ['Phone', d.length === 10 ? d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6) : (q.phone || '—')],
    ['Email', q.email],
    ['Address', q.address || '—'],
    ['Sent', Utilities.formatDate(new Date(q.created_at), TZ, 'EEE, MMM d, h:mm a') + ' (Eastern Time)'],
  ];
}

function inquiryHtml_(q, name) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rows = inquiryDetails_(q).map(([k, v]) =>
    '<tr><td style="padding:6px 16px 6px 0;color:#5F5D56;vertical-align:top;white-space:nowrap">' + esc(k) +
    '</td><td style="padding:6px 0;color:#1C1B18">' + esc(v) + '</td></tr>').join('');
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1C1B18;max-width:560px">' +
    '<p style="margin:0 0 4px;color:#F26A1B;font-weight:bold">New family inquiry</p>' +
    '<h2 style="margin:0 0 16px;font-size:22px">' + esc(name) + '</h2>' +
    '<p style="margin:0 0 16px">They filled in the Get Started form. Give them a call for their free consultation.</p>' +
    '<table style="border-collapse:collapse">' + rows + '</table>' +
    (q.message ? '<p style="margin:16px 0 4px;color:#5F5D56">Their message</p><p style="margin:0;white-space:pre-wrap">' + esc(q.message) + '</p>' : '') +
    '<p style="margin:24px 0">' +
    '<a href="' + INQUIRIES_PAGE + '" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#F26A1B;color:#FFFFFF;font-weight:bold;text-decoration:none">Open Inquiries</a>' +
    '</p>' +
    '<p style="margin:0;color:#5F5D56;font-size:13px">Reply to this email to write to the family.</p>' +
    '</div>';
}

function inquiryText_(q, name) {
  return 'New family inquiry: ' + name + '\n\n' +
    'They filled in the Get Started form. Give them a call for their free consultation.\n\n' +
    inquiryDetails_(q).map(([k, v]) => k + ': ' + v).join('\n') +
    (q.message ? '\n\nTheir message:\n' + q.message : '') +
    '\n\nOpen Inquiries: ' + INQUIRIES_PAGE +
    '\nReply to this email to write to the family.';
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

function confirmHtml_(iv) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const p = (html) => '<p style="margin:0 0 16px">' + html + '</p>';
  const row = (k, v) => '<tr><td style="padding:6px 16px 6px 0;color:#5F5D56;vertical-align:top;white-space:nowrap">' + k +
    '</td><td style="padding:6px 0;color:#1C1B18">' + v + '</td></tr>';
  const virtual = iv.mode === 'virtual';
  const maps = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(OFFICE);
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1C1B18;max-width:560px">' +
    p('Hi ' + esc(iv.applicant_name) + ',') +
    p('You’re all set for your tutor interview with Mindset2Learn. It takes about 45 minutes.') +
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
    p('Need to change the time? Just reply to this email.') +
    '<p style="margin:0">See you soon!<br>' + esc(iv.sender_name ? iv.sender_name : 'The Mindset2Learn team') +
    (iv.sender_name ? '<br>' + FROM_NAME : '') + '</p>' +
    (virtual
      ? '<p style="margin:24px 0 0;font-size:13px;color:#5F5D56">Meet link: <a href="' + esc(iv.meet_url) + '" style="color:#5F5D56">' + esc(iv.meet_url) + '</a></p>'
      : '') +
    '</div>';
}

function confirmText_(iv) {
  const virtual = iv.mode === 'virtual';
  return 'Hi ' + iv.applicant_name + ',\n\n' +
    'You’re all set for your tutor interview with Mindset2Learn. It takes about 45 minutes.\n\n' +
    'When: ' + whenText_(iv) + ' (Eastern Time)\n' +
    'Add to my calendar: ' + calendarLink_(iv) + '\n' +
    (virtual
      ? 'Where: Google Meet, ' + iv.meet_url + '\nWhen you open the link, click "Ask to join" and your interviewer will let you in.\n\n'
      : 'Where: ' + OFFICE + '\n\n') +
    'Need to change the time? Just reply to this email.\n\n' +
    'See you soon!\n' + (iv.sender_name ? iv.sender_name + '\n' + FROM_NAME : 'The Mindset2Learn team');
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- The invite email ----------

function signOff_(inv) {
  return inv.sender_name ? [inv.sender_name, FROM_NAME] : ['The Mindset2Learn team'];
}

function inviteHtml_(inv, link) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const p = (html) => '<p style="margin:0 0 16px">' + html + '</p>';
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1C1B18;max-width:560px">' +
    p('Hi ' + esc(inv.applicant_name) + ',') +
    p('Thanks for applying to tutor with Mindset2Learn! We’d love to meet you.') +
    p('Please pick a time for a 45-minute interview. You can meet us in person at our Fairfax office or virtually on Google Meet.') +
    '<p style="margin:24px 0">' +
    '<a href="' + esc(link) + '" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#F26A1B;color:#FFFFFF;font-weight:bold;text-decoration:none">Pick a time</a>' +
    '</p>' +
    p('This link is just for you, so please don’t share it. If none of the times work, reply to this email and we’ll figure something out.') +
    '<p style="margin:0">Best,<br>' + signOff_(inv).map(esc).join('<br>') + '</p>' +
    '<p style="margin:24px 0 0;font-size:13px;color:#5F5D56">If the button doesn’t work, copy this link into your browser:<br>' +
    '<a href="' + esc(link) + '" style="color:#5F5D56;word-break:break-all">' + esc(link) + '</a></p>' +
    '</div>';
}

function inviteText_(inv, link) {
  return 'Hi ' + inv.applicant_name + ',\n\n' +
    'Thanks for applying to tutor with Mindset2Learn! We’d love to meet you.\n\n' +
    'Please pick a time for a 45-minute interview. You can meet us in person at our Fairfax office or virtually on Google Meet.\n\n' +
    'Pick a time: ' + link + '\n\n' +
    'This link is just for you, so please don’t share it. If none of the times work, reply to this email and we’ll figure something out.\n\n' +
    'Best,\n' + signOff_(inv).join('\n');
}
