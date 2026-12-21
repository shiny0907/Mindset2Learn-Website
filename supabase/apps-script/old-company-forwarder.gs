/**
 * Mindset2Learn: forwarder for the OLD company-Gmail email project
 *
 * Emails now come from info@mindset2learn.com (interview-emails.gs runs
 * there). The old project in mindset2learntutoring@gmail.com keeps its web
 * address only because each leader's calendar script (leader-calendar.gs)
 * still pings it, and leaders should never have to paste a new script.
 *
 * This replaces ALL of the old project's Code.gs. It sends nothing itself:
 * it passes every request on to the info@ script and returns its answer.
 * The old project's 5-minute trigger must be deleted (Triggers → ⋮ → Delete).
 *
 * After pasting: Deploy → Manage deployments → pencil → Version: New version
 * → Deploy (keeps the old address).
 */

const NEW_EMAIL_URL = 'https://script.google.com/macros/s/AKfycby1aVKEGCatsJDgX5gmIn9jn1ucilnoQ4O4X2KH5owyuTo005JQ2piDHLUXnRZdd1fSdA/exec';

function doGet() {
  return ContentService.createTextOutput('Moved to info@mindset2learn.com. This address only passes requests on.');
}

function doPost(e) {
  let text = JSON.stringify({ ok: false, error: 'forward failed' });
  try {
    const res = UrlFetchApp.fetch(NEW_EMAIL_URL, {
      method: 'post',
      contentType: 'text/plain;charset=utf-8',
      payload: (e && e.postData && e.postData.contents) || '{}',
      muteHttpExceptions: true,
    });
    text = res.getContentText() || text;
  } catch (err) {
    console.error(err);
  }
  return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
}
