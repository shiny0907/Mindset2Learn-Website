/* =========================================================
   Mindset2Learn — dropdowns
   Turns every <select> into a dropdown in the site's own style (the
   browser's built-in list can't be styled). The real <select> stays in the
   page, hidden, so forms, validation and "change" listeners keep working.

   - Runs on every <select> on the page when it loads.
   - For dropdowns made later:  M2L_DROPDOWN.enhance(selectElement)
     (returns its handle; calling it again gives the same one, so after
     changing the options: M2L_DROPDOWN.enhance(select).refresh())
   - <select data-dropdown-dots>: each choice gets a colored dot
     (color from [data-status="…"] in the CSS).
   - <select data-native>: left alone.
   ========================================================= */
(() => {
  'use strict';

  let uid = 0;
  let openOne = null; // the dropdown that's open right now, if any

  function enhance(select) {
    if (select.dataset.native != null) return null;
    if (select.dataset.enhanced) return select.m2lDropdown || null; // already done: the same handle
    select.dataset.enhanced = 'true';
    const id = `dd-${++uid}`;
    const dots = select.dataset.dropdownDots != null;

    const wrap = document.createElement('span');
    wrap.className = select.classList.contains('select-full') ? 'dd dd-full' : 'dd';
    if (select.parentNode) select.before(wrap); // (a select not in the page yet: put wrap in instead)

    // The button looks like the select did (it takes over its classes)
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `dd-btn ${select.className}`.trim();
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', `${id}-list`);
    const label = select.getAttribute('aria-label') || (select.labels && select.labels[0] && select.labels[0].textContent.replace(/\*$/, '').trim());
    if (label) btn.setAttribute('aria-label', label);
    btn.innerHTML = '<span class="dd-value"></span><svg class="dd-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    const valueEl = btn.querySelector('.dd-value');

    const list = document.createElement('ul');
    list.className = 'dd-list';
    list.id = `${id}-list`;
    list.setAttribute('role', 'listbox');
    list.tabIndex = -1;
    list.setAttribute('data-lenis-prevent', ''); // let the list scroll on its own on smooth-scroll pages
    if (label) list.setAttribute('aria-label', label);
    list.hidden = true;

    select.classList.add('dd-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    wrap.append(select, btn, list);

    let items = [];
    let spacer = null; // extra room added under a short page while the list is open
    let active = -1;

    const dot = (value) => {
      const i = document.createElement('i');
      i.className = 'dd-dot';
      i.dataset.status = value;
      return i;
    };

    function build() {
      list.replaceChildren();
      items = [...select.options]
        .filter((o) => o.value !== '') // blank "Select one" / "–" choices aren't pickable
        .map((o, n) => {
          const li = document.createElement('li');
          li.className = 'dd-opt';
          li.id = `${id}-${n}`;
          li.setAttribute('role', 'option');
          li.dataset.value = o.value;
          if (dots) li.append(dot(o.value));
          const text = document.createElement('span');
          text.textContent = o.text;
          li.append(text);
          li.insertAdjacentHTML('beforeend', '<svg class="dd-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>');
          list.append(li);
          return li;
        });
      sync();
    }

    // Button text + which option is ticked, from the real select
    function sync() {
      const opt = select.options[select.selectedIndex];
      const empty = !opt || opt.value === '';
      valueEl.replaceChildren();
      if (dots && !empty) valueEl.append(dot(opt.value));
      valueEl.append(opt ? opt.text : '');
      btn.classList.toggle('is-empty', empty);
      if (dots) wrap.dataset.status = empty ? '' : opt.value;
      items.forEach((li) => li.setAttribute('aria-selected', String(li.dataset.value === select.value)));
      btn.disabled = select.disabled;
      // Errors from the form checker (main.js) show on the button too
      if (select.hasAttribute('aria-invalid')) btn.setAttribute('aria-invalid', 'true');
      else btn.removeAttribute('aria-invalid');
      const desc = select.getAttribute('aria-describedby');
      if (desc) btn.setAttribute('aria-describedby', desc); else btn.removeAttribute('aria-describedby');
    }

    function setActive(n) {
      if (!items.length) return;
      active = Math.max(0, Math.min(items.length - 1, n));
      items.forEach((li, i) => li.classList.toggle('is-active', i === active));
      list.setAttribute('aria-activedescendant', items[active].id);
      const li = items[active];
      if (li.offsetTop < list.scrollTop) list.scrollTop = li.offsetTop;
      else if (li.offsetTop + li.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = li.offsetTop + li.offsetHeight - list.clientHeight;
      }
    }

    // The list floats above everything (so tables and cards can't cut it off).
    // It always drops DOWN. If it doesn't fit below, it gets shorter and scrolls
    // inside; only when there's almost no room does the page scroll up a little.
    function place(first) {
      list.style.maxHeight = '';
      let r = btn.getBoundingClientRect();
      list.style.minWidth = `${Math.max(r.width, 160)}px`;
      const h = list.offsetHeight;
      if (first) {
        const MIN = Math.min(h, 220); // shortest the list may get before the page scrolls
        const need = r.bottom + 6 + MIN + 16 - window.innerHeight;
        if (need > 0) {
          // A short page can't scroll far enough: add a little space at the bottom for now
          const canScroll = () => document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
          if (need > canScroll()) {
            spacer = document.createElement('div');
            spacer.setAttribute('aria-hidden', 'true');
            spacer.style.height = `${Math.ceil(need)}px`;
            document.body.append(spacer);
            const short = need - canScroll(); // still short if the page was shorter than the window
            if (short > 0) spacer.style.height = `${Math.ceil(need + short)}px`;
          }
          window.scrollBy({ top: need, behavior: 'instant' });
          r = btn.getBoundingClientRect();
        }
      }
      const room = window.innerHeight - r.bottom - 16;
      if (h > room) list.style.maxHeight = `${Math.max(room, 120)}px`;
      list.style.top = `${r.bottom + 6}px`;
      // Line up with the button's left edge, or its right edge if it's on the right side
      const w = list.offsetWidth;
      let left = r.left;
      if (w > r.width && (r.left > window.innerWidth / 2 || left + w > window.innerWidth - 8)) left = Math.max(8, r.right - w);
      list.style.left = `${left}px`;
    }

    // While the page scrolls, the list follows its button (and closes once it's off screen)
    function follow() {
      const r = btn.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) close(false);
      else place(false);
    }

    function open() {
      if (btn.disabled) return;
      if (openOne && openOne !== api) openOne.close(false);
      openOne = api;
      list.hidden = false;
      wrap.classList.add('is-open');
      btn.setAttribute('aria-expanded', 'true');
      place(true);
      const current = items.findIndex((li) => li.dataset.value === select.value);
      setActive(current >= 0 ? current : 0);
      list.focus({ preventScroll: true });
    }

    function close(focusButton = true) {
      if (list.hidden) return;
      list.hidden = true;
      wrap.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
      if (openOne === api) openOne = null;
      if (spacer) { spacer.remove(); spacer = null; }
      if (focusButton) btn.focus({ preventScroll: true });
    }

    function choose(n) {
      const li = items[n];
      if (!li) return;
      const changed = select.value !== li.dataset.value;
      select.value = li.dataset.value;
      sync();
      close();
      if (changed) {
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    // ---------- Mouse / touch ----------
    btn.addEventListener('click', () => (list.hidden ? open() : close()));
    list.addEventListener('mousemove', (e) => {
      const li = e.target.closest('.dd-opt');
      if (li) setActive(items.indexOf(li));
    });
    list.addEventListener('click', (e) => {
      const li = e.target.closest('.dd-opt');
      if (li) choose(items.indexOf(li));
    });

    // ---------- Keyboard ----------
    let typed = '';
    let typedTimer;
    const typeAhead = (key) => {
      typed += key.toLowerCase();
      clearTimeout(typedTimer);
      typedTimer = setTimeout(() => { typed = ''; }, 600);
      const n = items.findIndex((li) => li.textContent.trim().toLowerCase().startsWith(typed));
      return n;
    };

    btn.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        open();
      }
    });
    list.addEventListener('keydown', (e) => {
      switch (e.key) {
        case 'ArrowDown': e.preventDefault(); setActive(active + 1); break;
        case 'ArrowUp': e.preventDefault(); setActive(active - 1); break;
        case 'Home': e.preventDefault(); setActive(0); break;
        case 'End': e.preventDefault(); setActive(items.length - 1); break;
        case 'PageDown': e.preventDefault(); setActive(active + 5); break;
        case 'PageUp': e.preventDefault(); setActive(active - 5); break;
        case 'Enter':
        case ' ': e.preventDefault(); choose(active); break;
        case 'Escape': e.preventDefault(); e.stopPropagation(); close(); break;
        case 'Tab': close(false); btn.focus(); break; // then the browser moves on as usual
        default:
          if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            const n = typeAhead(e.key);
            if (n >= 0) setActive(n);
          }
      }
    });
    list.addEventListener('focusout', (e) => {
      if (!wrap.contains(e.relatedTarget)) close(false);
    });

    // ---------- Keep in step with the real select ----------
    // Clicking its <label>, or the form checker focusing it, lands on the button
    select.addEventListener('focus', () => btn.focus());
    select.addEventListener('change', sync);
    const form = select.form;
    if (form) form.addEventListener('reset', () => setTimeout(sync));
    new MutationObserver(sync).observe(select, { attributes: true, attributeFilter: ['disabled', 'aria-invalid', 'aria-describedby'] });

    const api = { select, wrap, button: btn, close, follow, sync, refresh: build };
    select.m2lDropdown = api;
    build();
    return api;
  }

  // Close when clicking elsewhere or resizing; follow the button when scrolling
  document.addEventListener('pointerdown', (e) => {
    if (openOne && !openOne.wrap.contains(e.target)) openOne.close(false);
  });
  window.addEventListener('resize', () => { if (openOne) openOne.close(false); });
  window.addEventListener('scroll', (e) => {
    if (!openOne) return;
    if (e.target && e.target.nodeType === 1 && e.target.closest('.dd-list')) return; // scrolling the list itself
    openOne.follow();
  }, true);

  const enhanceAll = (root = document) => root.querySelectorAll('select').forEach(enhance);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => enhanceAll());
  else enhanceAll();

  window.M2L_DROPDOWN = { enhance, enhanceAll };
})();
