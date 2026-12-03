import { beforeEach, describe, expect, test, vi } from 'vitest';

const SECRET = 'route-test-secret-0123456789';

const {
  protectMock,
  ingestAttendanceMock,
  ingestProfilesMock,
  unmarkMock,
  sendMock,
  touchMock,
} = vi.hoisted(() => ({
  protectMock: vi.fn(),
  ingestAttendanceMock: vi.fn(),
  ingestProfilesMock: vi.fn(),
  unmarkMock: vi.fn(),
  sendMock: vi.fn(),
  touchMock: vi.fn(),
}));

vi.mock('@/env/server', () => ({
  env: {
    TCMS_INGEST_SECRET: 'route-test-secret-0123456789',
    TCMS_INGEST_SECRET_PREVIOUS: undefined,
  },
}));
vi.mock('@/drizzle/db', () => ({ default: {} }));
vi.mock('@/features/attendance/services/arcjet', () => ({
  tcmsIngestArcjet: { protect: protectMock },
}));
vi.mock('@/features/attendance/services/ingest', () => ({
  ingestAttendance: ingestAttendanceMock,
  ingestProfiles: ingestProfilesMock,
  unmarkProfilesNotified: unmarkMock,
  touchSyncState: touchMock,
}));
vi.mock('@/features/attendance/utils/cache', () => ({
  revalidateAttendanceTag: vi.fn(),
}));
vi.mock('@/inngest/client', () => ({ inngest: { send: sendMock } }));

import { POST } from '@/app/api/tcms/ingest/route';
import { signTcmsBody } from '@/features/attendance/utils/hmac';

function request(body: string, headers: Record<string, string> = {}) {
  return new Request('https://example.com/api/tcms/ingest', {
    method: 'POST',
    body,
    headers,
  }) as unknown as Parameters<typeof POST>[0];
}

function signed(body: string, ts = String(Math.floor(Date.now() / 1000))) {
  return request(body, {
    'x-tcms-timestamp': ts,
    'x-tcms-signature': signTcmsBody(SECRET, ts, body),
  });
}

describe('POST /api/tcms/ingest', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    protectMock.mockResolvedValue({ isDenied: () => false });
    ingestAttendanceMock.mockResolvedValue({ upserted: 1, deleted: 0 });
  });

  test('accepts a signed attendance batch without a session', async () => {
    const body = JSON.stringify({
      type: 'attendance',
      rows: [{ userid: '9', date: '2026-11-30', shiftNo: 1 }],
    });
    const res = await POST(signed(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, upserted: 1, deleted: 0 });
    expect(touchMock).toHaveBeenCalledWith({}, 'attendance');
  });

  test('a heartbeat only touches sync state', async () => {
    const res = await POST(signed(JSON.stringify({ type: 'heartbeat' })));
    expect(res.status).toBe(200);
    expect(ingestAttendanceMock).not.toHaveBeenCalled();
    expect(touchMock).toHaveBeenCalledWith({}, 'heartbeat');
  });

  test('stale timestamp is diagnosable', async () => {
    const body = JSON.stringify({ type: 'heartbeat' });
    const stale = String(Math.floor(Date.now() / 1000) - 3600);
    const res = await POST(signed(body, stale));
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe('stale_timestamp');
    expect(typeof json.serverTime).toBe('number');
  });

  test('bad signature gets a generic 401 and nothing is written', async () => {
    const res = await POST(
      request(JSON.stringify({ type: 'heartbeat' }), {
        'x-tcms-timestamp': String(Math.floor(Date.now() / 1000)),
        'x-tcms-signature': 'a'.repeat(64),
      }),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
    expect(touchMock).not.toHaveBeenCalled();
  });

  test('rejects an oversized body with 413', async () => {
    const res = await POST(signed('x'.repeat(2 * 1024 * 1024 + 1)));
    expect(res.status).toBe(413);
  });

  test('returns 400 for a signed but invalid payload', async () => {
    const body = JSON.stringify({ type: 'attendance', rows: [{ userid: '' }] });
    const res = await POST(signed(body));
    expect(res.status).toBe(400);
  });

  test('releases notified profiles when the HR event cannot be queued', async () => {
    ingestProfilesMock.mockResolvedValue({
      ok: true,
      upserted: 1,
      markedMissing: 0,
      toNotify: ['900000001'],
    });
    sendMock.mockRejectedValue(new Error('inngest down'));
    const body = JSON.stringify({
      type: 'profiles',
      rows: [{ userid: '900000001' }],
    });

    await expect(POST(signed(body))).rejects.toThrow('inngest down');
    expect(unmarkMock).toHaveBeenCalledWith({}, ['900000001']);
    expect(touchMock).not.toHaveBeenCalled();
  });

  test('returns 429 when rate limited', async () => {
    protectMock.mockResolvedValue({
      isDenied: () => true,
      reason: { isRateLimit: () => true },
    });
    const res = await POST(signed(JSON.stringify({ type: 'heartbeat' })));
    expect(res.status).toBe(429);
  });
});
