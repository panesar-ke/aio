import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { GET } from '@/app/api/auth/session-expired/route';

async function getLocation(query: string) {
  const response = await GET(
    new NextRequest(`https://example.com/api/auth/session-expired${query}`)
  );

  return response.headers.get('location');
}

describe('session-expired route', () => {
  it('carries a safe return path to login', async () => {
    expect(await getLocation('?next=%2Fstore%2Fgrns')).toBe(
      'https://example.com/login?next=%2Fstore%2Fgrns'
    );
  });

  it('drops an unsafe return path', async () => {
    expect(await getLocation('?next=%2F..%2F%2Fevil.com')).toBe(
      'https://example.com/login'
    );
  });
});
