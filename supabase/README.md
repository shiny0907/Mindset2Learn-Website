# Leadership area: Supabase setup

The leadership area (`/leadership`) uses Supabase for sign-in and data.
Everything private is protected by Row Level Security (RLS) in the database.
The pages themselves are public files, so they never contain secrets.

**Never commit the secret key / `service_role` key.** Only the *publishable*
(anon) key goes in `js/leadership/config.js`.

## Files

| File | What it is |
|---|---|
| `migrations/001_leaders.sql` | Leaders allow-list table, `is_leader()` check, RLS policy |
| `migrations/002_auto_add_invited_leaders.sql` | Invited users join the leaders list automatically; leaders can edit their own name |
| `migrations/003_tutors.sql` | Tutors table for the Tutor Map + the secret-protected sheet sync |
| `migrations/004_leader_roles.sql` | Job title (role) shown under each leader's name |
| `migrations/005_applications.sql` | Tutor applications table, private `resumes` bucket, submit + email-alert functions |
| `migrations/006_headcounts.sql` | Daily tutor + client counts for the Dashboard graph |
| `migrations/007_past_application_totals.sql` | Totals from the old Google Form (42 applicants), added to the Applications boxes. Replaced by 021: don't run again |
| `migrations/008_availability.sql` | Interview availability: leaders post their free times in the Appointments tab |
| `migrations/009_invites_and_notifications.sql` | Interview invites (private booking links, stored only as a hash) and the Notifications feed |
| `migrations/010_leader_colors.sql` | A color for each leader on the Appointments timeline and grid |
| `migrations/011_invite_emails.sql` | Lets the interview-emails script look up an invite (as the signed-in leader) and note when it was emailed |
| `migrations/012_booking.sql` | Booked interviews + the two functions the applicant's /interview page uses (open times, book one) |
| `migrations/013_calendars_and_confirmations.sql` | Calendar keys and what each leader's calendar script reads and reports; confirmation emails; makes the company script's secret |
| `migrations/014_application_notifications.sql` | A notification ("NAME applied for ROLE") for every new application |
| `migrations/015_application_roles.sql` | Which job each application is for (the apply page sends "Part-Time Tutor"), and the town the applicant lives in |
| `migrations/016_delete_applications.sql` | Leaders can delete an application and its resume (the trash button on Applications); its notification goes too, and their upcoming interview is cancelled |
| `migrations/017_resume_cleanup.sql` | A nightly job deletes resumes 3 months after the application (needs the secret key in Vault) |
| `migrations/018_application_seen.sql` | "Seen" applications, per leader: rows you've opened grey a little, like read mail |
| `migrations/019_application_thanks.sql` | "Thanks for applying" email to each new applicant, and a "New tutor application" email to all leaders, both sent by the company email script |
| `migrations/020_two_interviewers.sql` | Two leaders per interview (one interviews, one takes notes); applicants only see times when 2 are free, unless that leaves fewer than 3 days in the next week |
| `migrations/021_old_form_applications.sql` | The old Google Form's applicants became real rows on Applications (copied once; no resume, so the resume is optional here); drops 007's totals |
| `migrations/022_booking_emails.sql` | "Interview booked" email to the interviewer and the note taker, each with their part, sent by the company email script |
| `migrations/023_inquiries.sql` | Inquiries: the "Get Started" form saves here (`submit_inquiry`), the Inquiries tab and a notification for each new one. Don't run again (later files added more notification kinds) |
| `migrations/024_cancel_reschedule.sql` | Cancel, reschedule and change who's on an interview (leaders), change or cancel from the confirmation email (applicants, until 12 hours before), the emails about it, and in person only in office hours (Mon, Thu, Fri 5–7 PM and weekends). Safe to run again; needs the company script's 2026-12-20 version |
| `migrations/025_working_calendars.sql` | Only a leader whose calendar script checked in within the last hour can be the interviewer; the Account page shows "Working · last checked …"; a calendar silent for a day makes a notification and emails that leader how to fix it. Safe to run again; re-run it after re-running 013, 020 or 024. The warning email needs the company script's 2026-12-21 version |
| `migrations/026_clients_tutors.sql` | Clients and Tutors pages: the clients list (parents, days & times, place, tutor and sub tutor), tutor details (short name, what they teach, can take more clients, current/past), who edited last, map pins for new addresses (found by the company script), and a backup of both lists every night (kept 60 days). Safe to run again |
| `migrations/027_sheet_off.sql` | The Google Sheet is switched off: its two scripts can still call in but change nothing; the Dashboard counts come from the Clients list every hour. Safe to run again |
| `migrations/028_hired_tutors.sql` | Marking an application Hired adds that person to Tutors (or links and moves back to Current the tutor with the same email); "Can take more clients" can be not set yet. Safe to run again |
| `migrations/029_tutor_sheets.sql` | Each tutor's "Meet your tutor" PDF: the private `tutor-sheets` bucket (PDF only, 10 MB, leaders only) and `tutors.sheet_path`. Safe to run again |
| `migrations/030_tutor_area.sql` | The tutor area: `my_tutor_id()` (the current tutor with the signed-in email), `tutor_page()` (a tutor's own page; leaders can pass any tutor's id for Tutor view), and tutors can open their own sheet. Safe to run again |
| `migrations/031_tutor_edits.sql` | Tutors change their own page: `tutor_save_details()`, `tutor_save_client()` (their own students only, not subs), `tutor_request_sheet_change()`, each making a notification; "Last edited by" a tutor (`updated_by_tutor`; replaces the two touch triggers from 026, so run 031 again after 026 if 026 is ever re-run). Safe to run again |
| `migrations/032_tutor_availability.sql` | Tutors' availability: `free_hours` (the Apply page's hour boxes), `max_hours`, `availability_updated_at`; `tutor_save_availability()` (a notification); copies hours from a tutor's latest application with the same email (once for tutors with none, then for new tutors); `tutor_page()` includes them (replaces 031's). Run after 031. Safe to run again |
| `migrations/033_booking_skips_tutoring.sql` | Interview booking skips any time a leader is tutoring, plus 30 minutes of driving before and after an in-person session, even if it's marked free (`leader_tutoring()`; replaces `free_leaders()` from 020 and `interview_times()`, `interview_people()`, `change_interview_people()` from 025; "Change who" shows "Tutoring then"). Run after 032, and again after 020, 024 or 025 if those are ever re-run. Safe to run again |
| `migrations/034_interview_reminders.sql` | A reminder email to the applicant about 30 minutes before the interview (time, and the Meet link or office address): `interviews.reminded_at` and `claim_interview_reminders()`, called by the company email script every 5 minutes (needs its 2026-12-26 version). Cancelled interviews get none; a moved one gets one for the new time. Safe to run again |
| `migrations/035_invite_expiry.sql` | Interview invite links stop working 7 days after the invite email if nothing is booked: `interview_invites.expires_at` and `start_invite_expiry()`, called by the company email script (needs its 2026-12-28 version); replaces `interview_slots()` and `book_interview()` from 024. Links sent before this never expire. Run again after 024 if that is ever re-run. Safe to run again |
| `migrations/036_inquiry_emails.sql` | A "New family inquiry" email to all leaders when a family sends the "Request a Tutor" form: `inquiries.notified_at` and `claim_inquiry_alerts()`, called by the company email script (needs its 2027-01-01 version). Only inquiries from the last 2 days. Safe to run again |
| `apps-script/tutor-sync.gs` | Old: Sheet → Supabase tutor sync. Turned off by 027 (the Tutors page is the list now) |
| `apps-script/headcount.gs` | Old: the Sheet's daily count. Turned off by 027 (counted from the Clients list now) |
| `apps-script/interview-emails.gs` | Sends interview invites and booking confirmations from the company Gmail (its own Apps Script project, deployed as a Web app) |
| `apps-script/leader-calendar.gs` | Each leader runs their own copy: puts their booked interviews on their Google Calendar (Meet links they host) |
| `setup/backfill-headcounts.sql` | One-time: past counts (Sep–Dec 2026) for the Dashboard graph |
| `setup/add-leader.sql` | Only for accounts made with "Create new user" (don't save real emails in it) |
| `../js/leadership/config.js` | Project URL + publishable key (safe to commit) |

Migrations are run by hand, in order, in **SQL Editor → New query → Run**.

## One-time setup

### 1. Create the project
1. Go to <https://supabase.com> → **Start your project** → sign in (GitHub is easiest).
2. **New project**:
   - Organization: your personal one (Free plan)
   - Name: `mindset2learn`
   - Database password: click **Generate a password** and save it in your password manager. You rarely need it. Don't put it in this repo.
   - Region: **East US (North Virginia)**
3. **Create new project** and wait ~2 minutes for it to finish.

### 2. Create the tables
1. Left sidebar → **SQL Editor** → **New query**.
2. Paste all of `migrations/001_leaders.sql` → **Run**.
3. You should see *Success. No rows returned*.

### 3. Lock down sign-in
1. **Authentication** → **Sign In / Providers**.
2. Turn **Allow new users to sign up** OFF → **Save**.
3. Open the **Email** provider. Keep it enabled. Leave **Minimum password length** at its default (6).

### 4. Tell Supabase where the site lives
1. **Authentication** → **URL Configuration**.
2. **Site URL**: `https://mindset2learn.com/leadership/set-password` → **Save**.
   (Invite emails always send people here.)
3. **Redirect URLs** → **Add URL**, add both:
   - `https://mindset2learn.com/leadership/set-password`
   - `http://localhost:3000/leadership/set-password` (for testing on your PC)

### 5. Connect the website
1. **Project Settings** (gear icon) → **API Keys**.
   Copy the **Publishable key** (starts with `sb_publishable_`).
   If you only see *Legacy API keys*, copy the **anon public** one.
   **Do not copy the secret / service_role key.**
2. **Project Settings** → **Data API** (or the **Connect** button at the top).
   Copy the **Project URL** (`https://xxxxxxxx.supabase.co`).
3. Paste both into `js/leadership/config.js`.

### 6. Create your own account (for testing; no email needed)
1. **Authentication** → **Users** → **Add user** → **Create new user**.
2. Your email + a password (6+ characters), tick **Auto Confirm User** → **Create user**.
3. **SQL Editor** → **New query** → paste `setup/add-leader.sql`, put in your
   name and email → **Run**. The last result should list you.

### 7. Add the other leaders (no email needed)
Supabase's built-in email only sends to members of your Supabase team, so
invite emails won't reach other leaders until a custom email sender (SMTP) is
set up. Until then, create their accounts yourself:

1. **Authentication** → **Users** → **Add user** → **Create new user** →
   their email + a temporary password (6+ characters), tick
   **Auto Confirm User** → **Create user**.
2. **SQL Editor** → **New query** → paste `setup/add-leader.sql`, put in their
   name, job title and email → **Run**.
3. Send them the login link (mindset2learn.com/leadership/login), their email,
   and the temporary password. They change it under **Account** in the sidebar.

If someone forgets their password, give them a new temporary one:
**SQL Editor** → **New query** → put in a new password and their email → **Run**:

```sql
update auth.users
set encrypted_password = extensions.crypt('New-Temp-Password-123', extensions.gen_salt('bf'))
where lower(email) = lower('their.email@gmail.com');
```

Send them the new password; they change it under **Account**.

Once a custom SMTP sender is set up, **Add user** → **Send invitation** also
works (needs `migrations/002_auto_add_invited_leaders.sql` run once): invited
people type their name, choose a password, and are added automatically.

## Tutor Map: Google Sheet sync (old, turned off by 027)

Since 027 the website is the master copy: tutors are added and edited on the
**Tutors** page, clients on the **Clients** page, and a new address gets its map
pin from the company script (`interview-emails.gs`, `findMapPins_`) within 5
minutes. The steps below are kept only as a record. To tidy up, open the
Sheet → **Extensions** → **Apps Script** → **Triggers** (alarm clock, left) →
on each trigger **⋮** → **Delete trigger**.

The map reads the `tutors` table. The **Tutor Contacts** tab of the
"Mindset2Learn-Tutor-Assignments" Google Sheet fills it through an Apps Script.
Edit tutors in the sheet as usual; the map follows within seconds.
Tutors with no address (or one Google can't find) are listed under the map
instead of pinned. An optional **Zone** column in that tab colours the pins.

1. **SQL Editor** → run `migrations/003_tutors.sql`.
2. **SQL Editor** → run this to create the sync secret. Copy the value it
   shows; you'll paste it into the script in step 4. (Running it again makes
   a new secret and the old one stops working.)
   ```sql
   with s as (select encode(extensions.gen_random_bytes(24), 'hex') as secret),
   ins as (
     insert into private.sync_secrets (name, secret_hash)
     select 'tutor_sheet', encode(extensions.digest(secret, 'sha256'), 'hex') from s
     on conflict (name) do update set secret_hash = excluded.secret_hash
     returning 1
   )
   select secret as copy_this_into_apps_script from s, ins;
   ```
3. Open the Google Sheet → **Extensions** → **Apps Script**. Delete what's in
   `Code.gs`, paste all of `apps-script/tutor-sync.gs`, and click **Save**.
4. In Apps Script: **Project Settings** (gear) → **Script properties** →
   **Add script property**, three times:
   - `SUPABASE_URL` = `https://msirwxlnrcyhnsxkyses.supabase.co`
   - `SUPABASE_KEY` = the publishable key (same as `js/leadership/config.js`)
   - `SYNC_SECRET` = the secret from step 2

   → **Save script properties**.
5. Back in the **Editor**, pick `setup` in the function dropdown → **Run**.
   Google asks for permission the first time (it's your own script):
   **Review permissions** → your account → **Advanced** → **Go to … (unsafe)**
   → **Allow**. The log should end with `Synced 11 tutors.`

## Tutor applications (one-time)

The Apply page (apply-tutor) saves applications straight to Supabase; there's
no Google Form. Applicants must attach a resume (PDF or Word, 5 MB max),
which goes into the private `resumes` bucket. The public can only submit;
only leaders can read applications or open resumes.

1. **SQL Editor** → run `migrations/005_applications.sql`.
   Do this **before** the new Apply page goes live, or applications fail.
2. Emails to leaders about new applications: the company email script sends
   them (see "Thanks for applying" below).

Until the Applications tab is built, resumes are in Supabase under
**Storage** → **resumes** → **applications**.

## Resume clean-up: delete resumes after 3 months (one-time)

Every night a Supabase job deletes resumes more than 3 months old: the
resume of every application sent over 3 months ago (whatever its status),
plus stray uploads whose application was never sent. The application stays;
its Resume button says **Deleted**.

1. **SQL Editor** → run `migrations/017_resume_cleanup.sql`. Safe to run again.
2. **Project Settings** (gear) → **API Keys**. Copy a **secret key**
   (`sb_secret_…`; click **Add new secret key** if there's none). With only
   *Legacy API keys*, copy the **service_role** one.
   Never paste it into this repo or a page.
3. **SQL Editor** → **New query** → paste this, put the key in place of
   `PASTE_SECRET_KEY` → **Run**. Then delete the query from the editor.
   ```sql
   select vault.create_secret('PASTE_SECRET_KEY', 'resume_cleanup_key');
   ```
   (To change it later: `select vault.update_secret(id, 'NEW_KEY') from vault.secrets where name = 'resume_cleanup_key';`)
4. Check it: run `select private.delete_old_resumes();` once. Then
   **Integrations** → **Cron** shows the `delete-old-resumes` job, and after
   its runs, **Storage** → **resumes** has no files older than 3 months.

## Test on your PC

1. In VS Code: **Terminal** → **New Terminal**, then run:
   ```
   node .dev/server.mjs
   ```
2. Open <http://localhost:5500/leadership/login>. It also prints a link for
   your phone (same Wi-Fi). Pages reload by themselves when you save a file.
   Turn **Live Server** off first (it uses port 5500 too), or pick another port:
   `node .dev/server.mjs 5501`. Live Server itself doesn't work here: it
   can't open addresses without `.html`, like `/leadership/login`.

## Removing someone's access
**Authentication → Users** → the person's row → **⋮** → **Delete user**.
Their leaders-list entry is deleted with them, so they lose access right away.

## Free-plan notes
- The project **pauses after ~7 days with no activity**. Open the Supabase dashboard and click **Restore**.
- Supabase's built-in email only sends a few emails per hour. That's fine for invites and occasional resets.

## Dashboard graph: tutors and clients over time (one-time)

Once a day the sheet's Apps Script looks at the **Tutor Assignments** tab and
saves two numbers: **clients** (rows with a name in the Client column) and
**tutors** (different people in the Tutor column, i.e. tutors with clients).
No names leave the sheet. The graph shows example data until two real days
are saved.

1. **SQL Editor** → run `migrations/006_headcounts.sql`.
2. Open the tutor sheet → **Extensions** → **Apps Script** → **+** next to
   Files → **Script** → name it `headcount` → paste
   `apps-script/headcount.gs` → **Save**.
3. Pick **setupHeadcount** in the function menu → **Run**. The log should say
   *Saved today: N tutors, N clients.* From then on it runs every morning
   around 6 AM.
4. Once only: **SQL Editor** → run `setup/backfill-headcounts.sql`. It adds the
   history from the old sheet's versions (Sep 22 → Dec 10, 2026) and never
   overwrites a day that's already saved.

## Interview invite emails (one-time)

> **Moved 2026-12-21:** the script now runs in **info@mindset2learn.com**
> (a Workspace user), set up the same way as below but signed in as info@.
> The old project in the company Gmail runs `apps-script/old-company-forwarder.gs`
> (no trigger), only so the leaders' calendar scripts can keep pinging its address.

"Send invite" on the Appointments page emails the applicant their private
booking link from **mindset2learntutoring@gmail.com**. Replies go to the
leader who sent the invite. The script runs in the company Gmail as its own
Apps Script project.

1. **SQL Editor** → run `migrations/011_invite_emails.sql`.
2. Sign in to Google as **mindset2learntutoring@gmail.com** (use a separate
   Chrome profile or a private window so you don't mix up accounts).
3. Go to <https://script.google.com> → **New project**. Click the title
   *Untitled project* and rename it `Mindset2Learn interview emails`.
4. Delete what's in `Code.gs`, paste all of `apps-script/interview-emails.gs`,
   and click **Save**.
5. **Deploy** → **New deployment** → gear next to *Select type* → **Web app**:
   - Description: `Interview emails`
   - Execute as: **Me (mindset2learntutoring@gmail.com)**
   - Who has access: **Anyone**

   → **Deploy**. Google asks for permission: **Authorize access** → the
   company account → **Advanced** → **Go to Mindset2Learn interview emails
   (unsafe)** → **Allow** (it's your own script).
6. Copy the **Web app URL** (ends in `/exec`) and put it in
   `js/leadership/config.js` as `window.M2L_EMAIL_URL`.
7. Test: open that URL in a browser. It should say *Mindset2Learn interview
   emails are running.* Then send an invite to your own email from the
   Appointments page.

**After changing the script later:** **Deploy** → **Manage deployments** →
pencil → Version: **New version** → **Deploy**. The URL stays the same.
"Who has access: Anyone" only means the page can reach it; the script sends
nothing unless Supabase confirms a signed-in leader made that invite.

## Booking confirmations + Google Calendar (one-time)

Needs `migrations/012_booking.sql` (the /interview page).

**Company script (once, signed in as mindset2learntutoring@gmail.com):**
1. **SQL Editor** → run `migrations/013_calendars_and_confirmations.sql`.
   Copy the value it shows under *copy_this_into_the_company_script*.
2. Open the *Mindset2Learn interview emails* project. Replace all of
   `Code.gs` with `apps-script/interview-emails.gs` → **Save**.
3. **Project Settings** (gear) → **Script properties** → **Add script property**:
   `INTERVIEW_SECRET` = the value from step 1 → **Save script properties**.
4. **Deploy** → **Manage deployments** → pencil → Version: **New version** → **Deploy**.
5. Editor → pick **setupConfirmations** → **Run** → allow the permissions.

**Each leader (once, in their own Google account):**
1. Leadership area → **Account** → **Google Calendar** → **Make calendar key** → **Copy key**.
2. <https://script.google.com> → **New project** → name it
   `Mindset2Learn interview calendar`. Replace all of `Code.gs` with
   `apps-script/leader-calendar.gs` → **Save**.
3. **Services** (+ on the left) → **Google Calendar API** → **Add**.
4. **Project Settings** (gear) → **Script properties** → **Add script property**:
   `CALENDAR_KEY` = the key from step 1 → **Save script properties**.
5. Editor → pick **setup** → **Run** → **Review permissions** → your
   account → **Advanced** → **Go to … (unsafe)** → **Allow**.

From then on, every 5 minutes: new interviews go on that leader's calendar
(virtual ones with a Google Meet they host), cancelled ones come off, and
the applicant gets a confirmation email (virtual: once the Meet link exists).

## "Thanks for applying" and "New tutor application" emails (one-time)

Needs the company email script from the two sections above.

1. **SQL Editor** → run `migrations/019_application_thanks.sql` (safe to run again).
2. Signed in as **mindset2learntutoring@gmail.com**, open the *Mindset2Learn
   interview emails* project. Replace all of `Code.gs` with
   `apps-script/interview-emails.gs` → **Save**.
3. **Deploy** → **Manage deployments** → pencil → Version: **New version** → **Deploy**.

From then on, everyone who applies gets a thank-you email from the company
Gmail within a few seconds (at the latest at the next 5-minute check), and
every leader gets a "New tutor application" email with the details (test
accounts named "Test…" are left out). Hitting Reply writes to the applicant.
Leaders' addresses come from their /leadership accounts, so a new leader
gets these emails without any setup.

## Two leaders per interview (one-time)

Already run (2026-12-16). Applicants only see start times when at least 2 leaders are free for the whole 45 minutes. If those times fall on fewer than 3 different days in the next 7 days, times with just 1 free leader show too. Booking picks 2 free leaders (fewest interviews that week first, then random): the interviewer, whose calendar makes the event, and a note taker, who is invited to the same event and Meet link.

The calendar events are now built by the website (`private.calendar_event` in 020), and `leader-calendar.gs` only does what `calendar_todo` says: add, update or remove events. So the script should never need pasting again: wording, guests, cancel, reschedule and a new note taker are all changes on the website.

Anyone who set up their calendar script before 2026-12-17: open it at script.google.com, replace the code with the new `apps-script/leader-calendar.gs`, and click **Save** (one last time). Leaders setting it up for the first time just use the new file.
