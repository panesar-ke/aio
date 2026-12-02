import { describe, expect, test } from 'vitest';

import {
  signTcmsBody,
  verifyTcmsRequest,
} from '@/features/attendance/utils/hmac';

const SECRET = 'current-secret-0123456789';
const PREVIOUS = 'previous-secret-0123456789';
const NOW_MS = 1_800_000_000_000;
const TS = String(NOW_MS / 1000);
const BODY = JSON.stringify({ type: 'heartbeat' });

const verify = (
  overrides: Partial<Parameters<typeof verifyTcmsRequest>[0]> = {},
) =>
  verifyTcmsRequest({
    rawBody: BODY,
    timestamp: TS,
    signature: signTcmsBody(SECRET, TS, BODY),
    secrets: [SECRET, undefined],
    nowMs: NOW_MS,
    ...overrides,
  });

describe('verifyTcmsRequest', () => {
  test('accepts a valid signature', () => {
    expect(verify()).toEqual({ ok: true });
  });

  test('rejects a signature made with the wrong secret', () => {
    expect(
      verify({ signature: signTcmsBody('other-secret-0123456789', TS, BODY) }),
    ).toEqual({ ok: false, reason: 'unauthorized' });
  });

  test('rejects a tampered body', () => {
    expect(verify({ rawBody: `${BODY} ` })).toEqual({
      ok: false,
      reason: 'unauthorized',
    });
  });

  test('rejects a stale timestamp, in either direction', () => {
    for (const offset of [301, -301]) {
      const ts = String(NOW_MS / 1000 - offset);
      expect(
        verify({ timestamp: ts, signature: signTcmsBody(SECRET, ts, BODY) }),
      ).toEqual({ ok: false, reason: 'stale_timestamp' });
    }
  });

  test('accepts the edge of the skew window', () => {
    const ts = String(NOW_MS / 1000 - 300);
    expect(
      verify({ timestamp: ts, signature: signTcmsBody(SECRET, ts, BODY) }),
    ).toEqual({ ok: true });
  });

  test('accepts the previous secret during rotation', () => {
    expect(
      verify({
        signature: signTcmsBody(PREVIOUS, TS, BODY),
        secrets: [SECRET, PREVIOUS],
      }),
    ).toEqual({ ok: true });
  });

  test('does not accept the previous secret when it is not configured', () => {
    expect(verify({ signature: signTcmsBody(PREVIOUS, TS, BODY) })).toEqual({
      ok: false,
      reason: 'unauthorized',
    });
  });

  test.each([
    ['missing timestamp', { timestamp: null }],
    ['missing signature', { signature: null }],
    ['non-numeric timestamp', { timestamp: 'abc' }],
    ['non-hex signature', { signature: 'z'.repeat(64) }],
    ['short signature', { signature: 'ab' }],
    ['no secrets configured', { secrets: [undefined, undefined] }],
  ])('rejects %s', (_name, overrides) => {
    expect(verify(overrides)).toEqual({ ok: false, reason: 'unauthorized' });
  });
});
