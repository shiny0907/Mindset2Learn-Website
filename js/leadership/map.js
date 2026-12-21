// Tutor Map: tutors (from the Google Sheet, via Supabase) + the office.
(async () => {
  'use strict';

  const { client } = await window.M2L_APP.start('map');

  const OFFICE = {
    name: 'Office', address: '9701 Main Street, Fairfax, VA 22031', lat: 38.84221, lng: -77.28095,
    phone: '(571) 899-2687', email: 'ljrobinson@mindset2learn.com',
  };
  // Pin colours by zone (in order of first appearance); tutors with no zone use orange
  const ZONE_COLORS = ['#2F7AB8', '#2F7A3E', '#8A4FBF', '#C2331B', '#B8860B', '#1C8C8C'];
  const DEFAULT_COLOR = '#F26A1B';

  const listEl = document.querySelector('[data-tutors]');
  const countEl = document.querySelector('[data-count]');
  const msgEl = document.querySelector('[data-map-msg]');

  // ---------- Map ----------
  const map = L.map('tutor-map', {
    scrollWheelZoom: true,   // wheel over the map zooms it; elsewhere it scrolls the page
    wheelPxPerZoomLevel: 90, // a bit gentler than the default
    zoomSnap: 0.5,
    zoomControl: true,
  }).setView([OFFICE.lat, OFFICE.lng], 10);
  // OpenStreetMap's free tiles (softened in leadership.css to suit the site)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  window.addEventListener('m2l:layout', () => setTimeout(() => map.invalidateSize(), 260));

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  // Name label pin
  function pinIcon(label, color, isOffice) {
    const wrap = el('span', 'm2l-pin' + (isOffice ? ' m2l-pin--office' : ''));
    wrap.style.setProperty('--pin', color);
    wrap.append(el('i'), el('b', null, label));
    return L.divIcon({ html: wrap, className: 'm2l-pin-host', iconSize: null, iconAnchor: [7, 7] });
  }

  // Details card (hover on desktop, tap on phones)
  function details(person, isOffice) {
    const card = el('div', 'm2l-card');
    card.append(el('strong', null, person.name));
    if (person.zone) card.append(el('span', 'm2l-card-zone', person.zone));
    if (person.address) card.append(el('span', null, person.address));
    if (person.phone) card.append(el('span', null, person.phone));
    if (person.email) card.append(el('span', null, person.email));
    if (isOffice) card.append(el('span', 'm2l-card-muted', 'Mon, Thu & Fri 5–7 PM · Weekends by appt.'));
    return card;
  }

  function addMarker(person, color, isOffice) {
    const marker = L.marker([person.lat, person.lng], {
      icon: pinIcon(person.name, color, isOffice),
      keyboard: true,
      title: person.name,
      riseOnHover: true,
      zIndexOffset: isOffice ? 1000 : 0,
    }).addTo(map);
    marker.bindTooltip(details(person, isOffice), { direction: 'top', offset: [0, -10], className: 'm2l-tip' });
    return marker;
  }

  const officeMarker = addMarker(OFFICE, '#1C1B18', true);

  window.M2L_APP.skeleton(listEl, { rows: 6, cls: 'lead-tutor' });

  // ---------- Data ----------
  const { data: tutors, error } = await client
    .from('tutors')
    .select('name, address, phone, email, zone, lat, lng')
    .eq('status', 'current') // past tutors (Tutors page) are left off the map
    .order('name');

  if (error) {
    listEl.replaceChildren();
    msgEl.textContent = error.code === 'PGRST205' || error.code === '42P01'
      ? 'The tutor list isn’t set up yet. Run migration 003 in Supabase (see supabase/README.md).'
      : 'Couldn’t load tutors. Refresh the page to try again.';
    msgEl.hidden = false;
    return;
  }

  const zones = [...new Set(tutors.map((t) => t.zone).filter(Boolean))];
  const colorFor = (zone) => (zone ? ZONE_COLORS[zones.indexOf(zone) % ZONE_COLORS.length] : DEFAULT_COLOR);

  const placed = tutors.filter((t) => typeof t.lat === 'number' && typeof t.lng === 'number');

  if (!tutors.length) {
    msgEl.textContent = 'No tutors yet. Once the Google Sheet sync is set up, they’ll show up here.';
    msgEl.hidden = false;
  }

  let activeItem = null;
  const select = (item, marker) => {
    if (activeItem) activeItem.classList.remove('is-active');
    activeItem = item;
    if (item) item.classList.add('is-active');
    map.getContainer().scrollIntoView({ behavior: 'smooth', block: 'center' });
    map.flyTo(marker.getLatLng(), Math.max(map.getZoom(), 13), { duration: 0.8 });
    map.once('moveend', () => marker.openTooltip());
  };

  // Clicking anywhere else (empty page space, or the map itself) unselects
  // the card. Map clicks go through Leaflet, which ignores the click at the
  // end of a drag, so moving the map around keeps the selection.
  const clearActive = () => {
    if (!activeItem) return;
    activeItem.classList.remove('is-active');
    activeItem = null;
  };
  map.on('click', clearActive);
  document.addEventListener('click', (e) => {
    if (e.target.closest('.lead-tutor') || map.getContainer().contains(e.target)) return;
    clearActive();
  });

  // Office first in the list, then tutors A–Z
  const items = [{ person: OFFICE, marker: officeMarker, color: '#1C1B18', isOffice: true }];
  listEl.replaceChildren();
  placed.forEach((t) => items.push({ person: t, marker: addMarker(t, colorFor(t.zone)), color: colorFor(t.zone) }));

  // Phone → tap to call; email → opens a new email
  const contactLink = (kind, value) => {
    const a = el('a', 'lead-tutor-link');
    a.href = kind === 'phone' ? `tel:${value.replace(/[^\d+]/g, '')}` : `mailto:${value}`;
    a.innerHTML = kind === 'phone'
      ? '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>'
      : '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>';
    // Long emails wrap at the @ only, never mid-word
    const text = el('span');
    const at = kind === 'email' ? value.indexOf('@') : -1;
    if (at > 0) text.append(value.slice(0, at), document.createElement('wbr'), value.slice(at));
    else text.textContent = value;
    a.append(text);
    return a;
  };

  items.forEach(({ person, marker, color, isOffice }) => {
    // The card: top part jumps to the person on the map; contact links below
    const li = el('li', 'lead-tutor' + (isOffice ? ' lead-tutor--office' : ''));
    li.style.setProperty('--pin', color);
    const btn = el('button', 'lead-tutor-main');
    btn.type = 'button';
    btn.title = `Show ${person.name} on the map`;
    const top = el('span', 'lead-tutor-top');
    top.append(el('i', 'lead-tutor-dot'), el('span', 'lead-tutor-name', person.name));
    if (person.zone) top.append(el('span', 'lead-tutor-zone', person.zone));
    btn.append(top, el('span', 'lead-tutor-addr', person.address || ''));
    btn.addEventListener('click', () => select(li, marker));
    li.append(btn);

    if (person.phone || person.email) {
      const contact = el('div', 'lead-tutor-contact');
      if (person.phone) contact.append(contactLink('phone', person.phone));
      if (person.email) contact.append(contactLink('email', person.email));
      li.append(contact);
    }
    marker.on('click', () => { if (activeItem) activeItem.classList.remove('is-active'); activeItem = li; li.classList.add('is-active'); });
    // Text the search box matches against (phone also without dashes/spaces)
    const fields = [person.name, person.zone, person.address, person.email, person.phone];
    li.dataset.search = (fields.filter(Boolean).join(' ') + ' ' + (person.phone || '').replace(/\D/g, '')).toLowerCase();
    listEl.append(li);
  });

  // Tutors with no address (or one Google couldn't find) are simply left off
  const totalText = `${placed.length} on the map`;
  countEl.textContent = totalText;

  // Search: every word typed must appear somewhere on the card
  const searchEl = document.querySelector('[data-search]');
  const noMatchEl = document.querySelector('[data-no-match]');
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      const words = searchEl.value.toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      listEl.querySelectorAll('.lead-tutor').forEach((li) => {
        // "571-899" also matches the digits-only phone, so any phone format works
        const match = words.every((w) => li.dataset.search.includes(w) || li.dataset.search.includes(w.replace(/[^\da-z]/g, '')));
        li.hidden = !match;
        if (match) shown += 1;
      });
      countEl.textContent = words.length ? `${shown} ${shown === 1 ? 'match' : 'matches'}` : totalText;
      noMatchEl.hidden = shown > 0;
    });
  }

  // Fit everyone in view
  const bounds = L.latLngBounds(items.map((i) => i.marker.getLatLng()));
  if (items.length > 1) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 });
})();
