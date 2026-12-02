import { describe, expect, test } from 'vitest';

import { ingestPayloadSchema } from '@/features/attendance/utils/payload';

const attendanceRow = {
  userid: ' 123 ',
  date: '2026-11-30',
  shiftNo: 1,
  workHour: 8.5,
};

describe('ingestPayloadSchema', () => {
  test('accepts a heartbeat', () => {
    expect(ingestPayloadSchema.safeParse({ type: 'heartbeat' }).success).toBe(
      true,
    );
  });

  test('trims strings and applies defaults', () => {
    const parsed = ingestPayloadSchema.parse({
      type: 'attendance',
      rows: [{ ...attendanceRow, attIn: ' 07:58 ', attOut: '  ' }],
    });
    if (parsed.type !== 'attendance') throw new Error('wrong type');
    expect(parsed.deletions).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      userid: '123',
      attIn: '07:58',
      attOut: null,
      workHour: '8.50',
      leaveType: 0,
      hasMissPunch: false,
    });
  });

  test('rejects a blank userid', () => {
    for (const userid of ['', '   ']) {
      expect(
        ingestPayloadSchema.safeParse({
          type: 'attendance',
          rows: [{ ...attendanceRow, userid }],
        }).success,
      ).toBe(false);
    }
  });

  test('enforces row and deletion limits', () => {
    const rows = Array.from({ length: 501 }, () => attendanceRow);
    expect(
      ingestPayloadSchema.safeParse({ type: 'attendance', rows }).success,
    ).toBe(false);

    const deletions = Array.from({ length: 501 }, () => ({
      userid: '1',
      date: '2026-11-29',
      shiftNo: 1,
    }));
    expect(
      ingestPayloadSchema.safeParse({ type: 'attendance', rows: [], deletions })
        .success,
    ).toBe(false);

    const profiles = Array.from({ length: 2001 }, (_, i) => ({
      userid: String(i + 1),
    }));
    expect(
      ingestPayloadSchema.safeParse({ type: 'profiles', rows: profiles })
        .success,
    ).toBe(false);
  });

  test('rejects an unknown type and out-of-range hours', () => {
    expect(ingestPayloadSchema.safeParse({ type: 'nope' }).success).toBe(false);
    expect(
      ingestPayloadSchema.safeParse({
        type: 'attendance',
        rows: [{ ...attendanceRow, workHour: 100 }],
      }).success,
    ).toBe(false);
  });
});
