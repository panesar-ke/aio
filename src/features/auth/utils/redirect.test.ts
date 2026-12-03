import { describe, expect, it } from 'vitest';

import {
  getPostLoginRedirect,
  getSafeRedirectPath,
} from '@/features/auth/utils/redirect';

describe('getSafeRedirectPath', () => {
  it('accepts application paths with query strings and fragments', () => {
    expect(getSafeRedirectPath('/leave-applications?status=pending#latest')).toBe(
      '/leave-applications?status=pending#latest'
    );
  });

  it.each([
    undefined,
    '',
    'leave-applications',
    'https://example.com/leave-applications',
    '//example.com/leave-applications',
    '/\\example.com/leave-applications',
    '/..//example.com',
    '/.//example.com',
    '/%2e%2e//example.com',
    '/',
    '/api',
    '/api/auth/session-expired',
    '/store/../api/auth/session-expired',
  ])('rejects unsafe redirect value %s', (value) => {
    expect(getSafeRedirectPath(value)).toBeNull();
  });
});

describe('getPostLoginRedirect', () => {
  it('prefers the originally requested path over the user default', () => {
    expect(
      getPostLoginRedirect('/leave-applications', '/dashboard')
    ).toBe('/leave-applications');
  });

  it('uses the user default when the requested path is unsafe', () => {
    expect(
      getPostLoginRedirect('//example.com/phishing', '/store/dashboard')
    ).toBe('/store/dashboard');
  });

  it('falls back to the dashboard when neither path is safe', () => {
    expect(
      getPostLoginRedirect('https://example.com', '//example.com/phishing')
    ).toBe('/dashboard');
  });
});
