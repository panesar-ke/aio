import { and, eq, isNull, sql } from 'drizzle-orm';
/**
 * Runs against a real, migrated Postgres. Opt in with
 *   TCMS_TEST_DATABASE_URL=<temporary Neon branch url> pnpm test
 * It TRUNCATES the tcms_* tables, so never point it at production.
 *
 * Alternatively set TCMS_TEST_USE_TEMP_TABLES=1 to create the tcms_* tables as
 * session-local TEMP tables from migration 0041 (single connection). Nothing
 * persists and no migration is needed; only `employees` is read. Use a DIRECT
 * (non-pooler) URL: a transaction pooler may hand each statement a different
 * backend connection, which would send writes to the real tables.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'vitest';

import type db from '@/drizzle/db';

import * as schema from '@/drizzle/schema';
import {
  ingestAttendance,
  ingestProfiles,
  touchSyncState,
  unmarkProfilesNotified,
} from '@/features/attendance/services/ingest';
import {
  type AttendancePayload,
  ingestPayloadSchema,
  type ProfilesPayload,
} from '@/features/attendance/utils/payload';

const url = process.env.TCMS_TEST_DATABASE_URL;

const attendance = (payload: Record<string, unknown>) =>
  ingestPayloadSchema.parse({
    type: 'attendance',
    ...payload,
  }) as AttendancePayload;

const profiles = (payload: Record<string, unknown>) =>
  ingestPayloadSchema.parse({
    type: 'profiles',
    ...payload,
  }) as ProfilesPayload;

// Ids far outside any real employees.attendance_id.
const row = (userid: string, extra: Record<string, unknown> = {}) => ({
  userid,
  date: '2026-11-30',
  shiftNo: 1,
  sourceRowId: 1,
  attIn: '07:58',
  attOut: '17:02',
  workHour: 8.5,
  ...extra,
});

describe.skipIf(!url)('TCMS ingest (database)', () => {
  // One connection: required for TEMP tables, harmless otherwise.
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = drizzle(pool, { schema }) as unknown as typeof db;
  const raw = drizzle(pool, { schema });

  beforeAll(async () => {
    if (!process.env.TCMS_TEST_USE_TEMP_TABLES) return;
    if (new URL(url!).host.includes('-pooler')) {
      throw new Error(
        'TCMS_TEST_USE_TEMP_TABLES needs a direct, non-pooler URL',
      );
    }
    const migration = readFileSync(
      'src/drizzle/migrations/0041_talented_maelstrom.sql',
      'utf8',
    );
    for (const statement of migration.split('--> statement-breakpoint')) {
      await pool.query(statement.replace(/CREATE TABLE/g, 'CREATE TEMP TABLE'));
    }
    // Never write unless unqualified names resolve to the temp tables.
    for (const name of [
      'tcms_attendance',
      'tcms_user_profile',
      'tcms_sync_state',
    ]) {
      const { rows } = await pool.query(
        `select '${name}'::regclass::oid = 'pg_temp.${name}'::regclass::oid as ok`,
      );
      if (!rows[0].ok)
        throw new Error(`${name} does not resolve to a temp table`);
    }
  });

  beforeEach(async () => {
    await raw.execute(
      sql`TRUNCATE tcms_attendance, tcms_user_profile, tcms_sync_state`,
    );
  });
  afterAll(async () => {
    await pool.end();
  });

  const allAttendance = () =>
    raw
      .select()
      .from(schema.tcmsAttendance)
      .orderBy(schema.tcmsAttendance.tcmsUserId);

  describe('attendance', () => {
    test('accepts a row for a user unknown to profiles and employees', async () => {
      const result = await ingestAttendance(
        client,
        attendance({ rows: [row('900000001')] }),
      );
      expect(result).toEqual({ upserted: 1, deleted: 0 });
      const [stored] = await allAttendance();
      expect(stored).toMatchObject({
        tcmsUserId: '900000001',
        workDate: '2026-11-30',
        attIn: '07:58',
        workHour: '8.50',
        deletedAt: null,
      });
    });

    test('is idempotent: the same batch twice leaves identical data', async () => {
      const payload = attendance({
        rows: [row('900000001'), row('900000002', { shiftNo: 2 })],
      });
      await ingestAttendance(client, payload);
      const first = await allAttendance();
      await ingestAttendance(client, payload);
      const second = await allAttendance();

      expect(second).toHaveLength(2);
      const strip = (rows: typeof first) =>
        rows.map(({ lastIngestedAt: _l, ...rest }) => rest);
      expect(strip(second)).toEqual(strip(first));
    });

    test('updates changed values in place', async () => {
      await ingestAttendance(client, attendance({ rows: [row('900000001')] }));
      await ingestAttendance(
        client,
        attendance({ rows: [row('900000001', { attOut: '18:30' })] }),
      );
      const rows = await allAttendance();
      expect(rows).toHaveLength(1);
      expect(rows[0].attOut).toBe('18:30');
    });

    test('deletions are soft, and a re-sent key is revived', async () => {
      await ingestAttendance(client, attendance({ rows: [row('900000001')] }));
      const key = { userid: '900000001', date: '2026-11-30', shiftNo: 1 };

      const gone = await ingestAttendance(
        client,
        attendance({ rows: [], deletions: [key] }),
      );
      expect(gone.deleted).toBe(1);
      let rows = await allAttendance();
      expect(rows).toHaveLength(1);
      expect(rows[0].deletedAt).not.toBeNull();

      await ingestAttendance(client, attendance({ rows: [row('900000001')] }));
      rows = await allAttendance();
      expect(rows).toHaveLength(1);
      expect(rows[0].deletedAt).toBeNull();
    });

    test('a stale replay neither reverts newer data nor revives a deletion', async () => {
      const v1 = row('900000001', {
        attOut: '17:00',
        updatedAt: '2026-11-30T18:00:00+03:00',
      });
      const v2 = row('900000001', {
        attOut: '18:30',
        updatedAt: '2026-11-30T19:00:00+03:00',
      });
      await ingestAttendance(client, attendance({ rows: [v1] }));
      await ingestAttendance(client, attendance({ rows: [v2] }));
      await ingestAttendance(client, attendance({ rows: [v1] }));
      expect((await allAttendance())[0].attOut).toBe('18:30');

      await ingestAttendance(
        client,
        attendance({
          rows: [],
          deletions: [{ userid: '900000001', date: '2026-11-30', shiftNo: 1 }],
        }),
      );
      await ingestAttendance(client, attendance({ rows: [v2] }));
      expect((await allAttendance())[0].deletedAt).not.toBeNull();

      // A genuinely newer version revives it.
      const v3 = row('900000001', {
        attOut: '19:00',
        updatedAt: '2026-12-01T08:00:00+03:00',
      });
      await ingestAttendance(client, attendance({ rows: [v3] }));
      const [stored] = await allAttendance();
      expect(stored.deletedAt).toBeNull();
      expect(stored.attOut).toBe('19:00');
    });

    test('deleting an unknown key is a no-op', async () => {
      const result = await ingestAttendance(
        client,
        attendance({
          rows: [],
          deletions: [{ userid: '1', date: '2026-01-01', shiftNo: 1 }],
        }),
      );
      expect(result.deleted).toBe(0);
    });

    test('duplicate keys inside one batch do not fail', async () => {
      const result = await ingestAttendance(
        client,
        attendance({
          rows: [row('900000001'), row('900000001', { attOut: '19:00' })],
        }),
      );
      expect(result.upserted).toBe(1);
      expect((await allAttendance())[0].attOut).toBe('19:00');
    });

    test('keeps an overnight shift exactly as sent', async () => {
      await ingestAttendance(
        client,
        attendance({
          rows: [row('900000001', { attIn: '22:00', attOut: '06:00' })],
        }),
      );
      const [stored] = await allAttendance();
      expect([stored.attIn, stored.attOut]).toEqual(['22:00', '06:00']);
    });
  });

  describe('profiles', () => {
    const roster = (ids: Array<string>) =>
      ids.map((id) => ({ userid: id, name: `N${id}`, lastname: 'L' }));
    const allProfiles = () =>
      raw
        .select()
        .from(schema.tcmsUserProfile)
        .orderBy(schema.tcmsUserProfile.tcmsUserId);
    const ids = Array.from({ length: 10 }, (_, i) => String(900000100 + i));

    test('generated column accepts the expression and maps numeric ids', async () => {
      await ingestProfiles(
        client,
        profiles({
          rows: roster([
            '900000100',
            'abc',
            '0012',
            '1000000000',
            '2147483647',
            '2147483648',
          ]),
          initialLoad: true,
        }),
      );
      const stored = await allProfiles();
      const byId = Object.fromEntries(
        stored.map((p) => [p.tcmsUserId, p.tcmsUserIdNum]),
      );
      expect(byId).toEqual({
        '900000100': 900000100,
        abc: null,
        '0012': 12,
        // Ten digits, valid integers.
        '1000000000': 1000000000,
        '2147483647': 2147483647,
        // Out of integer range: null, not an error.
        '2147483648': null,
      });
    });

    test('initial load suppresses notification and stamps everyone', async () => {
      const result = await ingestProfiles(
        client,
        profiles({ rows: roster(ids), initialLoad: true }),
      );
      expect(result).toMatchObject({ ok: true, upserted: 10, toNotify: [] });
      const stored = await allProfiles();
      expect(stored.every((p) => p.hrNotifiedAt !== null)).toBe(true);
    });

    test('a later snapshot reports only new, active, unlinked users once', async () => {
      await ingestProfiles(
        client,
        profiles({ rows: roster(ids), initialLoad: true }),
      );

      const withNew = [
        ...roster(ids),
        ...roster(['900000200']),
        { userid: '900000201', suspendedDate: '2020-01-01' },
      ];
      const result = await ingestProfiles(client, profiles({ rows: withNew }));
      if (!result.ok) throw new Error('expected ok');
      expect(result.toNotify).toEqual(['900000200']);

      // Stamped inside ingestProfiles, so an immediate resend finds nothing.
      const again = await ingestProfiles(client, profiles({ rows: withNew }));
      if (!again.ok) throw new Error('expected ok');
      expect(again.toNotify).toEqual([]);
    });

    test('unmarking releases profiles for the next snapshot', async () => {
      await ingestProfiles(
        client,
        profiles({ rows: roster(ids), initialLoad: true }),
      );
      const withNew = [...roster(ids), ...roster(['900000200'])];
      const first = await ingestProfiles(client, profiles({ rows: withNew }));
      if (!first.ok) throw new Error('expected ok');
      await unmarkProfilesNotified(client, first.toNotify);
      const second = await ingestProfiles(client, profiles({ rows: withNew }));
      if (!second.ok) throw new Error('expected ok');
      expect(second.toNotify).toEqual(['900000200']);
    });

    test('initialLoad is ignored once the roster is established', async () => {
      await ingestProfiles(
        client,
        profiles({ rows: roster(ids), initialLoad: true }),
      );
      const result = await ingestProfiles(
        client,
        profiles({
          rows: [...roster(ids), ...roster(['900000300'])],
          initialLoad: true,
        }),
      );
      if (!result.ok) throw new Error('expected ok');
      expect(result.toNotify).toEqual(['900000300']);
    });

    test('absent rows are marked missing, never deleted, and revive when back', async () => {
      await ingestProfiles(
        client,
        profiles({ rows: roster(ids), initialLoad: true }),
      );
      const dropped = ids[9];

      const result = await ingestProfiles(
        client,
        profiles({ rows: roster(ids.slice(0, 9)) }),
      );
      expect(result).toMatchObject({ ok: true, markedMissing: 1 });
      let stored = await allProfiles();
      expect(stored).toHaveLength(10);
      expect(
        stored.find((p) => p.tcmsUserId === dropped)?.missingFromSourceAt,
      ).not.toBeNull();

      await ingestProfiles(client, profiles({ rows: roster(ids) }));
      stored = await allProfiles();
      expect(stored.every((p) => p.missingFromSourceAt === null)).toBe(true);
    });

    test('an empty payload marks nobody missing', async () => {
      await ingestProfiles(
        client,
        profiles({ rows: roster(ids), initialLoad: true }),
      );
      const result = await ingestProfiles(client, profiles({ rows: [] }));
      expect(result).toMatchObject({ ok: false, error: 'empty_snapshot' });
      const missing = await raw
        .select()
        .from(schema.tcmsUserProfile)
        .where(and(sql`missing_from_source_at is not null`));
      expect(missing).toHaveLength(0);
    });

    test('a payload under 50% of known rows marks nobody missing', async () => {
      await ingestProfiles(
        client,
        profiles({ rows: roster(ids), initialLoad: true }),
      );
      const result = await ingestProfiles(
        client,
        profiles({ rows: roster(ids.slice(0, 4)) }),
      );
      expect(result).toMatchObject({
        ok: false,
        error: 'snapshot_too_small',
        received: 4,
        known: 10,
      });
      const stored = await allProfiles();
      expect(stored.every((p) => p.missingFromSourceAt === null)).toBe(true);
    });

    test('exactly 50% is accepted', async () => {
      await ingestProfiles(
        client,
        profiles({ rows: roster(ids), initialLoad: true }),
      );
      const result = await ingestProfiles(
        client,
        profiles({ rows: roster(ids.slice(0, 5)) }),
      );
      expect(result).toMatchObject({ ok: true, markedMissing: 5 });
    });
  });

  describe('sync state', () => {
    test('contact is always stamped and the stale flag is cleared', async () => {
      await touchSyncState(client, 'heartbeat');
      await raw
        .update(schema.tcmsSyncState)
        .set({ staleAlertedAt: sql`now()` })
        .where(eq(schema.tcmsSyncState.id, 'tcms'));

      await touchSyncState(client, 'attendance');
      const [state] = await raw.select().from(schema.tcmsSyncState);
      expect(state.lastContactAt).not.toBeNull();
      expect(state.lastAttendanceSyncAt).not.toBeNull();
      expect(state.lastProfilesSyncAt).toBeNull();
      expect(state.staleAlertedAt).toBeNull();
    });
  });

  test('live attendance helper excludes soft-deleted rows', async () => {
    await ingestAttendance(client, attendance({ rows: [row('900000001')] }));
    await ingestAttendance(
      client,
      attendance({
        rows: [],
        deletions: [{ userid: '900000001', date: '2026-11-30', shiftNo: 1 }],
      }),
    );
    const live = await raw
      .select()
      .from(schema.tcmsAttendance)
      .where(schema.isLiveAttendance());
    expect(live).toHaveLength(0);
    expect(isNull).toBeTypeOf('function');
  });
});
