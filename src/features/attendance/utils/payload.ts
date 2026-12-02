import { z } from 'zod';

export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_ATTENDANCE_ROWS = 500;
export const MAX_ATTENDANCE_DELETIONS = 500;
export const MAX_PROFILE_ROWS = 2000;

const int32 = z.number().int().min(-2147483648).max(2147483647);

const userid = z
  .union([z.string(), z.number().int()])
  .transform((v) => String(v).trim())
  .pipe(z.string().min(1).max(64));

/** Trimmed string; blank becomes null. */
const optionalText = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const isoDate = z.iso.date();
const isoDateTime = z.iso
  .datetime({ offset: true })
  .nullish()
  .transform((v) => v ?? null);

/** numeric(4,2) column: reject what Postgres would reject. */
const hours = z
  .number()
  .min(-99.99)
  .max(99.99)
  .nullish()
  .transform((v) => (v == null ? null : v.toFixed(2)));

const profileRow = z.object({
  userid,
  autoNo: int32.nullish().transform((v) => v ?? null),
  name: optionalText(),
  lastname: optionalText(),
  suspendedDate: isoDate.nullish().transform((v) => v ?? null),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

const attendanceRow = z.object({
  userid,
  date: isoDate,
  shiftNo: int32,
  sourceRowId: int32.nullish().transform((v) => v ?? null),
  dayType: optionalText(64),
  leaveType: int32.nullish().transform((v) => v ?? 0),
  scheduleId: int32.nullish().transform((v) => v ?? 0),
  attIn: optionalText(16),
  attBreak: optionalText(16),
  attResume: optionalText(16),
  attOut: optionalText(16),
  attOt: optionalText(16),
  attDone: optionalText(16),
  workHour: hours,
  otHour: hours,
  diffOtHour: hours,
  shortHour: hours,
  hasMissPunch: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  remark: int32.nullish().transform((v) => v ?? 0),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

const deletionRow = z.object({ userid, date: isoDate, shiftNo: int32 });

export const ingestPayloadSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('profiles'),
    initialLoad: z.boolean().default(false),
    rows: z.array(profileRow).max(MAX_PROFILE_ROWS),
  }),
  z.object({
    type: z.literal('attendance'),
    rows: z.array(attendanceRow).max(MAX_ATTENDANCE_ROWS).default([]),
    deletions: z.array(deletionRow).max(MAX_ATTENDANCE_DELETIONS).default([]),
  }),
  z.object({ type: z.literal('heartbeat') }),
]);

export type IngestPayload = z.infer<typeof ingestPayloadSchema>;
export type ProfilesPayload = Extract<IngestPayload, { type: 'profiles' }>;
export type AttendancePayload = Extract<IngestPayload, { type: 'attendance' }>;
