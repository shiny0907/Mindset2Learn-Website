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
3. Open the **Email** provider. Keep it enabled. If there's a **Minimum password length** setting, set it to `10` → **Save**.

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
2. Your email + a password (10+ characters), tick **Auto Confirm User** → **Create user**.
3. **SQL Editor** → **New query** → paste `setup/add-leader.sql`, put in your
   name and email → **Run**. The last result should list you.

### 7. Invite the other leaders
(Needs `migrations/002_auto_add_invited_leaders.sql` to have been run once.)

1. **Authentication** → **Users** → **Add user** → **Send invitation** → their email.
2. That's it. They click **Accept the invite** in the email, type their name,
   choose a password, and land in the leadership area. Invited people are
   added to the leaders list automatically.

Invite links only work once and expire. If one expires, delete the user in
**Authentication → Users** and invite them again.

`setup/add-leader.sql` is only needed for accounts made with **Create new user**
instead of an invite.

## Tutor Map: Google Sheet sync (one-time)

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

## Test on your PC

1. In VS Code: **Terminal** → **New Terminal**, then run:
   ```
   npx.cmd serve .
   ```
2. Open <http://localhost:3000/leadership/login> (or the port it prints).
   VS Code's **Live Server** doesn't work here: it can't open addresses
   without `.html`, like `/leadership/login`.

## Removing someone's access
**Authentication → Users** → the person's row → **⋮** → **Delete user**.
Their leaders-list entry is deleted with them, so they lose access right away.

## Free-plan notes
- The project **pauses after ~7 days with no activity**. Open the Supabase dashboard and click **Restore**.
- Supabase's built-in email only sends a few emails per hour. That's fine for invites and occasional resets.
