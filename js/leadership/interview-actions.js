// Reschedule / Change who / Cancel for an upcoming interview (migration 024).
// Shared by Interviews (Upcoming interviews) and Applications (the opened
// row). Every action asks first in a popup, and "Keep" is the default.
//   • Cancel: it comes off the calendars; the applicant is emailed (with an
//     optional note).
//   • Reschedule: cancels it and emails the applicant a new link to pick
//     another time (with an optional note).
//   • Change who: pick the interviewer and the note taker. Only leaders
//     whose calendar is working can be the interviewer; anyone already in
//     another interview then can't be picked.
// Any leader can do this on any upcoming interview; the others get a
// notification and an email from the company script.
window.M2L_IVACT = (() => {
  'use strict';

  const TZ = 'America/New_York';
  const WHEN = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });
  const TIME = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  const when = (iv) => `${WHEN.format(new Date(iv.starts_at))} at ${TIME.format(new Date(iv.starts_at))}`;
  const modeText = (iv) => (iv.mode === 'virtual' ? 'Virtual (Google Meet)' : 'In person at the office');
  const firstOf = (name) => String(name || '').trim().split(' ')[0] || 'them';

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // Asks the company email script to send the emails now instead of at its
  // next 5-minute check. It sends nothing it wasn't going to send anyway.
  function pingEmails() {
    if (!window.M2L_EMAIL_URL) return;
    fetch(window.M2L_EMAIL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'check' }),
    }).catch(() => {});
  }

  // ---------- The popup (one, reused) ----------
  let dialog = null;
  let busy = false;
  function popup() {
    if (dialog) return dialog;
    dialog = el('dialog', 'lead-dialog lead-dialog--iv');
    dialog.setAttribute('aria-labelledby', 'iv-act-title');
    dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); }); // Escape
    dialog.addEventListener('click', (e) => { if (e.target === dialog && !busy) dialog.close(); }); // click outside the box
    document.body.append(dialog);
    return dialog;
  }
  // Fills the popup: title, then the given parts, then the error line and buttons
  function open(title, parts, buttons) {
    const d = popup();
    const h = el('h2', 'lead-panel-title', title);
    h.id = 'iv-act-title';
    const error = el('p', 'lead-dialog-error');
    error.setAttribute('role', 'alert');
    const actions = el('div', 'lead-dialog-actions');
    actions.append(...buttons);
    d.replaceChildren(h, ...parts, error, actions);
    if (!d.open) d.showModal();
    return error;
  }
  function button(cls, text, onClick) {
    const b = el('button', `btn ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  const keepButton = (text) => button('btn-secondary', text, () => { if (!busy) dialog.close(); });
  // The optional note for the applicant's email
  function noteField(iv) {
    const field = el('div', 'field lead-iv-note');
    const id = `iv-note-${Date.now()}`;
    const label = el('label', null, `Add a note to ${firstOf(iv.applicant_name)}’s email (optional)`);
    label.htmlFor = id;
    const box = el('textarea');
    box.id = id;
    box.rows = 3;
    box.maxLength = 1000;
    box.placeholder = 'For example: Sorry about this! Something came up on our end.';
    field.append(label, box);
    return { field, value: () => box.value.trim() };
  }
  // Busy text goes in the button; the other buttons wait too
  function working(btn, text) {
    busy = Boolean(text);
    dialog.querySelectorAll('button').forEach((b) => { if (b !== btn) b.disabled = busy; });
    window.M2L.setBusy(btn, text || null);
  }
  const explain = (error) => (error && error.code === '22023' && error.message)
    || (error && (error.code === 'PGRST202' || error.code === '42883') ? 'Run migration 024 in Supabase to turn this on.' : '')
    || 'That didn’t work. Check your connection and try again.';

  // ---------- Cancel ----------
  function askCancel(client, iv, done) {
    const who = firstOf(iv.applicant_name);
    const note = noteField(iv);
    const go = button('btn-danger', 'Cancel interview', async () => {
      working(go, 'Cancelling…');
      const { error } = await client.rpc('cancel_interview', { p_id: iv.id, p_note: note.value() || null });
      working(go, null);
      if (error) { err.textContent = explain(error); return; }
      pingEmails();
      dialog.close();
      done();
    });
    const keep = keepButton('Keep interview');
    const err = open(`Cancel ${who}’s interview?`, [
      el('p', 'lead-dialog-text', `${when(iv)} · ${modeText(iv)}. It comes off the calendars within 5 minutes, and we email ${who} that it’s cancelled.`),
      note.field,
    ], [keep, go]);
    keep.focus();
  }

  // ---------- Reschedule ----------
  function askReschedule(client, iv, done) {
    const who = firstOf(iv.applicant_name);
    const note = noteField(iv);
    const go = button('btn-primary', 'Send new link', async () => {
      working(go, 'Sending…');
      const { data, error } = await client.rpc('reschedule_interview', { p_id: iv.id, p_note: note.value() || null });
      if (error || !data || !data.length) {
        working(go, null);
        err.textContent = explain(error);
        return;
      }
      const emailed = await window.M2L_INVITES.emailToken(client, data[0].token);
      working(go, null);
      pingEmails();
      done();
      showLink(iv, window.M2L_INVITES.linkFor(data[0].token), emailed);
    });
    const keep = keepButton('Keep interview');
    const err = open(`Ask ${who} to pick a new time?`, [
      el('p', 'lead-dialog-text', `This cancels ${when(iv)} and emails ${iv.applicant_email} a new link to pick another time. It comes off the calendars within 5 minutes.`),
      note.field,
    ], [keep, go]);
    keep.focus();
  }
  // After a reschedule: the new link, to copy if the email didn't go out
  function showLink(iv, link, emailed) {
    const box = el('div', 'lead-invite-link');
    const row = el('div', 'lead-invite-link-row');
    const input = el('input');
    input.type = 'text';
    input.readOnly = true;
    input.value = link;
    input.setAttribute('aria-label', 'New booking link');
    const copy = el('button', 'btn btn-secondary', 'Copy link');
    copy.type = 'button';
    window.M2L_INVITES.copyButton(copy, input);
    row.append(input, copy);
    box.append(el('p', 'lead-invite-link-note', emailed === 'sent'
      ? `New link emailed to ${iv.applicant_email}. Here’s the same link in case they can’t find it.`
      : `The interview is cancelled, but the email didn’t go through. Copy this link and send it to ${iv.applicant_email} yourself.`), row);
    const ok = keepButton('Done');
    ok.className = 'btn btn-primary';
    open(emailed === 'sent' ? 'New link sent' : 'New link ready', [box], [ok]);
    ok.focus();
  }

  // ---------- Change who ----------
  async function askPeople(client, iv, done, team) {
    const who = firstOf(iv.applicant_name);
    const virtual = iv.mode === 'virtual';
    const save = button('btn-primary', 'Save changes', () => {});
    const keep = keepButton('Keep as is');
    save.disabled = true;
    const body = el('div', 'lead-iv-people');
    body.append(el('p', 'lead-dialog-text', 'Loading the team…'));
    let err = open(`Who’s on ${who}’s interview?`, [
      el('p', 'lead-dialog-text', `${when(iv)} · ${modeText(iv)}`),
      body,
    ], [keep, save]);
    keep.focus();

    const { data, error } = await client.rpc('interview_people', { p_id: iv.id });
    if (!dialog.open) return;
    if (error || !data) {
      body.replaceChildren();
      err.textContent = explain(error);
      return;
    }
    const people = data;
    const byId = new Map(people.map((p) => [p.user_id, p]));
    const name = (id) => (byId.get(id) ? firstOf(byId.get(id).full_name) : team.firstName(id));
    let host = iv.leader_id;
    let notes = iv.note_taker_id || '';

    const hostGroup = el('div', 'lead-pick');
    const notesGroup = el('div', 'lead-pick');
    const effect = el('p', 'lead-dialog-text lead-iv-effect');
    function chip(group, value, label, why, disabled) {
      const opt = el('label', 'lead-pick-opt');
      const input = el('input');
      input.type = 'radio';
      input.name = group;
      input.value = value;
      input.disabled = disabled;
      const face = el('span');
      face.append(el('b', null, label));
      if (why) face.append(el('small', null, why));
      opt.append(input, face);
      return opt;
    }
    function draw() {
      hostGroup.replaceChildren();
      notesGroup.replaceChildren();
      people.forEach((p) => {
        const mineNow = p.user_id === iv.leader_id || p.user_id === iv.note_taker_id;
        const busyThen = p.busy && !mineNow;
        // Tutoring (or driving to or from it) then: can't be picked, unless already on it
        const tutoringThen = p.tutoring && !mineNow;
        const taken = busyThen ? 'In another interview' : tutoringThen ? 'Tutoring then' : '';
        const why = taken || (!p.connected ? 'Calendar not working' : !p.free ? 'Not marked free' : '');
        hostGroup.append(chip('iv-host', p.user_id, firstOf(p.full_name), why, !!taken || !p.connected));
        const notesWhy = p.user_id === host ? 'Interviewer' : taken || (!p.free ? 'Not marked free' : '');
        notesGroup.append(chip('iv-notes', p.user_id, firstOf(p.full_name), notesWhy, !!taken || p.user_id === host));
      });
      notesGroup.append(chip('iv-notes', '', 'Nobody', '', false));
      const h = hostGroup.querySelector(`input[value="${host}"]`);
      if (h) h.checked = true;
      const n = notesGroup.querySelector(`input[value="${notes}"]`);
      if (n) n.checked = true;

      // What saving will do, in plain words
      const changed = host !== iv.leader_id || notes !== (iv.note_taker_id || '');
      save.disabled = !changed;
      const lines = [];
      if (!changed) lines.push('Pick who should interview and who should take notes.');
      else {
        lines.push(host !== iv.leader_id && virtual
          ? `${who} gets an email with a new Google Meet link (a new interviewer means a new Meet).`
          : `${who} isn’t emailed: nothing changes for them.`);
        lines.push('Everyone whose part changes gets an email, and the calendars update within 5 minutes.');
        const notFree = [host, notes].filter((id) => id && byId.get(id) && !byId.get(id).free
          && id !== iv.leader_id && id !== iv.note_taker_id);
        if (notFree.length) lines.push(`Heads up: ${notFree.map(name).join(' and ')} ${notFree.length > 1 ? 'aren’t' : 'isn’t'} marked free then.`);
      }
      effect.textContent = lines.join(' ');
    }
    hostGroup.addEventListener('change', (e) => {
      const was = host;
      host = e.target.value;
      // Picked the note taker as interviewer: they swap
      if (notes === host) notes = byId.get(was) && !(byId.get(was).busy && was !== iv.leader_id && was !== iv.note_taker_id) ? was : '';
      err.textContent = '';
      draw();
    });
    notesGroup.addEventListener('change', (e) => { notes = e.target.value; err.textContent = ''; draw(); });

    const section = (label, group) => {
      const box = el('fieldset', 'lead-pick-set');
      box.append(el('legend', null, label), group);
      return box;
    };
    body.replaceChildren(section(virtual ? 'Interviewer (hosts the Meet)' : 'Interviewer', hostGroup), section('Note taker', notesGroup), effect);
    draw();

    save.addEventListener('click', async () => {
      working(save, 'Saving…');
      const { error: saveError } = await client.rpc('change_interview_people', {
        p_id: iv.id, p_interviewer: host, p_note_taker: notes || null,
      });
      working(save, null);
      if (saveError) { err.textContent = explain(saveError); draw(); return; }
      pingEmails();
      dialog.close();
      done();
    });
  }

  // ---------- The three buttons ----------
  // iv: { id, applicant_name, applicant_email, leader_id, note_taker_id, mode, starts_at }
  // done(): called after a change, to redraw the list
  function buttons(client, iv, { team, done }) {
    const wrap = el('div', 'lead-iv-actions');
    const make = (label, tip, fn) => {
      const b = el('button', 'lead-resume lead-iv-act', label);
      b.type = 'button';
      b.dataset.tip = tip;
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      return b;
    };
    wrap.append(
      make('Reschedule', `Cancel this time and email ${firstOf(iv.applicant_name)} a link to pick a new one`, () => askReschedule(client, iv, done)),
      make('Change who', 'Change the interviewer or the note taker', () => askPeople(client, iv, done, team)),
      make('Cancel', 'Cancel this interview', () => askCancel(client, iv, done)),
    );
    return wrap;
  }

  return { buttons };
})();
