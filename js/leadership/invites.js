// Interview invites, shared by Appointments (the "Invite an applicant" form)
// and Applications (the invite button on each row). Reschedule
// (interview-actions.js) uses the same email for its new link.
// Makes the applicant's private booking link and emails it to them from the
// company Gmail (interview-emails Apps Script). The link is shown too, so it
// can be copied if the email isn't set up or doesn't go through.
window.M2L_INVITES = (() => {
  'use strict';

  // The applicant's booking page. Live Server on this PC needs the .html.
  const BOOKING_PAGE = ['localhost', '127.0.0.1'].includes(location.hostname) ? '/interview.html' : '/interview';

  // Asks the Apps Script to email the invite. The script checks with Supabase,
  // using this leader's sign-in, that the invite is real before sending.
  async function emailInvite(client, token) {
    const url = window.M2L_EMAIL_URL || '';
    if (!url) return 'off';
    try {
      const { data } = await client.auth.getSession();
      const jwt = data.session && data.session.access_token;
      if (!jwt) return 'failed';
      // text/plain keeps this a "simple" request, which Apps Script can answer
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'invite', access_token: jwt, token }),
      });
      const out = await res.json();
      return out.ok ? 'sent' : 'failed';
    } catch {
      return 'failed';
    }
  }

  // Returns { error } or { link, emailed: 'sent'|'failed'|'off', note }
  async function send(client, name, email) {
    const { data, error } = await client.rpc('create_interview_invite', { p_name: name, p_email: email });
    if (error || !data || !data.length) {
      return {
        error: error && (error.code === 'PGRST202' || error.code === '42883')
          ? 'Run migration 009 in Supabase to turn this on.'
          : 'Couldn’t create the invite. Check your connection and try again.',
      };
    }
    const token = data[0].token;
    const emailed = await emailInvite(client, token);
    const note = {
      sent: `Invite emailed to ${email}. Here’s the same link in case they can’t find it. Any older link for this email no longer works.`,
      failed: `The invite for ${name} is ready, but the email didn’t go through. Copy this link and send it to ${email} yourself. Any older link for this email no longer works.`,
      off: `Invite for ${name} is ready. Email isn’t set up yet, so copy this link and send it to ${email} yourself. Any older link for this email no longer works.`,
    }[emailed];
    window.M2L_APP.refreshNotifications();
    return { link: linkFor(token), emailed, note };
  }

  const linkFor = (token) => `${location.origin}${BOOKING_PAGE}?t=${encodeURIComponent(token)}`;

  // "Copy link" button next to a read-only link box
  function copyButton(btn, input) {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(input.value);
      } catch {
        input.select();
        document.execCommand('copy');
      }
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = 'Copy link'; }, 1600);
    });
    input.addEventListener('focus', () => input.select());
  }

  return { send, copyButton, emailToken: emailInvite, linkFor };
})();
