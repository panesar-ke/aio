# TCMS attendance ingest: web app side, implementation report

Branch: `feat/attendance`. Date: 2026-12-02. Nothing has been committed.

## 1. Summary

The receiving side of the TCMS attendance sync is built:

- three tables and a migration
- a signed ingest endpoint, `POST /api/tcms/ingest`
- two Inngest functions
- an admin page, `/admin/tcms-users`
- tests

Typecheck is clean and the full suite passes (435 passed, 16 skipped). The 16 skipped tests are the database integration tests, which only run when `TCMS_TEST_DATABASE_URL` is set.

**Not done:** the run against a temporary Neon branch. Neon CLI was not signed in and no API key was available. As a result, the ingest handlers have never executed against a real database. See section 6.

## 2. What was built

### Schema (`src/drizzle/schemas/tcms.ts`, exported from `src/drizzle/schema.ts`)

| Table | Purpose |
|---|---|
| `tcms_user_profile` | Roster snapshot keyed on the trimmed TCMS userid (unique). Includes the generated `tcms_user_id_num` for joining `employees.attendance_id`. |
| `tcms_attendance` | Daily rows with a unique index on `(tcms_user_id, work_date, shift_no)`, soft delete via `deleted_at`, and no foreign keys. |
| `tcms_sync_state` | Single row, `id = 'tcms'`. |

- **Shared helpers:** `isActiveTcmsUser()` (`suspended_date IS NULL OR suspended_date > CURRENT_DATE`) and `isLiveAttendance()` (`deleted_at IS NULL`). Active is derived, never stored.
- **Migration:** `src/drizzle/migrations/0041_talented_maelstrom.sql` creates only the three tables and their indexes. It was generated with `pnpm db:generate` and has not been applied anywhere.
- **Not synced:** none of the columns on your exclusion list were added.

### Ingest route (`src/app/api/tcms/ingest/route.ts`)

Order of operations:

1. **Arcjet:** rate limit of 120 requests per minute per IP, plus shield. There is no bot detection. The instance is in `features/attendance/services/arcjet.ts`.
2. **Secret check:** returns 503 if `TCMS_INGEST_SECRET` is unset.
3. **Body size:** the raw body is read with `req.text()`. A body over 2 MB returns 413, checked on `Content-Length` first and then on the actual bytes.
4. **HMAC auth** (`utils/hmac.ts`):
   - It computes HMAC-SHA256 over `${timestamp}.${rawBody}`.
   - It compares with `timingSafeEqual` on equal-length buffers.
   - It accepts `TCMS_INGEST_SECRET` or `TCMS_INGEST_SECRET_PREVIOUS`.
   - A skew over 300 s returns 401 `{ error: 'stale_timestamp', serverTime }`.
   - Any other failure returns a generic 401.
5. **Validation** (`utils/payload.ts`): a Zod discriminated union on `type`. It enforces at most 500 attendance rows, 500 deletions and 2000 profile rows, trims strings and rejects blank userids. Invalid payloads return 400 with the first 10 issues.
6. **Handler by type**, then `tcms_sync_state` is updated (`lastContactAt` always, the type-specific timestamp, `staleAlertedAt = null`), then the cache tag is revalidated.
7. **Response:** `{ ok: true, upserted, deleted }`.

Handlers (`services/ingest.ts`):

- **Attendance** runs in one transaction.
  - Deletions are applied first, as a soft delete (`deleted_at = now()`) on rows that are still live.
  - Rows are then upserted with `onConflictDoUpdate`, which sets `deleted_at = null`, so a soft-deleted key that reappears is revived.
  - Duplicate keys inside one batch are collapsed, last one wins.
  - Rows are never rejected for an unknown user.
- **Profiles** run in one transaction.
  - The whole snapshot is upserted and `missing_from_source_at` is cleared for rows present.
  - Rows absent from the payload are marked missing, never deleted.
  - A snapshot with 0 rows, or fewer than 50% of the currently-present profiles, marks no one and returns 422.
  - On `initialLoad`, everyone is stamped `hr_notified_at` and nothing is sent.
  - Otherwise active, un-notified profiles with no matching employee are collected. One `tcms/profiles.unlinked` event is sent after the commit, and then `hr_notified_at` is set.
- **Heartbeat** only touches `tcms_sync_state`.

### Proxy and env

- `src/proxy.ts` now exempts exactly `/api/tcms/ingest` before the session and Arcjet bot checks. Look-alike paths are not exempted. No other auth or CSRF layer applies to this route.
- `src/env/server.ts` gains `TCMS_INGEST_SECRET` and `TCMS_INGEST_SECRET_PREVIOUS`, both optional with a minimum length of 16.
- `src/lib/cache.ts` gains an `attendance` cache tag, with `features/attendance/utils/cache.ts` providing the tag and `revalidateAttendanceTag()`.

### Inngest (`src/inngest/functions/tcms.ts`, registered in `src/app/api/inngest/route.ts`, event in `src/inngest/events.ts`)

- **`notify-unlinked-tcms-users`** is triggered by `tcms/profiles.unlinked`.
  - It writes one `notifications` row per admin user (path `/admin/tcms-users`) through the bulk `createNotifications` helper.
  - The `eventId` is derived from the Inngest event id, so retries do not duplicate rows.
- **`check-tcms-sync-freshness`** runs on cron `0 */3 * * *`.
  - If `lastContactAt` is older than 12 hours and `staleAlertedAt` is null, it notifies admins "TCMS sync has not reported in X hours".
  - It then sets `staleAlertedAt`, with the staleness condition re-checked in SQL so a contact that arrived in between is not overwritten.
  - The ingest route clears the flag, so there is one alert per outage.
  - It does nothing if the script has never made contact.
- **Lessons applied:** step outputs are JSON-safe (ISO strings and numbers). The staleness age and the ISO timestamp are computed in SQL and coerced explicitly, not parsed from driver strings.
- **Recipients** (`features/attendance/services/admins.ts`): active users with the `hr:admin` right, plus the ADMIN and SUPER ADMIN user types. This follows the existing store-admin pattern. `hasAdminPriviledges` is only a derived session flag, not a column on `users`, so it was not used.

### Admin page (`/admin/tcms-users`)

- **Files:** `app/(protected)/admin/tcms-users/page.tsx`, `features/attendance/components/tcms-users-page.tsx`, `features/attendance/services/data.ts`.
- **Access:** gated with `requirePermission('hr:admin')`. Admin user types hold every right, so they pass too.
- **Table 1:** TCMS users with no employee record. Columns are TCMS id, name, active or suspended (plus a "Not in TCMS" badge), first seen, and last live attendance date. Active only is the default filter, with CSV export.
- **Table 2:** employees with a null `attendance_id` (non-deleted). Columns are employee, payroll number, department, designation and status, with CSV export. ID numbers are not shown.
- **Caching:** the page is uncached, because employee edits do not revalidate the attendance tag.
- **Sidebar:** the "TCMS Users" entry sits under Human Resources and is visible only to `hr:admin`. This needed a small optional per-item `permissions` filter in `app-sidebar.tsx`.

## 3. Files

**New**
- `src/drizzle/schemas/tcms.ts`
- `src/drizzle/migrations/0041_talented_maelstrom.sql` and `meta/0041_snapshot.json`
- `src/features/attendance/utils/{hmac,payload,cache}.ts`
- `src/features/attendance/utils/{hmac,payload}.test.ts`
- `src/features/attendance/services/{ingest,arcjet,admins,data}.ts`
- `src/features/attendance/services/ingest.integration.test.ts` (gated)
- `src/features/attendance/components/tcms-users-page.tsx`
- `src/app/api/tcms/ingest/route.ts` and `route.test.ts`
- `src/app/(protected)/admin/tcms-users/page.tsx`
- `src/inngest/functions/tcms.ts`
- `docs/tcms-ingest-report.md` (this file)

**Modified**
- `src/drizzle/schema.ts`
- `src/drizzle/migrations/meta/_journal.json`
- `src/env/server.ts`
- `src/lib/cache.ts`
- `src/proxy.ts` and `src/proxy.test.ts`
- `src/inngest/events.ts`
- `src/app/api/inngest/route.ts`
- `src/components/layout/app-sidebar.tsx`

## 4. Verification

| Check | Result |
|---|---|
| `pnpm typecheck` (after `next typegen`) | Pass |
| `pnpm vitest run` | 72 files passed, 1 skipped. 435 tests passed, 16 skipped (the DB integration file). |
| ESLint on the new and changed files | No errors, one unused-variable warning in the integration test. `pnpm lint:check` still reports 3 errors in `src/lib/session.test.ts`, which I did not touch. |
| HMAC tests | Valid signature, wrong secret, tampered body, stale timestamp in both directions, the 300 s edge, previous secret accepted, previous secret not configured, and malformed inputs. |
| Payload tests | Trimming, defaults, blank userid, the 500, 500 and 2000 limits, unknown type, out-of-range hours. |
| Route tests (mocked DB, Arcjet and Inngest) | Signed attendance accepted without a session, heartbeat touches state only, stale timestamp returns `serverTime`, bad signature gives a generic 401 with nothing written, 413, 400 and 429. |
| Proxy tests | The ingest path is exempted, and a look-alike path is not. |
| Generated SQL (checked with Drizzle `.toSQL()`, no database) | The correlated NOT EXISTS, the grouped last-attendance join and the tuple-IN soft delete all qualify columns correctly. |
| Generated column on Neon | Accepted. A temp table inside a rolled-back transaction on the `DATABASE_URL` instance (PostgreSQL 18.7) mapped `'123'` to 123 and `'0012'` to 12. `'abc'`, 10 digits and blank gave null. No fallback was needed. |
| Duplicate `attendance_id` query | Returned no rows. No unique index was added. The same database has 178 of 180 employees with a null `attendance_id`, not the ~88 you expected, so it may be a dev copy. |

The only things run against the `DATABASE_URL` database were the read-only `SELECT`s above and the rolled-back temp table. No writes and no migration.

## 5. Deviations from the brief and judgement calls

1. **`dynamic = 'force-dynamic'` omitted.** `cacheComponents` is on, and Next 16 removes that segment config. It would break the build, and a POST handler is never cached anyway. `runtime = 'nodejs'` is kept.
2. **Secret is optional in the env schema.** The app boots without it and the route fails closed with 503. It must be set in Vercel before the script can authenticate.
3. **Undersized snapshot behaviour.** For a snapshot under 50%, the present rows are still upserted (they are real). Marking missing and HR notification are skipped, and the response is 422. An empty payload writes nothing and also returns 422. `lastContactAt` is still refreshed in both cases.
4. **Notification ordering.** The Inngest event is sent first, with a deterministic id derived from a hash of the user ids. `hr_notified_at` is set afterwards. If marking fails, the next snapshot re-selects the same set and Inngest drops the duplicate event. If the send fails, the route returns 500 and the script retries.
5. **Which rights were used.** An `hr:admin` right exists, so recipients and page access use it. The admin user types are included because they hold every right.
6. **Out-of-range values return 400.** Values that Postgres would reject (hours outside ±99.99) are refused up front, with the issues in the response body. Otherwise one bad row would fail the whole transaction with a 500. The script should log that body.
7. **Optional per-item sidebar permissions** were added so HR standard users do not see an admin-only link.

## 6. Open items

1. **Neon branch run (required).** Sign in with `! pnpm dlx neonctl auth`, or supply an API key. Then:
   - create a temporary branch
   - apply migration 0041 to it
   - run `TCMS_TEST_DATABASE_URL=<branch url> pnpm vitest run src/features/attendance`
   - run a full ingest through the route
   - delete the branch
2. **Set `TCMS_INGEST_SECRET`** (and later `_PREVIOUS` for rotation) in the Vercel environments.
3. **Companion script.** The payload contract was implemented exactly as given. If the script changes it, both sides need updating together.
4. **Commit and PR.** Nothing is committed. The PR should call out migration 0041 explicitly.

## 7. Process notes

- **Shell and environment problems:**
  - Several long shell heredocs failed on quoting, so files were written with the Write tool instead.
  - The sidebar file uses CRLF line endings, so a scripted multi-line replace silently missed. The edits were redone with the Edit tool.
  - Python is not installed on this machine.
  - `pnpm dlx neonctl` downloaded the Neon CLI, which confirmed it was not signed in.
- **Local PostgreSQL attempt:**
  - A local PostgreSQL 17 service is running on port 5432 and needs a password I did not have.
  - `.env` contains a commented-out local `DATABASE_URL` pointing at port 5433. I looked only at its host and database name with credentials masked. Nothing was listening on 5433, so I stopped.
- **Checks and linting:**
  - Throwaway scripts used for SQL and database checks were deleted afterwards.
  - `eslint --fix` ran only on the files I created or changed.
