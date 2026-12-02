import { isNull, or, sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const tz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'string' });

/** Roster snapshot of TCMS users. Never depends on `employees`. */
export const tcmsUserProfile = pgTable(
  'tcms_user_profile',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    // Trimmed text, source of truth.
    tcmsUserId: text('tcms_user_id').notNull().unique(),
    // Numeric view of the id, for joining employees.attendance_id.
    tcmsUserIdNum: integer('tcms_user_id_num').generatedAlwaysAs(
      // Nested CASE guarantees the bigint cast only runs on all-digit values.
      sql`CASE WHEN tcms_user_id ~ '^[0-9]{1,18}$' THEN CASE WHEN tcms_user_id::bigint <= 2147483647 THEN tcms_user_id::integer END END`,
    ),
    tcmsAutoNo: integer('tcms_auto_no'),
    firstName: text('first_name'),
    lastName: text('last_name'),
    suspendedDate: date('suspended_date'),
    tcmsCreatedAt: tz('tcms_created_at'),
    tcmsUpdatedAt: tz('tcms_updated_at'),
    firstSeenAt: tz('first_seen_at').defaultNow().notNull(),
    lastSyncedAt: tz('last_synced_at').notNull(),
    missingFromSourceAt: tz('missing_from_source_at'),
    hrNotifiedAt: tz('hr_notified_at'),
  },
  (t) => [index('tcms_user_profile_id_num_idx').on(t.tcmsUserIdNum)],
);

/** Daily attendance sheet rows. No foreign keys on purpose. */
export const tcmsAttendance = pgTable(
  'tcms_attendance',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tcmsUserId: text('tcms_user_id').notNull(),
    workDate: date('work_date').notNull(),
    shiftNo: integer('shift_no').notNull(),
    sourceRowId: integer('source_row_id'),
    dayType: text('day_type'),
    // Raw TCMS codes, no lookups yet.
    leaveType: integer('leave_type').notNull().default(0),
    scheduleId: integer('schedule_id').notNull().default(0),
    // Bare HH:MM exactly as TCMS stores them; out < in means overnight.
    attIn: text('att_in'),
    attBreak: text('att_break'),
    attResume: text('att_resume'),
    attOut: text('att_out'),
    attOt: text('att_ot'),
    attDone: text('att_done'),
    workHour: numeric('work_hour', { precision: 4, scale: 2 }),
    otHour: numeric('ot_hour', { precision: 4, scale: 2 }),
    diffOtHour: numeric('diff_ot_hour', { precision: 4, scale: 2 }),
    shortHour: numeric('short_hour', { precision: 4, scale: 2 }),
    hasMissPunch: boolean('has_miss_punch').notNull().default(false),
    remarkCode: integer('remark_code').notNull().default(0),
    sourceCreatedAt: tz('source_created_at'),
    sourceUpdatedAt: tz('source_updated_at'),
    // Soft delete.
    deletedAt: tz('deleted_at'),
    firstIngestedAt: tz('first_ingested_at').defaultNow().notNull(),
    lastIngestedAt: tz('last_ingested_at').notNull(),
  },
  (t) => [
    uniqueIndex('tcms_attendance_user_date_shift_idx').on(
      t.tcmsUserId,
      t.workDate,
      t.shiftNo,
    ),
    index('tcms_attendance_work_date_idx').on(t.workDate),
  ],
);

/** Single row, id = 'tcms'. */
export const tcmsSyncState = pgTable('tcms_sync_state', {
  id: text().primaryKey().default('tcms'),
  lastContactAt: tz('last_contact_at'),
  lastProfilesSyncAt: tz('last_profiles_sync_at'),
  lastAttendanceSyncAt: tz('last_attendance_sync_at'),
  staleAlertedAt: tz('stale_alerted_at'),
});

/**
 * "Active" is derived, never stored. Use this everywhere a query needs it.
 */
export const isActiveTcmsUser = () =>
  or(
    isNull(tcmsUserProfile.suspendedDate),
    // TCMS dates are Nairobi-local; the database session runs in UTC.
    sql`${tcmsUserProfile.suspendedDate} > (now() at time zone 'Africa/Nairobi')::date`,
  )!;

/** "Live attendance" excludes soft-deleted rows. Use this in every query. */
export const isLiveAttendance = () => isNull(tcmsAttendance.deletedAt);
