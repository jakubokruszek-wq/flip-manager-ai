# Manager calendar

Private timed appointments at `/calendar`. Stored in Supabase with owner filtering and RLS; all writes require the operator guard. Dates use Europe/Warsaw; invalid or ambiguous DST wall times are rejected. Edits use a version to prevent silent concurrent overwrites. Cancelled appointments are retained.

## Google / Samsung Calendar setup

The integration is disabled until ALL three production secrets exist:

- `GOOGLE_CALENDAR_CLIENT_ID`: Google Cloud OAuth client, Web application.
- `GOOGLE_CALENDAR_CLIENT_SECRET`: matching client secret.
- `MANAGER_CALENDAR_TOKEN_KEY`: independent cryptographically random 32-byte key, hex (64 characters). Keep it stable; rotation requires reconnecting Google accounts.

Enable Google Calendar API in that Google Cloud project. Configure Google Auth consent and the authorized redirect URI:

`https://flip-manager-ai.vercel.app/api/calendar/connection/callback`

Scopes: `openid`, `email`, `https://www.googleapis.com/auth/calendar.app.created`.

Authorize the actual user's Google account. A consent screen in Testing mode can issue refresh tokens that expire after seven days for Calendar scopes; production use requires an appropriate published consent configuration. Do not promise permanent background sync from a temporary test grant.

After deployment, open Manager → Kalendarz → Połącz z Google. A dedicated secondary calendar named Flip Manager is created. Enable it under the same Google account in Samsung Calendar. No Watcher APK or Android calendar permission is involved.

New appointments added directly in the dedicated Flip Manager Google calendar are imported into Manager as meetings, without a property link. Their Google IDs map to stable owner/calendar-specific local IDs, so repeated pulls and retries do not duplicate rows. Manager-created and Google-created appointments both support edits/cancellation in either direction. Other Google calendars are excluded. Timed, non-recurring events up to seven days are supported. Recurring/all-day changes produce a visible conflict rather than erasing the original appointment. If an appointment was deleted in Google, accept that deletion then create a new appointment to restore it (Google does not allow reusing deleted IDs).

Manager changes enqueue immediately after successful save. A secret-protected Vercel cron retries/reads Google every five minutes; Samsung device sync has its own latency. Local save success does not claim phone delivery. Provider failure preserves local events and reports pending/error status. Simultaneous changes require an explicit version choice.

Credentials are encrypted with AES-256-GCM, stored only in service-role-only tables. OAuth states are one-use, owner-bound, hashed and expire after ten minutes. Requests use PKCE. Disconnect removes local credentials and revokes the grant; it retains appointments in both places.

## Verification

Model, Google HTTP client, encryption and database tests cover DST, validation, stable retry IDs, ETags, deleted events, token refresh, owner isolation and optimistic versioning. The browser regression covers create, lost-response retry, reschedule, cancellation and phone-width navigation. Actual Google login and two-way phone delivery require configured credentials and a consenting account; mocks do not prove live delivery.

## Import rollout

After deploying Google-origin import for connections that previously ignored unmapped events, reset `sync_token`, `sync_page_token` and `sync_page_base_token` to NULL once for idle connected calendars. The next scheduled sync rereads the dedicated calendar and imports older supported appointments. Keep live leases intact; retry a skipped busy connection when idle. Replaying a full sync is idempotent and never overwrites pending local edits.
