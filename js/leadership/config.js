// Public Supabase settings for the leadership area.
//
// Safe to commit: the publishable (anon) key only says WHICH project to talk
// to. What it can read is decided by Row Level Security in the database.
//
// NEVER put the secret / service_role key here, or anywhere in this repo.
window.M2L_SUPABASE = {
  url: 'https://msirwxlnrcyhnsxkyses.supabase.co',
  key: 'sb_publishable_HRnDEMSM1qpMJDJwMH5lmA_nLKFJSys',
};

// Web app address of the "interview-emails" Apps Script in the info@ Workspace
// account (supabase/apps-script/interview-emails.gs). Safe to commit: the script
// only sends an invite after Supabase confirms a signed-in leader made it.
// Empty = email not set up yet; the Appointments page shows the link to copy.
window.M2L_EMAIL_URL = 'https://script.google.com/macros/s/AKfycby1aVKEGCatsJDgX5gmIn9jn1ucilnoQ4O4X2KH5owyuTo005JQ2piDHLUXnRZdd1fSdA/exec';
