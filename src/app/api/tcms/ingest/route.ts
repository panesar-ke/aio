import { type NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';

import db from '@/drizzle/db';
import { env } from '@/env/server';
import { tcmsIngestArcjet } from '@/features/attendance/services/arcjet';
import {
  ingestAttendance,
  ingestProfiles,
  touchSyncState,
  unmarkProfilesNotified,
} from '@/features/attendance/services/ingest';
import { revalidateAttendanceTag } from '@/features/attendance/utils/cache';
import { verifyTcmsRequest } from '@/features/attendance/utils/hmac';
import {
  ingestPayloadSchema,
  MAX_BODY_BYTES,
} from '@/features/attendance/utils/payload';
import { inngest } from '@/inngest/client';
import { tcmsProfilesUnlinkedEvent } from '@/inngest/events';

// No route segment config here: `dynamic` and `runtime` are both rejected under
// cacheComponents (Next 16). Route handlers run on Node.js by default, and a
// POST handler is never cached.

const unauthorized = () =>
  NextResponse.json({ error: 'unauthorized' }, { status: 401 });

export async function POST(req: NextRequest) {
  // 1. Arcjet: rate limit + shield only (no bot detection).
  const decision = await tcmsIngestArcjet.protect(req);
  if (decision.isDenied()) {
    return NextResponse.json(
      { error: decision.reason.isRateLimit() ? 'rate_limited' : 'forbidden' },
      { status: decision.reason.isRateLimit() ? 429 : 403 },
    );
  }

  if (!env.TCMS_INGEST_SECRET) {
    console.error('TCMS ingest called but TCMS_INGEST_SECRET is not set');
    return NextResponse.json({ error: 'not_configured' }, { status: 503 });
  }

  // 3. Raw body (HMAC is over the exact bytes), capped at 2 MB.
  const declaredLength = Number(req.headers.get('content-length'));
  if (declaredLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  }
  // Content-Length can be absent or wrong, so the cap is enforced while reading.
  const rawBody = await readBodyWithLimit(req, MAX_BODY_BYTES);
  if (rawBody === null) {
    return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  }

  // 4. HMAC auth.
  const auth = verifyTcmsRequest({
    rawBody,
    timestamp: req.headers.get('x-tcms-timestamp'),
    signature: req.headers.get('x-tcms-signature'),
    secrets: [env.TCMS_INGEST_SECRET, env.TCMS_INGEST_SECRET_PREVIOUS],
  });
  if (!auth.ok) {
    if (auth.reason === 'stale_timestamp') {
      return NextResponse.json(
        {
          error: 'stale_timestamp',
          serverTime: Math.floor(Date.now() / 1000),
        },
        { status: 401 },
      );
    }
    return unauthorized();
  }

  // 5. Parse + validate.
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  const parsed = ingestPayloadSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'invalid_payload',
        issues: parsed.error.issues.slice(0, 10).map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }
  const payload = parsed.data;

  // 6. Handle by type, then update sync state and revalidate.
  let upserted = 0;
  let deleted = 0;

  if (payload.type === 'attendance') {
    ({ upserted, deleted } = await ingestAttendance(db, payload));
  } else if (payload.type === 'profiles') {
    const result = await ingestProfiles(db, payload);
    if (!result.ok) {
      // Contact still counts as the script being alive.
      await touchSyncState(db, 'contact');
      return NextResponse.json(
        {
          error: result.error,
          received: result.received,
          known: result.known,
        },
        { status: 422 },
      );
    }
    upserted = result.upserted;

    if (result.toNotify.length > 0) {
      // The profiles are already stamped notified (same transaction as the
      // selection), so a retry cannot re-notify. If the event cannot be queued,
      // release them so the next snapshot picks them up again.
      try {
        await inngest.send(
          tcmsProfilesUnlinkedEvent.create(
            { count: result.toNotify.length, tcmsUserIds: result.toNotify },
            { id: unlinkedEventId(result.toNotify) },
          ),
        );
      } catch (error) {
        await unmarkProfilesNotified(db, result.toNotify);
        throw error;
      }
    }
  }

  await touchSyncState(db, payload.type);
  revalidateAttendanceTag();

  // 7.
  return NextResponse.json({ ok: true, upserted, deleted });
}

function unlinkedEventId(tcmsUserIds: Array<string>) {
  const digest = createHash('sha256')
    .update(tcmsUserIds.join(','))
    .digest('hex');
  return `tcms-unlinked:${digest.slice(0, 32)}`;
}

/**
 * Reads the request body, stopping as soon as it exceeds `maxBytes`.
 * Returns null when the limit is exceeded.
 */
async function readBodyWithLimit(req: Request, maxBytes: number) {
  const reader = req.body?.getReader();
  if (!reader) return '';

  const chunks: Array<Uint8Array> = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
