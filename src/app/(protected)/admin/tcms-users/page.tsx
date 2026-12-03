import type { Metadata } from 'next';

import { ErrorBoundaryWithSuspense } from '@/components/custom/error-boundary-with-suspense';
import PageHeader from '@/components/custom/page-header';
import { TcmsUsersPage } from '@/features/attendance/components/tcms-users-page';
import {
  getEmployeesWithoutAttendanceId,
  getUnlinkedTcmsUsers,
} from '@/features/attendance/services/data';
import { requirePermission } from '@/lib/permissions/guards';

export const metadata: Metadata = {
  title: 'TCMS Users',
};

export default function TcmsUsersRoute() {
  return (
    <div className='space-y-6'>
      <PageHeader
        title='TCMS Users'
        description='Attendance users that are not linked to an employee, and employees missing an attendance ID.'
      />
      <ErrorBoundaryWithSuspense
        loaderType='tableOnly'
        errorMessage='There was a problem loading TCMS users'
      >
        <SuspendedTcmsUsers />
      </ErrorBoundaryWithSuspense>
    </div>
  );
}

async function SuspendedTcmsUsers() {
  // Admin user types hold every right, so this admits them plus `hr:admin`.
  await requirePermission('hr:admin', { mode: 'page' });
  const [unlinkedUsers, employeesWithoutId] = await Promise.all([
    getUnlinkedTcmsUsers(),
    getEmployeesWithoutAttendanceId(),
  ]);

  return (
    <TcmsUsersPage
      unlinkedUsers={unlinkedUsers}
      employeesWithoutId={employeesWithoutId}
    />
  );
}
