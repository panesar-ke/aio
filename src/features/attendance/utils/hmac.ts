import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_CLOCK_SKEW_SECONDS = 300;

export type TcmsAuthResult =
  { ok: true } | { ok: false; reason: 'stale_timestamp' | 'unauthorized' };

export function signTcmsBody(
  secret: string,
  timestamp: string,
  rawBody: string,
) {
  return createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
}

function signatureMatches(expectedHex: string, providedHex: string) {
  if (!/^[0-9a-f]{64}$/i.test(providedHex)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const provided = Buffer.from(providedHex, 'hex');
  return (
    expected.length === provided.length && timingSafeEqual(expected, provided)
  );
}

/**
 * Verifies `x-tcms-timestamp` / `x-tcms-signature` against the raw body.
 * Every secret is checked (no early exit) so rotation costs nothing extra.
 */
export function verifyTcmsRequest({
  rawBody,
  timestamp,
  signature,
  secrets,
  nowMs = Date.now(),
}: {
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  secrets: Array<string | undefined>;
  nowMs?: number;
}): TcmsAuthResult {
  const activeSecrets = secrets.filter((s): s is string => Boolean(s));
  if (!timestamp || !signature || activeSecrets.length === 0) {
    return { ok: false, reason: 'unauthorized' };
  }
  if (!/^\d{1,12}$/.test(timestamp)) {
    return { ok: false, reason: 'unauthorized' };
  }

  const skew = Math.abs(nowMs / 1000 - Number(timestamp));
  if (skew > MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: 'stale_timestamp' };
  }

  let valid = false;
  for (const secret of activeSecrets) {
    if (signatureMatches(signTcmsBody(secret, timestamp, rawBody), signature)) {
      valid = true;
    }
  }
  return valid ? { ok: true } : { ok: false, reason: 'unauthorized' };
}
