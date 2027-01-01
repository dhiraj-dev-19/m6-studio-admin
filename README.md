# M6 Studio admin

## Continuous deployment

Push a feature branch and open a pull request into main. GitHub Actions runs the API, simulated messaging and Edge suites with disposable data. Never provide production credentials to CI.

For the initial deployment, wait for a green run on main. Connect this private repository in Render via New → Blueprint. Review render.yaml and enter the existing Neon runtime role connection string as DATABASE_URL in Render only. The first sync creates the web service. Subsequent main deployments wait for checks to pass. Verify /healthz, sign-in and sign-out on the HTTPS origin. Revert a faulty change with git revert and push the revert. Database migrations require a separate reviewed operation.

One Express process serves the dashboard and JSON API from the same origin. PostgreSQL holds the business data and sessions. Keep this project separate from the Netlify landing page and public demo. Never publish this folder as a static site.

## Verify locally

Use Node 22.16+ or 24 LTS. From the directory containing package.json run:

    npm ci
    npm test
    node browser-check.js

The last check needs Microsoft Edge installed. Both tests use temporary embedded PostgreSQL databases (PGlite). They ignore DATABASE_URL, use generated passwords, and never create a real admin. A passing test does not verify hosted connectivity or TLS.

## Linked checkout

Neon CLI writes .env.local for the selected branch. The initial link targets production. After the schema has been initialized, npm run dev loads that branch's DATABASE_URL. Use a development branch for testing. Neither .env.local nor .neon should be shared or committed. The deployment archive excludes both. Render reads its own environment variables through npm start. Migration and admin setup still require an explicitly selected DATABASE_URL.

## First setup

1. Create a dedicated Neon PostgreSQL project and an empty staging database. Use a direct connection string with verified TLS for setup. Keep credentials in a password manager. Never commit credentials or put them in frontend code or chat.
2. Set DATABASE_URL in the current terminal using a secret manager or a hidden prompt. Example for PowerShell 7:

       $env:DATABASE_URL = Read-Host "Neon connection string" -MaskInput
       npm run migrate
       npm run admin

   Migrate once per database. This command creates version 1 in a transaction. Do not import the earlier draft. Admin setup prompts for the owner's chosen login email and a password of 8–128 characters. No default login exists. Repeating the account command with the same email resets the password after confirmation and revokes all sessions.

   For the pending M6 account on the linked computer, open PowerShell in this folder and run `node --env-file=.env.local setup.js activate`. Type the new password twice at the masked prompts. Never write it into a file or a command.
3. For a local test with staging data, set APP_ORIGIN to http://localhost:3000 and run npm start. Use that exact address. Do not expose the local HTTP server to the internet.
4. Use a separate non-owner runtime database role with schema USAGE, sequence USAGE and only the required table privileges. Grant SELECT on admins, SELECT/INSERT/UPDATE/DELETE on sessions, SELECT/INSERT/UPDATE on gym_settings, members, member_plan_assignments, invoices, offers and notifications, SELECT/INSERT on payments and requests, INSERT on audit_events and SELECT/INSERT/UPDATE/DELETE on plans. Keep migration and password-reset credentials outside the web service.
5. Configure a single Render Web Service using this directory as the project root. Build with npm ci --omit=dev and start with npm start. Set NODE_ENV=production and DATABASE_URL to the Neon runtime connection string. Use the default RENDER_EXTERNAL_URL or set APP_ORIGIN to the exact HTTPS origin without a trailing slash. Set health path to /healthz (process liveness). Only use one trusted reverse proxy. No Netlify proxy or cross-origin API access is needed.
6. Verify login, unauthorized responses, cookies, receipt printing, refunds, multiple tabs, logout and session expiration on staging. Test a backup restore. Before live use repeat the setup on a clean production database, set encrypted daily backups, resource alerts and a recovery owner. Do not import mock data. Remove temporary environment secrets when finished.

## Implementation notes

- POST /api/v1/auth/login, GET /api/v1/auth/me, POST /api/v1/auth/logout. Session cookies are HttpOnly and SameSite=Lax, Secure in production. Idle timeout 30 minutes, absolute lifetime 8 hours. Sessions are checked on each API request. Login rate limits are in memory for one instance.
- GET /api/v1/dashboard returns the single gym's records as one authenticated snapshot. This replaces the draft's many separate list endpoints for the current small gym. Use server pagination as the history grows.
- POST /api/v1/{edit,renew,cancel,plan,delete,offer,pay,refund,void,settings} takes {revision,id,values} with an Origin, X-CSRF-Token and unique UUID Idempotency-Key. The server serializes changes, rejects stale forms, and deduplicates retried submissions. Refresh on conflict. Transactions preserve billing history. Payment entries record offline transactions. No money is transferred.
- Membership expiry is inclusive. The default end date is one day before the next month anniversary after month-end clamping. Check the editable expiry for short months. Existing terms are preserved on early renewal. Cancellation affects the current term only. Offer counters are manually maintained. Trainer pricing is a standalone plan.
- Existing reports and print-to-PDF run in the authenticated browser. For the WhatsApp worker and callbacks, see WHATSAPP.md. External deployment and provider validation are required before live use.
- The public demo is unchanged. No hosting, live credentials, backups or messaging are provisioned by this package.
