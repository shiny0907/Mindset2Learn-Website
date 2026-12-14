// Tutor Map: tutors (from the Google Sheet, via Supabase) + the office.
(async () => {
  'use strict';

  const { client } = await window.M2L_APP.start('map');

  const OFFICE = { name: 'Office', address: '9701 Main Street, Fairfax, VA 22031', lat: 38.84221, lng: -77.28095 };
  // Pin colours by zone (in order of first appearance); tutors with no zone use orange
  const ZONE_COLORS = ['#2F7AB8', '#2F7A3E', '#8A4FBF', '#C2331B', '#B8860B', '#1C8C8C'];
  const DEFAULT_COLOR = '#F26A1B';

  const listEl = document.querySelector('[data-tutors]');
  const countEl = document.querySelector('[data-count]');
  const unplacedEl = document.querySelector('[data-unplaced]');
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
    if (!isOffice && person.phone) card.append(el('span', null, person.phone));
    if (!isOffice && person.email) card.append(el('span', null, person.email));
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

  // ---------- Data ----------
  const { data: tutors, error } = await client
    .from('tutors')
    .select('name, address, phone, email, zone, lat, lng')
    .order('name');

  if (error) {
    msgEl.textContent = error.code === 'PGRST205' || error.code === '42P01'
      ? 'The tutor list isn’t set up yet. Run migration 003 in Supabase (see supabase/README.md).'
      : 'Couldn’t load tutors. Refresh the page to try again.';
    msgEl.hidden = false;
    return;
  }

  const zones = [...new Set(tutors.map((t) => t.zone).filter(Boolean))];
  const colorFor = (zone) => (zone ? ZONE_COLORS[zones.indexOf(zone) % ZONE_COLORS.length] : DEFAULT_COLOR);

  const placed = tutors.filter((t) => typeof t.lat === 'number' && typeof t.lng === 'number');
  const unplaced = tutors.filter((t) => !placed.includes(t));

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

  // Office first in the list, then tutors A–Z
  const items = [{ person: OFFICE, marker: officeMarker, color: '#1C1B18', isOffice: true }];
  placed.forEach((t) => items.push({ person: t, marker: addMarker(t, colorFor(t.zone)), color: colorFor(t.zone) }));

  items.forEach(({ person, marker, color, isOffice }) => {
    const li = el('li');
    const btn = el('button', 'lead-tutor' + (isOffice ? ' lead-tutor--office' : ''));
    btn.type = 'button';
    btn.style.setProperty('--pin', color);
    const top = el('span', 'lead-tutor-top');
    top.append(el('i', 'lead-tutor-dot'), el('span', 'lead-tutor-name', person.name));
    if (person.zone) top.append(el('span', 'lead-tutor-zone', person.zone));
    btn.append(top, el('span', 'lead-tutor-addr', person.address || ''));
    btn.addEventListener('click', () => select(btn, marker));
    marker.on('click', () => { if (activeItem) activeItem.classList.remove('is-active'); activeItem = btn; btn.classList.add('is-active'); });
    li.append(btn);
    listEl.append(li);
  });

  countEl.textContent = `${placed.length} on the map`;
  if (unplaced.length) {
    unplacedEl.textContent = `Not on the map (no address found): ${unplaced.map((t) => t.name).join(', ')}`;
    unplacedEl.hidden = false;
  }

  // Fit everyone in view
  const bounds = L.latLngBounds(items.map((i) => i.marker.getLatLng()));
  if (items.length > 1) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 });
})();
