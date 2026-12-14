/**
 * Mindset2Learn — Tutor sync (Google Apps Script)
 *
 * Lives in the "Mindset2Learn-Tutor-Assignments" Google Sheet
 * (Extensions → Apps Script). Sends the "Tutor Contacts" tab to Supabase
 * so the leadership Tutor Map stays up to date.
 *
 * - Finds map coordinates for each address with Google's built-in
 *   geocoder (free, no API key), and remembers them so each address is
 *   looked up only once.
 * - Tutors without an address are sent too, but can't be placed on the map.
 * - Runs when the sheet is edited, and every 15 minutes as a backup.
 *
 * Settings live in Project Settings → Script properties (NOT in this file):
 *   SUPABASE_URL   https://msirwxlnrcyhnsxkyses.supabase.co
 *   SUPABASE_KEY   the publishable key (sb_publishable_...)
 *   SYNC_SECRET    the long random secret you also saved in Supabase
 */

const SHEET_NAME = 'Tutor Contacts';
const HEADER_ROW = 5; // row with "Name | Address | Phone | Email"

/** Run once by hand: creates the triggers and does a first sync. */
function setup() {
  // Replace only this script's triggers (the application emails have their own)
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'syncTutors')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  const ss = SpreadsheetApp.getActive();
  ScriptApp.newTrigger('syncTutors').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('syncTutors').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('syncTutors').timeBased().everyMinutes(15).create();
  syncTutors();
}

/** Reads the tab and sends every tutor to Supabase. */
function syncTutors(e) {
  // Only react to edits on the Tutor Contacts tab
  if (e && e.range && e.range.getSheet().getName() !== SHEET_NAME) return;

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return; // another sync is already running
  try {
    const props = PropertiesService.getScriptProperties();
    const url = props.getProperty('SUPABASE_URL');
    const key = props.getProperty('SUPABASE_KEY');
    const secret = props.getProperty('SYNC_SECRET');
    if (!url || !key || !secret) throw new Error('Missing Script properties (SUPABASE_URL, SUPABASE_KEY, SYNC_SECRET).');

    const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const values = sheet.getDataRange().getDisplayValues();
    const header = values[HEADER_ROW - 1].map((h) => String(h).trim().toLowerCase());
    const col = (name) => header.indexOf(name);
    const iName = col('name'), iAddr = col('address'), iPhone = col('phone'), iEmail = col('email'), iZone = col('zone');
    if (iName < 0) throw new Error('Could not find a "Name" column in row ' + HEADER_ROW + '.');

    const cache = PropertiesService.getDocumentProperties(); // remembered coordinates
    const rows = [];
    for (let r = HEADER_ROW; r < values.length; r++) {
      const row = values[r];
      const name = String(row[iName] || '').trim();
      if (!name) continue;
      const address = iAddr >= 0 ? String(row[iAddr] || '').trim() : '';
      const point = address ? geocode_(address, cache) : null;
      rows.push({
        name,
        address,
        phone: iPhone >= 0 ? String(row[iPhone] || '').trim() : '',
        email: iEmail >= 0 ? String(row[iEmail] || '').trim() : '',
        zone: iZone >= 0 ? String(row[iZone] || '').trim() : '',
        lat: point ? point.lat : null,
        lng: point ? point.lng : null,
      });
    }

    const res = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/sync_tutors', {
      method: 'post',
      contentType: 'application/json',
      headers: { apikey: key, Authorization: 'Bearer ' + key },
      payload: JSON.stringify({ p_secret: secret, p_rows: rows }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() >= 300) {
      throw new Error('Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
    }
    console.log('Synced ' + res.getContentText() + ' tutors.');
  } finally {
    lock.releaseLock();
  }
}

/** Address → {lat, lng}, remembered per address. Null if Google can't find it. */
function geocode_(address, cache) {
  const cacheKey = 'geo:' + address.toLowerCase().replace(/\s+/g, ' ');
  const saved = cache.getProperty(cacheKey);
  if (saved) return JSON.parse(saved);

  const result = Maps.newGeocoder().setRegion('us').geocode(address);
  if (result.status !== 'OK' || !result.results.length) return null;
  const loc = result.results[0].geometry.location;
  const point = { lat: loc.lat, lng: loc.lng };
  cache.setProperty(cacheKey, JSON.stringify(point));
  return point;
}
