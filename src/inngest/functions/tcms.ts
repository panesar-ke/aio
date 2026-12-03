import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { cron } from 'inngest';

import db from '@/drizzle/db';
import { tcmsSyncState } from '@/drizzle/schema';
import { getTcmsAdminUserIds } from '@/features/attendance/services/admins';
import { createNotifications } from '@/features/global/services/actions';
import { inngest } from '@/inngest/client';
import { tcmsProfilesUnlinkedEvent } from '@/inngest/events';

const ADMIN_PATH = '/admin/tcms-users';
const STALE_AFTER_HOURS = 12;

export const notifyUnlinkedTcmsUsers = inngest.createFunction(
  {
    id: 'notify-unlinked-tcms-users',
    retries: 3,
    triggers: [tcmsProfilesUnlinkedEvent],
  },
  async ({ event, step }) => {
    const { count } = event.data;

    return step.run('notify-admins', async () => {
      const adminIds = await getTcmsAdminUserIds();
      const noun = count === 1 ? 'user has' : 'users have';

      // eventId is derived from the (deterministic) Inngest event id, so a
      // retry of this step inserts nothing twice.
      await createNotifications(
        adminIds.map((userId) => ({
          userId,
          title: 'New TCMS users need linking',
          message: `${count} new TCMS ${noun} no employee record. Review them and set the attendance ID on the matching employee.`,
          path: ADMIN_PATH,
          notificationType: 'tcms-unlinked-users',
          eventId: `tcms-unlinked:${event.id}`,
        })),
      );

      return { notifiedCount: adminIds.length };
    });
  },
);

export const checkTcmsSyncFreshness = inngest.createFunction(
  {
    id: 'check-tcms-sync-freshness',
    retries: 2,
    triggers: [cron('0 */3 * * *')],
  },
  async ({ step }) => {
    const s = tcmsSyncState;

    // Step outputs are JSON-serialised: return ISO strings and numbers only.
    const check = await step.run('check-last-contact', async () => {
      // Age is computed in SQL: db rows carry driver strings, and a Postgres
      // timestamp string is not reliably parsed by new Date().
      const [state] = await db
        .select({
          stale: s.staleAlertedAt,
          lastContactIso: sql<
            string | null
          >`to_char(${s.lastContactAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
          hours: sql<
            string | null
          >`extract(epoch from (now() - ${s.lastContactAt})) / 3600`,
        })
        .from(s)
        .where(eq(s.id, 'tcms'));

      // Never contacted: the sync script is not deployed yet, not an outage.
      if (!state?.lastContactIso || state.stale) {
        return { stale: false as const };
      }

      const hours = Number(state.hours);
      if (!Number.isFinite(hours) || hours < STALE_AFTER_HOURS) {
        return { stale: false as const };
      }

      return {
        stale: true as const,
        hours: Math.floor(hours),
        lastContactAt: state.lastContactIso,
      };
    });

    if (!check.stale) return { alerted: false };

    await step.run('notify-admins', async () => {
      const adminIds = await getTcmsAdminUserIds();
      await createNotifications(
        adminIds.map((userId) => ({
          userId,
          title: 'TCMS sync is not reporting',
          message: `TCMS sync has not reported in ${check.hours} hours. Check the sync script on the TCMS server.`,
          path: ADMIN_PATH,
          notificationType: 'tcms-sync-stale',
          eventId: `tcms-sync-stale:${check.lastContactAt}`,
        })),
      );
    });

    // Re-check the condition in SQL so a contact that landed in between
    // (which clears the flag) is not overwritten with a stale alert.
    await step.run('mark-alerted', async () => {
      await db
        .update(s)
        .set({ staleAlertedAt: sql`now()` })
        .where(
          and(
            eq(s.id, 'tcms'),
            isNull(s.staleAlertedAt),
            lt(
              s.lastContactAt,
              sql`now() - make_interval(hours => ${STALE_AFTER_HOURS})`,
            ),
          ),
        );
    });

    return { alerted: true, hours: check.hours };
  },
);
