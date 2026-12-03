import { beforeEach, describe, expect, test, vi } from 'vitest';

const { decryptMock, nextMock, protectMock, redirectMock } = vi.hoisted(() => ({
  protectMock: vi.fn(),
  decryptMock: vi.fn(),
  nextMock: vi.fn(),
  redirectMock: vi.fn(),
}));

vi.mock('@arcjet/next', () => ({
  default: vi.fn(() => ({
    protect: protectMock,
  })),
  detectBot: vi.fn(() => ({ type: 'detectBot' })),
  shield: vi.fn(() => ({ type: 'shield' })),
  slidingWindow: vi.fn(() => ({ type: 'slidingWindow' })),
}));

vi.mock('next/server', () => ({
  NextResponse: {
    next: nextMock,
    redirect: redirectMock,
  },
}));

vi.mock('@/lib/session', () => ({
  decrypt: decryptMock,
}));

import proxy from '@/proxy';

function createRequest(pathname: string, session?: string) {
  const nextUrl = new URL(`https://example.com${pathname}`);

  return {
    headers: new Headers(),
    cookies: {
      get: vi.fn((name: string) =>
        name === "session" && session ? { value: session } : undefined
      ),
    },
    nextUrl,
  };
}

describe('proxy session handling', () => {
  beforeEach(() => {
    protectMock.mockReset();
    decryptMock.mockReset();
    nextMock.mockReset();
    redirectMock.mockReset();

    protectMock.mockResolvedValue({
      isDenied: () => false,
    });
    nextMock.mockReturnValue('next');
    redirectMock.mockReturnValue('redirect');
  });

  test('uses the validated sessionId for Arcjet and route gating', async () => {
    decryptMock.mockResolvedValue({
      sessionId: 'validated-session-id',
      userId: 'user-1',
    });

    const response = await proxy(
      createRequest('/dashboard', 'valid-cookie') as never
    );

    expect(decryptMock).toHaveBeenCalledWith('valid-cookie');
    expect(protectMock).toHaveBeenCalledWith(expect.anything(), {
      sessionId: 'validated-session-id',
    });
    expect(redirectMock).not.toHaveBeenCalled();
    expect(response).toBe('next');
  });

  test('treats malformed session cookies as anonymous for Arcjet and auth', async () => {
    decryptMock.mockRejectedValue(new Error('bad cookie'));

    const response = await proxy(
      createRequest('/dashboard', 'malformed-cookie') as never
    );

    expect(protectMock).toHaveBeenCalledWith(expect.anything(), {
      sessionId: 'anonymous',
    });
    expect(redirectMock).toHaveBeenCalledTimes(1);
    expect(response).toBe('redirect');
  });

  test('does not redirect authenticated users away from public routes on malformed cookies', async () => {
    decryptMock.mockRejectedValue(new Error('bad cookie'));

    const response = await proxy(
      createRequest('/login', 'malformed-cookie') as never
    );

    expect(protectMock).toHaveBeenCalledWith(expect.anything(), {
      sessionId: 'anonymous',
    });
    expect(redirectMock).not.toHaveBeenCalled();
    expect(response).toBe('next');
  });

  test('treats a reset-password token URL as public', async () => {
    protectMock.mockResolvedValue({ isDenied: () => false });
    nextMock.mockReturnValue('next');

    const result = await proxy(
      createRequest('/reset-password/AbC123-xyz') as never
    );

    expect(redirectMock).not.toHaveBeenCalled();
    expect(result).toBe('next');
  });

  test('still redirects an unauthenticated protected route', async () => {
    protectMock.mockResolvedValue({ isDenied: () => false });
    redirectMock.mockReturnValue('redirect');

    const result = await proxy(createRequest('/dashboard') as never);

    expect(redirectMock).toHaveBeenCalled();
    expect(result).toBe('redirect');
  });

  test('preserves the requested path and query for login', async () => {
    redirectMock.mockReturnValue('redirect');

    const result = await proxy(
      createRequest('/human-resources/leave-applications?status=pending') as never
    );

    expect(redirectMock).toHaveBeenCalledWith(
      new URL(
        'https://example.com/login?next=%2Fhuman-resources%2Fleave-applications%3Fstatus%3Dpending'
      )
    );
    expect(result).toBe('redirect');
  });

  test.each(['/', '/api/reports/export'])(
    'does not ask login to return to %s',
    async pathname => {
      await proxy(createRequest(pathname) as never);

      expect(redirectMock).toHaveBeenCalledWith(
        new URL('https://example.com/login')
      );
    }
  );

  test('passes the requested path on to server code', async () => {
    decryptMock.mockResolvedValue({ sessionId: 's1', userId: 'u1' });

    await proxy(createRequest('/store/grns?page=2', 'cookie') as never);

    const { headers } = nextMock.mock.calls[0][0].request;
    expect(headers.get('x-return-to')).toBe('/store/grns?page=2');
  });

  test('does not treat a lookalike prefix as public', async () => {
    protectMock.mockResolvedValue({ isDenied: () => false });
    redirectMock.mockReturnValue('redirect');

    const result = await proxy(
      createRequest('/reset-password-admin') as never
    );

    expect(redirectMock).toHaveBeenCalled();
    expect(result).toBe('redirect');
  });

  test('redirects a non-compliant user to change-password after the deadline', async () => {
    vi.stubEnv('PASSWORD_POLICY_DEADLINE', '2026-01-01T00:00:00.000Z');
    protectMock.mockResolvedValue({ isDenied: () => false });
    decryptMock.mockResolvedValue({
      userId: 'u1',
      sessionId: 's1',
      policyCompliant: false,
    });
    redirectMock.mockReturnValue('redirect');

    const result = await proxy(createRequest('/dashboard', 'cookie') as never);

    expect(redirectMock).toHaveBeenCalled();
    expect(String(redirectMock.mock.calls[0][0])).toContain('/change-password');
    expect(result).toBe('redirect');

    vi.unstubAllEnvs();
  });

  test('never gates the change-password page itself', async () => {
    vi.stubEnv('PASSWORD_POLICY_DEADLINE', '2026-01-01T00:00:00.000Z');
    protectMock.mockResolvedValue({ isDenied: () => false });
    decryptMock.mockResolvedValue({
      userId: 'u1',
      sessionId: 's1',
      policyCompliant: false,
    });
    nextMock.mockReturnValue('next');

    const result = await proxy(
      createRequest('/change-password', 'cookie') as never
    );

    expect(redirectMock).not.toHaveBeenCalled();
    expect(result).toBe('next');

    vi.unstubAllEnvs();
  });

  test('does not gate a compliant user after the deadline', async () => {
    vi.stubEnv('PASSWORD_POLICY_DEADLINE', '2026-01-01T00:00:00.000Z');
    protectMock.mockResolvedValue({ isDenied: () => false });
    decryptMock.mockResolvedValue({
      userId: 'u1',
      sessionId: 's1',
      policyCompliant: true,
    });
    nextMock.mockReturnValue('next');

    const result = await proxy(createRequest('/dashboard', 'cookie') as never);

    expect(result).toBe('next');

    vi.unstubAllEnvs();
  });

  test('does not gate a non-compliant user when no deadline is set', async () => {
    protectMock.mockResolvedValue({ isDenied: () => false });
    decryptMock.mockResolvedValue({
      userId: 'u1',
      sessionId: 's1',
      policyCompliant: false,
    });
    nextMock.mockReturnValue('next');

    const result = await proxy(createRequest('/dashboard', 'cookie') as never);

    expect(redirectMock).not.toHaveBeenCalled();
    expect(result).toBe('next');
  });

  test('lets a session issued before the policy through', async () => {
    vi.stubEnv('PASSWORD_POLICY_DEADLINE', '2026-01-01T00:00:00.000Z');
    protectMock.mockResolvedValue({ isDenied: () => false });
    // No policyCompliant claim at all.
    decryptMock.mockResolvedValue({ userId: 'u1', sessionId: 's1' });
    nextMock.mockReturnValue('next');

    const result = await proxy(createRequest('/dashboard', 'cookie') as never);

    expect(result).toBe('next');

    vi.unstubAllEnvs();
  });
});

describe('proxy TCMS ingest exemption', () => {
  beforeEach(() => {
    protectMock.mockReset();
    decryptMock.mockReset();
    nextMock.mockReset();
    redirectMock.mockReset();
  });

  test('lets the sessionless ingest route through before session and Arcjet bot checks', async () => {
    nextMock.mockReturnValue('next');

    const result = await proxy(createRequest('/api/tcms/ingest') as never);

    expect(result).toBe('next');
    expect(protectMock).not.toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  test('does not exempt look-alike paths', async () => {
    protectMock.mockResolvedValue({ isDenied: () => false });
    redirectMock.mockReturnValue('redirect');

    const result = await proxy(
      createRequest('/api/tcms/ingest-other') as never
    );

    expect(result).toBe('redirect');
  });
});
