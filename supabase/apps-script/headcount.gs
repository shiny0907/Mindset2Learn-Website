/**
 * Mindset2Learn — Daily tutor + client count (Google Apps Script)
 *
 * Add this as another file in the same Apps Script project as
 * tutor-sync.gs (the "Mindset2Learn-Tutor-Assignments" sheet →
 * Extensions → Apps Script → + → Script → name it "headcount").
 *
 * Once a day it counts, on the "Tutor Assignments" tab:
 *   clients = rows with a name in the "Client" column (one row = one client;
 *             "Jayden & Liam" on one row counts as 1)
 *   tutors  = different people in the "Tutor" column, i.e. tutors who have at
 *             least one client ("Jerome & Sharnice" = 2 people). The "Sub Tutor"
 *             column and the Tutor Contacts tab aren't counted.
 * It saves the two numbers to Supabase for the Dashboard graph. Only the
 * counts leave the sheet, no names. (Same rules as the history copied from
 * the old sheet's versions, so the graph means the same thing all the way back.)
 *
 * Uses the same Script properties as the tutor sync:
 *   SUPABASE_URL, SUPABASE_KEY, SYNC_SECRET
 */

const COUNT_SHEET = 'Tutor Assignments';
const COUNT_HEADER_ROW = 5; // the row with "Client | Grade | … | Tutor | Sub Tutor"

/** Run once by hand: creates the daily timer and saves today's numbers. */
function setupHeadcount() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'recordHeadcount')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('recordHeadcount').timeBased().everyDays(1).atHour(6).create();
  recordHeadcount();
}

/** Counts tutors and clients and sends the two numbers to Supabase. */
function recordHeadcount() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('SUPABASE_URL');
  const key = props.getProperty('SUPABASE_KEY');
  const secret = props.getProperty('SYNC_SECRET');
  if (!url || !key || !secret) throw new Error('Missing Script properties (SUPABASE_URL, SUPABASE_KEY, SYNC_SECRET).');

  const { clients, tutors } = countAssignments_();

  const res = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/record_headcount', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: key, Authorization: 'Bearer ' + key },
    payload: JSON.stringify({ p_secret: secret, p_tutors: tutors, p_clients: clients }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() >= 300) {
    throw new Error('Supabase said ' + res.getResponseCode() + ': ' + res.getContentText());
  }
  console.log('Saved today: ' + tutors + ' tutors, ' + clients + ' clients.');
}

/** Clients (rows with a client name) and tutors (different people in the Tutor column). */
function countAssignments_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(COUNT_SHEET);
  if (!sheet) throw new Error('Could not find the "' + COUNT_SHEET + '" tab.');
  const values = sheet.getDataRange().getDisplayValues();
  const header = (values[COUNT_HEADER_ROW - 1] || []).map((h) => String(h).trim().toLowerCase());
  const iClient = header.indexOf('client');
  const iTutor = header.indexOf('tutor');
  if (iClient < 0 || iTutor < 0) throw new Error('Could not find the "Client" and "Tutor" columns in row ' + COUNT_HEADER_ROW + '.');

  let clients = 0;
  const tutors = new Set();
  for (let r = COUNT_HEADER_ROW; r < values.length; r++) {
    if (!String(values[r][iClient] || '').trim()) continue;
    clients++;
    // "Jerome &Sharnice", "Joe, Matt", "Neena and Joe" → each person once
    String(values[r][iTutor] || '')
      .split(/\s*(?:&|,|\/|\band\b)\s*/i)
      .map((n) => n.trim().toLowerCase())
      .filter(Boolean)
      .forEach((n) => tutors.add(n));
  }
  return { clients, tutors: tutors.size };
}
