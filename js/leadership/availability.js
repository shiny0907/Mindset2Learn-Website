// A tutor's availability (migration 032), shared by the tutor page (/tutor/)
// and the tutor profile: the most hours a week they can tutor, whether they
// can take more students, and a week grid of the hours they're free (the
// Apply page's grid). Their own sessions show yellow, with the driving time
// around in-person ones in gray. Edit opens a popup with the same grid to
// click or drag.
//
// M2L_AVAIL.setup({ root, ask, you, canEdit, save }) → { render(tutor, ownClients) }
//   root: the panel ([data-avail-sub], [data-avail-facts], [data-avail-view],
//         [data-avail-legend], [data-avail-edit])
//   you: true on the tutor's own page ("you"), false on the profile ("they")
//   save({ free_hours, max_hours, taking }) → null when saved, or a message
window.M2L_AVAIL = (() => {
  'use strict';

  const L = window.M2L_LISTS;
  const { el } = L;
  const SHORT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
  const X_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  // The popup, made here so both pages have the same one
  function makeDialog(you) {
    const dialog = el('dialog', 'lead-dialog lead-dialog--form lead-avail-dialog');
    dialog.setAttribute('aria-labelledby', 'avail-form-title');
    dialog.innerHTML = `
      <form class="lead-list-form" novalidate>
        <div class="lead-form-head">
          <h2 class="lead-panel-title" id="avail-form-title" data-title>Edit availability</h2>
          <button type="button" class="lead-row-btn lead-dialog-x" aria-label="Close" data-form-x>${X_ICON}</button>
        </div>
        <div class="lead-form-body" data-form-body>
          <div class="lead-list-fields">
            <div class="field">
              <label for="avail-max">Most hours a week ${you ? 'you' : 'they'} can tutor</label>
              <input id="avail-max" name="max_hours" type="number" inputmode="numeric" min="0" max="60" step="1" placeholder="10">
            </div>
            <fieldset class="field lead-list-wide lead-list-pick">
              <legend>${you ? 'Can you' : 'Can they'} take more students?</legend>
              <div class="chips lead-list-chips">
                <label class="chip"><input type="radio" name="taking" value="yes"><span>${you ? 'Yes, I can take more' : 'Can take more'}</span></label>
                <label class="chip"><input type="radio" name="taking" value="no"><span>${you ? 'No, I’m full' : 'Full right now'}</span></label>
                <label class="chip"><input type="radio" name="taking" value="unset"><span>${you ? 'Not sure yet' : 'Not set yet'}</span></label>
              </div>
            </fieldset>
            <fieldset class="field lead-list-wide">
              <legend>When ${you ? 'you’re' : 'they’re'} free to tutor</legend>
              <p class="avail-tip">Click or drag the hours. Yellow boxes are ${you ? 'your' : 'their'} sessions; gray is driving time around in-person ones.</p>
              <div data-grid></div>
              <div class="avail-foot">
                <span class="avail-count" data-count></span>
                <button type="button" class="avail-clear" data-clear>Clear all</button>
              </div>
              <div class="lead-avail-foot" data-key></div>
            </fieldset>
          </div>
        </div>
        <div class="lead-form-foot">
          <p class="lead-dialog-error" role="alert" data-form-error></p>
          <div class="lead-dialog-actions">
            <button type="button" class="btn btn-secondary" data-form-cancel>Cancel</button>
            <button type="submit" class="btn btn-primary" data-form-save>Save changes</button>
          </div>
        </div>
      </form>`;
    document.querySelector('main').append(dialog);
    return dialog;
  }

  function setup({ root, ask, you, canEdit, save }) {
    const q = (s) => root.querySelector(s);
    const dialog = makeDialog(you);
    const form = dialog.querySelector('form');
    const saveBtn = form.querySelector('[data-form-save]');
    const cancelBtn = form.querySelector('[data-form-cancel]');
    const errorEl = form.querySelector('[data-form-error]');
    const countEl = form.querySelector('[data-count]');
    let grid = null;
    let busy = false;
    let now = null; // { t, clients } as last drawn

    const countText = () => {
      const n = grid ? grid.get().length : 0;
      countEl.textContent = n ? `${n} hour${n === 1 ? '' : 's'} a week picked` : 'No hours picked yet';
    };
    const values = () => {
      const max = form.elements.max_hours.value.trim();
      return {
        free_hours: grid ? grid.get() : [],
        max_hours: max ? Number(max) : null,
        taking: form.elements.taking.value === 'unset' ? null : form.elements.taking.value,
      };
    };
    const popup = L.formPopup({ dialog, state: () => JSON.stringify(values()), ask, busy: () => busy });
    form.querySelector('[data-clear]').addEventListener('click', () => { if (grid) grid.clear(); });
    form.elements.max_hours.addEventListener('input', () => form.elements.max_hours.closest('.field').classList.remove('has-error'));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const v = values();
      const maxBox = form.elements.max_hours;
      if (v.max_hours != null && !(Number.isInteger(v.max_hours) && v.max_hours >= 0 && v.max_hours <= 60)) {
        maxBox.closest('.field').classList.add('has-error');
        errorEl.textContent = 'Hours a week: a whole number from 0 to 60.';
        maxBox.focus();
        return;
      }
      busy = true;
      cancelBtn.disabled = true;
      window.M2L.setBusy(saveBtn, 'Saving…');
      errorEl.textContent = '';
      const problem = await save(v);
      busy = false;
      cancelBtn.disabled = false;
      window.M2L.setBusy(saveBtn, null);
      if (problem) { errorEl.textContent = problem; return; }
      dialog.close();
    });

    function open() {
      if (!now) return;
      const { t, clients } = now;
      const name = t.nickname || t.name.split(' ')[0];
      form.querySelector('[data-title]').textContent = you ? 'Edit your availability' : `Edit ${name}’s availability`;
      form.elements.max_hours.value = t.max_hours ?? '';
      form.elements.taking.value = t.taking_clients === true ? 'yes' : t.taking_clients === false ? 'no' : 'unset';
      const busyMap = L.busyHours(clients);
      grid = L.hourGrid(form.querySelector('[data-grid]'), { free: t.free_hours || [], busy: busyMap, editable: true, onChange: countText });
      L.hourKey(form.querySelector('[data-key]'), busyMap, you ? 'You’re free' : 'Free');
      countText();
      form.querySelectorAll('.field.has-error').forEach((x) => x.classList.remove('has-error'));
      errorEl.textContent = '';
      dialog.showModal();
      popup.opened();
      form.elements.max_hours.focus();
    }

    const editBtn = q('[data-avail-edit]');
    if (canEdit) editBtn.addEventListener('click', open);
    else { editBtn.disabled = true; editBtn.title = 'Only the tutor can use this'; }

    // The panel: numbers, then the grid and its key
    function render(t, clients) {
      now = { t, clients };
      if (dialog.open) return; // don't redraw under someone editing
      const booked = L.bookedHours(clients);
      let hours = `${L.hoursText(booked)} booked`;
      if (t.max_hours != null) {
        const open = Math.max(0, t.max_hours - booked);
        hours = `${L.hoursText(booked)} booked of ${t.max_hours} · ${open ? `${L.hoursText(open)} open` : 'full'}`;
      } else hours += ` · most hours not set yet`;
      const updated = t.availability_updated_at ? SHORT.format(new Date(t.availability_updated_at))
        : t.free_hours ? `Not yet: these are from ${you ? 'your' : 'their'} application` : 'Not set yet';
      const dl = el('dl', 'lead-app-facts');
      [
        ['Hours a week', hours],
        ['New students', t.taking_clients === true ? 'Can take more' : t.taking_clients === false ? 'Full right now' : 'Not set yet'],
        ['Last updated', updated],
      ].forEach(([label, value]) => dl.append(el('dt', null, label), el('dd', null, value)));
      q('[data-avail-facts]').replaceChildren(dl);
      const has = (t.free_hours || []).length > 0;
      q('[data-avail-sub]').textContent = has
        ? `The hours ${you ? 'you’re' : 'they’re'} free to tutor. Yellow boxes are ${you ? 'your' : 'their'} sessions.`
        : `${you ? 'You haven’t' : 'They haven’t'} picked the hours ${you ? 'you’re' : 'they’re'} free yet.${you && canEdit ? ' Click Edit to add them.' : ''}`;
      const busyMap = L.busyHours(clients);
      L.hourGrid(q('[data-avail-view]'), { free: t.free_hours || [], busy: busyMap });
      L.hourKey(q('[data-avail-legend]'), busyMap, you ? 'You’re free' : 'Free');
    }

    // Saved while the popup was still open: draw it once it closes
    dialog.addEventListener('close', () => { if (now) render(now.t, now.clients); });

    return { render };
  }

  return { setup };
})();
