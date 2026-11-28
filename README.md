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
course publication state, and application status history. It has not been run
against the live database. Back up the database and verify the full existing
RLS policies, grants, foreign keys, and identity sequences before running the
draft in the Supabase SQL editor.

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
