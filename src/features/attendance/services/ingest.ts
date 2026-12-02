import type { PgColumn } from 'drizzle-orm/pg-core';

import { and, count, inArray, isNull, lt, sql } from 'drizzle-orm';

import type db from '@/drizzle/db';
import type {
  AttendancePayload,
  ProfilesPayload,
} from '@/features/attendance/utils/payload';

import {
  employees,
  isActiveTcmsUser,
  tcmsAttendance,
  tcmsSyncState,
  tcmsUserProfile,
} from '@/drizzle/schema';

type Database = typeof db;

/** Overwrite a column with the incoming (proposed) value on conflict. */
const excluded = (column: PgColumn) => sql.raw(`excluded."${column.name}"`);

function dedupeLastWins<T>(items: Array<T>, keyOf: (item: T) => string) {
  return Array.from(new Map(items.map((item) => [keyOf(item), item])).values());
}

export type AttendanceIngestResult = { upserted: number; deleted: number };

/**
 * One transaction. Deletions are applied first so a key present in both lists
 * ends up live (the row is the newer fact). Rows are never rejected because
 * the user is unknown to `tcms_user_profile` or `employees`.
 */
export async function ingestAttendance(
  client: Database,
  payload: AttendancePayload,
): Promise<AttendanceIngestResult> {
  const rows = dedupeLastWins(
    payload.rows,
    (r) => `${r.userid}|${r.date}|${r.shiftNo}`,
  );
  const deletions = dedupeLastWins(
    payload.deletions,
    (d) => `${d.userid}|${d.date}|${d.shiftNo}`,
  );

  return client.transaction(async (tx) => {
    const t = tcmsAttendance;

    let deleted = 0;
    if (deletions.length > 0) {
      const keys = sql.join(
        deletions.map(
          (d) =>
            sql`(${d.userid}::text, ${d.date}::date, ${d.shiftNo}::integer)`,
        ),
        sql`, `,
      );
      const result = await tx
        .update(t)
        .set({ deletedAt: sql`now()` })
        .where(
          and(
            isNull(t.deletedAt),
            sql`(${t.tcmsUserId}, ${t.workDate}, ${t.shiftNo}) in (${keys})`,
          ),
        )
        .returning({ id: t.id });
      deleted = result.length;
    }

    if (rows.length > 0) {
      await tx
        .insert(t)
        .values(
          rows.map((r) => ({
            tcmsUserId: r.userid,
            workDate: r.date,
            shiftNo: r.shiftNo,
            sourceRowId: r.sourceRowId,
            dayType: r.dayType,
            leaveType: r.leaveType,
            scheduleId: r.scheduleId,
            attIn: r.attIn,
            attBreak: r.attBreak,
            attResume: r.attResume,
            attOut: r.attOut,
            attOt: r.attOt,
            attDone: r.attDone,
            workHour: r.workHour,
            otHour: r.otHour,
            diffOtHour: r.diffOtHour,
            shortHour: r.shortHour,
            hasMissPunch: r.hasMissPunch,
            remarkCode: r.remark,
            sourceCreatedAt: r.createdAt,
            sourceUpdatedAt: r.updatedAt,
            lastIngestedAt: sql`now()`,
          })),
        )
        .onConflictDoUpdate({
          target: [t.tcmsUserId, t.workDate, t.shiftNo],
          // Skip stale replays: a delayed older batch must not revert newer data
          // or revive a row that was deleted after that version. Rows without
          // timestamps are always applied.
          setWhere: sql`(
            ${t.sourceUpdatedAt} is null
            or excluded.source_updated_at is null
            or excluded.source_updated_at > ${t.sourceUpdatedAt}
            or (${t.deletedAt} is null and excluded.source_updated_at = ${t.sourceUpdatedAt})
          )`,
          set: {
            sourceRowId: excluded(t.sourceRowId),
            dayType: excluded(t.dayType),
            leaveType: excluded(t.leaveType),
            scheduleId: excluded(t.scheduleId),
            attIn: excluded(t.attIn),
            attBreak: excluded(t.attBreak),
            attResume: excluded(t.attResume),
            attOut: excluded(t.attOut),
            attOt: excluded(t.attOt),
            attDone: excluded(t.attDone),
            workHour: excluded(t.workHour),
            otHour: excluded(t.otHour),
            diffOtHour: excluded(t.diffOtHour),
            shortHour: excluded(t.shortHour),
            hasMissPunch: excluded(t.hasMissPunch),
            remarkCode: excluded(t.remarkCode),
            sourceCreatedAt: excluded(t.sourceCreatedAt),
            sourceUpdatedAt: excluded(t.sourceUpdatedAt),
            deletedAt: null,
            lastIngestedAt: sql`now()`,
          },
        });
    }

    return { upserted: rows.length, deleted };
  });
}

export type ProfilesIngestResult =
  | {
      ok: true;
      upserted: number;
      markedMissing: number;
      /** Active, un-notified profiles with no employee. Empty on initial load. */
      toNotify: Array<string>;
    }
  | {
      ok: false;
      error: 'empty_snapshot' | 'snapshot_too_small';
      received: number;
      known: number;
    };

/** Fraction of currently-known profiles a snapshot must contain. */
export const MIN_SNAPSHOT_RATIO = 0.5;

/**
 * Upserts the full roster. Rows absent from the payload are marked missing
 * (never deleted) unless the snapshot looks like a partial or failed read, in
 * which case the present rows are still upserted (they are real) but nothing is
 * marked and nobody is notified.
 */
export async function ingestProfiles(
  client: Database,
  payload: ProfilesPayload,
): Promise<ProfilesIngestResult> {
  const rows = dedupeLastWins(payload.rows, (r) => r.userid);
  const p = tcmsUserProfile;

  return client.transaction(async (tx) => {
    const [{ known }] = await tx
      .select({ known: count() })
      .from(p)
      .where(isNull(p.missingFromSourceAt));
    const [{ total }] = await tx.select({ total: count() }).from(p);
    // `initialLoad` is only honoured on an empty roster, so a stale script
    // default cannot silence HR notifications for an established system.
    const isInitialLoad = payload.initialLoad && total === 0;

    if (rows.length === 0) {
      return {
        ok: false as const,
        error: 'empty_snapshot' as const,
        received: 0,
        known,
      };
    }

    await tx
      .insert(p)
      .values(
        rows.map((r) => ({
          tcmsUserId: r.userid,
          tcmsAutoNo: r.autoNo,
          firstName: r.name,
          lastName: r.lastname,
          suspendedDate: r.suspendedDate,
          tcmsCreatedAt: r.createdAt,
          tcmsUpdatedAt: r.updatedAt,
          lastSyncedAt: sql`now()`,
          missingFromSourceAt: null,
        })),
      )
      .onConflictDoUpdate({
        target: p.tcmsUserId,
        set: {
          tcmsAutoNo: excluded(p.tcmsAutoNo),
          firstName: excluded(p.firstName),
          lastName: excluded(p.lastName),
          suspendedDate: excluded(p.suspendedDate),
          tcmsCreatedAt: excluded(p.tcmsCreatedAt),
          tcmsUpdatedAt: excluded(p.tcmsUpdatedAt),
          lastSyncedAt: sql`now()`,
          missingFromSourceAt: null,
        },
      });

    if (rows.length < known * MIN_SNAPSHOT_RATIO) {
      return {
        ok: false as const,
        error: 'snapshot_too_small' as const,
        received: rows.length,
        known,
      };
    }

    // now() is the transaction start, so every row just upserted carries it;
    // anything older was absent from this snapshot.
    const missing = await tx
      .update(p)
      .set({ missingFromSourceAt: sql`now()` })
      .where(and(isNull(p.missingFromSourceAt), lt(p.lastSyncedAt, sql`now()`)))
      .returning({ id: p.id });

    let toNotify: Array<string> = [];
    if (isInitialLoad) {
      await tx
        .update(p)
        .set({ hrNotifiedAt: sql`now()` })
        .where(isNull(p.hrNotifiedAt));
    } else {
      const unlinked = await tx
        .select({ tcmsUserId: p.tcmsUserId })
        .from(p)
        .where(
          and(
            isNull(p.hrNotifiedAt),
            isNull(p.missingFromSourceAt),
            isActiveTcmsUser(),
            sql`NOT EXISTS (SELECT 1 FROM ${employees} WHERE ${employees.attendanceId} = ${p.tcmsUserIdNum} AND ${employees.isDeleted} = false)`,
          ),
        )
        .orderBy(p.tcmsUserId);
      toNotify = unlinked.map((u) => u.tcmsUserId);

      // Stamp in the same transaction so a failure after the event is queued
      // cannot cause a second, overlapping notification.
      if (toNotify.length > 0) {
        await tx
          .update(p)
          .set({ hrNotifiedAt: sql`now()` })
          .where(inArray(p.tcmsUserId, toNotify));
      }
    }

    return {
      ok: true as const,
      upserted: rows.length,
      markedMissing: missing.length,
      toNotify,
    };
  });
}

/** Compensates for ingestProfiles when the HR event could not be queued. */
export async function unmarkProfilesNotified(
  client: Database,
  tcmsUserIds: Array<string>,
) {
  if (tcmsUserIds.length === 0) return;
  await client
    .update(tcmsUserProfile)
    .set({ hrNotifiedAt: null })
    .where(inArray(tcmsUserProfile.tcmsUserId, tcmsUserIds));
}

export type SyncKind = 'profiles' | 'attendance' | 'heartbeat' | 'contact';

/**
 * Records contact and clears the stale flag so the next outage alerts again.
 * `contact` only refreshes lastContactAt (used when a snapshot was rejected).
 */
export async function touchSyncState(client: Database, kind: SyncKind) {
  const s = tcmsSyncState;
  const typeSpecific =
    kind === 'profiles'
      ? { lastProfilesSyncAt: sql`now()` }
      : kind === 'attendance'
        ? { lastAttendanceSyncAt: sql`now()` }
        : {};
  await client
    .insert(s)
    .values({
      id: 'tcms',
      lastContactAt: sql`now()`,
      staleAlertedAt: null,
      ...typeSpecific,
    })
    .onConflictDoUpdate({
      target: s.id,
      set: { lastContactAt: sql`now()`, staleAlertedAt: null, ...typeSpecific },
    });
}
