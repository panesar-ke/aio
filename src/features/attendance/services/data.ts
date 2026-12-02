import { and, eq, max, notExists, sql } from 'drizzle-orm';

import db from '@/drizzle/db';
import {
  departments,
  designations,
  employees,
  isActiveTcmsUser,
  isLiveAttendance,
  tcmsAttendance,
  tcmsUserProfile,
} from '@/drizzle/schema';

// Deliberately uncached: this page is rarely opened, and employee edits (which
// change the linked/unlinked split) do not revalidate the attendance tag.

export async function getUnlinkedTcmsUsers() {
  const lastAttendance = db
    .select({
      tcmsUserId: tcmsAttendance.tcmsUserId,
      lastDate: max(tcmsAttendance.workDate).as('last_attendance_date'),
    })
    .from(tcmsAttendance)
    .where(isLiveAttendance())
    .groupBy(tcmsAttendance.tcmsUserId)
    .as('last_attendance');

  const p = tcmsUserProfile;
  const rows = await db
    .select({
      tcmsUserId: p.tcmsUserId,
      firstName: p.firstName,
      lastName: p.lastName,
      isActive: sql<boolean>`${isActiveTcmsUser()}`,
      suspendedDate: p.suspendedDate,
      missingFromSource: sql<boolean>`${p.missingFromSourceAt} is not null`,
      firstSeenAt: p.firstSeenAt,
      lastAttendanceDate: lastAttendance.lastDate,
    })
    .from(p)
    .leftJoin(lastAttendance, eq(lastAttendance.tcmsUserId, p.tcmsUserId))
    .where(
      notExists(
        db
          .select({ one: sql`1` })
          .from(employees)
          .where(
            and(
              eq(employees.attendanceId, p.tcmsUserIdNum),
              eq(employees.isDeleted, false),
            ),
          ),
      ),
    )
    .orderBy(p.tcmsUserId);

  // Coerce explicitly: raw driver values, not typed ones.
  return rows.map((row) => ({
    tcmsUserId: row.tcmsUserId,
    name: [row.firstName, row.lastName].filter(Boolean).join(' ') || '-',
    isActive: row.isActive === true,
    missingFromSource: row.missingFromSource === true,
    firstSeenAt: String(row.firstSeenAt),
    lastAttendanceDate: row.lastAttendanceDate
      ? String(row.lastAttendanceDate)
      : null,
  }));
}

export type UnlinkedTcmsUser = Awaited<
  ReturnType<typeof getUnlinkedTcmsUsers>
>[number];

export async function getEmployeesWithoutAttendanceId() {
  const rows = await db
    .select({
      id: employees.id,
      surname: employees.surname,
      otherNames: employees.otherNames,
      payrollNo: employees.payrollNo,
      department: departments.departmentName,
      designation: designations.designationName,
      status: employees.employeeStatus,
    })
    .from(employees)
    .leftJoin(departments, eq(departments.id, employees.department))
    .leftJoin(designations, eq(designations.id, employees.designation))
    .where(
      and(
        sql`${employees.attendanceId} is null`,
        eq(employees.isDeleted, false),
      ),
    )
    .orderBy(employees.surname, employees.otherNames);

  return rows.map((row) => ({
    id: row.id,
    name: `${row.otherNames} ${row.surname}`.trim(),
    payrollNo: row.payrollNo ?? null,
    department: row.department ?? null,
    designation: row.designation ?? null,
    status: row.status,
  }));
}

export type EmployeeWithoutAttendanceId = Awaited<
  ReturnType<typeof getEmployeesWithoutAttendanceId>
>[number];
