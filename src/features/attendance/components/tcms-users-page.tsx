'use client';

import type { ColumnDef } from '@tanstack/react-table';

import { DownloadIcon } from 'lucide-react';
import { useMemo, useState } from 'react';

import type {
  EmployeeWithoutAttendanceId,
  UnlinkedTcmsUser,
} from '@/features/attendance/services/data';

import { DataTable } from '@/components/custom/datatable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useExportExcel } from '@/hooks/use-export-excel';

const userColumns: Array<ColumnDef<UnlinkedTcmsUser>> = [
  { accessorKey: 'tcmsUserId', header: 'TCMS ID' },
  { accessorKey: 'name', header: 'Name' },
  {
    accessorKey: 'isActive',
    header: 'Status',
    cell: ({ row }) => (
      <div className='flex gap-1'>
        <Badge variant={row.original.isActive ? 'default' : 'secondary'}>
          {row.original.isActive ? 'Active' : 'Suspended'}
        </Badge>
        {row.original.missingFromSource && (
          <Badge variant='outline'>Not in TCMS</Badge>
        )}
      </div>
    ),
  },
  {
    accessorKey: 'firstSeenAt',
    header: 'First seen',
    cell: ({ row }) => row.original.firstSeenAt.slice(0, 10),
  },
  {
    accessorKey: 'lastAttendanceDate',
    header: 'Last attendance',
    cell: ({ row }) => row.original.lastAttendanceDate ?? 'Never',
  },
];

const employeeColumns: Array<ColumnDef<EmployeeWithoutAttendanceId>> = [
  { accessorKey: 'name', header: 'Employee' },
  { accessorKey: 'payrollNo', header: 'Payroll No' },
  { accessorKey: 'department', header: 'Department' },
  { accessorKey: 'designation', header: 'Designation' },
  { accessorKey: 'status', header: 'Status' },
];

export function TcmsUsersPage({
  unlinkedUsers,
  employeesWithoutId,
}: {
  unlinkedUsers: Array<UnlinkedTcmsUser>;
  employeesWithoutId: Array<EmployeeWithoutAttendanceId>;
}) {
  const [activeOnly, setActiveOnly] = useState(true);
  const exportUsers = useExportExcel('tcms-users-without-employee.csv', {
    escapeFormulas: true,
  });
  const exportEmployees = useExportExcel(
    'employees-without-attendance-id.csv',
    {
      escapeFormulas: true,
    },
  );

  const visibleUsers = useMemo(
    () =>
      activeOnly ? unlinkedUsers.filter((u) => u.isActive) : unlinkedUsers,
    [activeOnly, unlinkedUsers],
  );

  return (
    <div className='space-y-10'>
      <section className='space-y-3'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <div>
            <h2 className='text-lg font-semibold'>
              TCMS users with no employee record ({visibleUsers.length})
            </h2>
            <p className='text-sm text-muted-foreground'>
              Last attendance helps tell former staff from current staff.
            </p>
          </div>
          <div className='flex items-center gap-4'>
            <div className='flex items-center gap-2'>
              <Checkbox
                id='active-only'
                checked={activeOnly}
                onCheckedChange={(value) => setActiveOnly(value === true)}
              />
              <Label htmlFor='active-only'>Active only</Label>
            </div>
            <Button
              variant='outline'
              size='sm'
              disabled={visibleUsers.length === 0}
              onClick={() =>
                exportUsers(
                  visibleUsers.map((u) => ({
                    'TCMS ID': u.tcmsUserId,
                    Name: u.name,
                    Active: u.isActive ? 'Yes' : 'No',
                    'First seen': u.firstSeenAt.slice(0, 10),
                    'Last attendance': u.lastAttendanceDate ?? '',
                  })),
                )
              }
            >
              <DownloadIcon /> Export CSV
            </Button>
          </div>
        </div>
        <DataTable columns={userColumns} data={visibleUsers} denseCell />
      </section>

      <section className='space-y-3'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <h2 className='text-lg font-semibold'>
            Employees with no attendance ID ({employeesWithoutId.length})
          </h2>
          <Button
            variant='outline'
            size='sm'
            disabled={employeesWithoutId.length === 0}
            onClick={() =>
              exportEmployees(
                employeesWithoutId.map((e) => ({
                  'Employee No': e.id,
                  Employee: e.name,
                  'Payroll No': e.payrollNo ?? '',
                  Department: e.department ?? '',
                  Designation: e.designation ?? '',
                  Status: e.status,
                })),
              )
            }
          >
            <DownloadIcon /> Export CSV
          </Button>
        </div>
        <DataTable
          columns={employeeColumns}
          data={employeesWithoutId}
          denseCell
        />
      </section>
    </div>
  );
}
