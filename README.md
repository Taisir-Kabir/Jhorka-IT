# JHORKA IT

This is a static HTML, CSS, and JavaScript website. No Node.js installation or build step is required.

Open `index.html` in a browser to view the site, or serve the project root with any static web server.

## GitHub Pages

The GitHub Actions workflow publishes the static site when changes are pushed to `main`. In the repository's **Settings → Pages**, choose **GitHub Actions** as the deployment source.

## Student and admin dashboards

The public website remains in `index.html`. The dashboard uses separate static
pages so its signed-in interfaces do not become public routes in the existing
hash-based marketing-site router:

- `student-login.html` and `student-dashboard.html`
- `admin-login.html` and `admin-dashboard.html`

Both use the existing Supabase project and its browser-safe publishable key.
Never add a `service_role` key to any website file.

### Database setup and account provisioning

`supabase/drafts/20261128_dashboard_system.sql` is the current review draft,
not an automatically applied migration. The older
`supabase/drafts/20261029_dashboard_foundation.sql` is superseded. The
draft is aligned to the column list provided for the existing `students`,
`courses`, `admissions`, `consultations`, and `contacts` tables, and preserves
the existing `reviews` and `subscribers` security setup. It adds
`students.profile_information`, student/Auth ownership links, application and
consultancy links, enrollment and notification tables, contact read state,
course publication state, and application status history. The project owner
confirmed that this foundation migration was applied to the current Supabase
project; do not run it again. Back up the database and verify the full
existing RLS policies, grants, foreign keys, and identity sequences before
applying any further migration.

After applying a reviewed migration:

1. Use a trusted server-side Supabase Auth Admin API process to assign
   `app_metadata.role` as `student` or `admin`. Do not assign roles from the
   browser or `user_metadata`; do not expose the service-role key.
2. Verify each student's identity independently, then link that account to its
   existing `students.auth_user_id`. Do not match or link by email alone.
3. Ensure student accounts have a matching row in `students` before dashboard
   use. The student dashboard only displays records linked to that Auth user.
4. Host the site on GitHub Pages or another HTTP(S) static host. Open the
   appropriate login page and test each role against RLS before enabling it
   for users.

The public course listing uses published, non-archived database courses after
the migration is applied. If that request fails, it keeps the original
hard-coded catalog visible rather than breaking the public site.

### Admission approval and student invitations

The admin approval workflow uses the Edge Function in
`supabase/functions/admission-accounts/index.ts`. It verifies the caller's
access token and trusted `app_metadata.role`, creates or reuses only a student
Auth account, links `profiles.id`, `students.auth_user_id`, and
`admissions.student_id`, then marks the application approved after the email
operation and profile link succeed. Duplicate clicks do not send another
invitation. Failed attempts can be retried from Admission Management.

Before deploying the function:

1. Back up the database. Since the dashboard foundation migration is already
   applied, review and run
   `supabase/drafts/20261128_admission_account_invitations.sql` in the Supabase
   SQL Editor. It is additive and does not delete admissions or student rows.
   The migration limits browser INSERT grants to the existing public-form
   fields and adds a restrictive policy requiring all account-management
   fields to remain at their pending/NULL defaults; service-role function
   operations are not revoked.
   If approval reports that the account database migration is missing, verify
   this SQL migration completed successfully before retrying.
2. Set the Supabase Auth **Site URL** to
   `https://taisir-kabir.github.io/Jhorka-IT`.
3. Add this exact Auth **Redirect URL**:
   `https://taisir-kabir.github.io/Jhorka-IT/student-login.html?flow=set-password`
   For local testing, also allow the matching localhost URL, for example
   `http://localhost:5500/student-login.html?flow=set-password`.
4. Configure Supabase Auth email/SMTP delivery before testing invitations.
   Existing student accounts are sent a password recovery email; new accounts
   receive a Supabase invitation. The setup page accepts either callback.
5. From PowerShell in the repository root, install/link the Supabase CLI and
   deploy the function:

   ```powershell
   supabase login
   supabase link --project-ref xgtmvlmuyeswrcrxhcad
   supabase secrets set STUDENT_SETUP_REDIRECT_URL="https://taisir-kabir.github.io/Jhorka-IT/student-login.html?flow=set-password" ALLOW_LOCAL_REDIRECTS=false
   supabase functions deploy admission-accounts --project-ref xgtmvlmuyeswrcrxhcad
   ```

   Supabase supplies `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEYS`, and
   `SUPABASE_SECRET_KEYS` to hosted Edge Functions. The function reads the
   default publishable/secret keys, with legacy environment-name fallback.
   Never put a secret/service-role key in GitHub, website files, or frontend
   secrets. CORS accepts browser origins, but authorization still requires a
   valid Supabase access token and trusted admin/student role.
6. Deploy the website to GitHub Pages after the SQL and function are ready.

The account function matches an existing student row using both normalized
email and full name, never email alone. Ambiguous or conflicting records stop
for manual verification rather than linking the wrong person. On a student's
first successful dashboard login, the function marks their approved admission
account as active. A newly invited Auth user receives a server-managed
`app_metadata.jhorka_admission_ids` link before the database account-link step;
this lets a retry verify the same admission after a failed link write without
resending the invitation or promoting an unrelated account.

For local Edge Function development, start the local Supabase stack and serve
the function with an untracked `supabase/functions/.env` containing local
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
`STUDENT_SETUP_REDIRECT_URL=http://localhost:5500/student-login.html?flow=set-password`,
`ALLOW_LOCAL_REDIRECTS=true`.
Then run `supabase start` and
`supabase functions serve admission-accounts --env-file supabase/functions/.env`.
Use only keys printed for the local stack; never copy production secret keys
into that file or commit it. The current
website client is configured for the hosted Supabase project, so a full local
browser test also needs a deliberately configured local client; do not replace
the production URL/key in the deployed site. Use a disposable local Auth
account and local admission record.

Test with a disposable application and account before production use: new
invite and password setup; duplicate approval; existing student recovery;
admin-email conflict; invalid application email; SMTP/function failure and
retry; student/admin role separation; and preservation of old admission rows.
