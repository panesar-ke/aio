import { and, eq, inArray, or } from 'drizzle-orm';

import db from '@/drizzle/db';
import { permissions, users } from '@/drizzle/schema';
import { ADMIN_USER_TYPES } from '@/lib/permissions/service';

/**
 * Who handles TCMS linking: holders of the `hr:admin` right plus the ADMIN /
 * SUPER ADMIN user types (which implicitly hold every right). Same shape as
 * getStoreAdminUserIds.
 */
export async function getTcmsAdminUserIds(): Promise<Array<string>> {
  const rows = await db
    .selectDistinct({ id: users.id })
    .from(users)
    .leftJoin(permissions, eq(permissions.userId, users.id))
    .where(
      and(
        eq(users.active, true),
        or(
          eq(permissions.permission, 'hr:admin'),
          inArray(
            users.userType,
            Array.from(ADMIN_USER_TYPES) as Array<'ADMIN' | 'SUPER ADMIN'>,
          ),
        ),
      ),
    );

  return rows.map((row) => row.id);
}
