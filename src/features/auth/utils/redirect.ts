const redirectBaseUrl = 'https://app.local';

// Set by the proxy so server code knows which page is being requested.
export const RETURN_TO_HEADER = 'x-return-to';

export function getSafeRedirectPath(value: string | undefined) {
  if (!value?.startsWith('/')) {
    return null;
  }

  try {
    const url = new URL(value, redirectBaseUrl);

    // Dot segments can normalise to a protocol-relative path (`/..//host`),
    // so the parsed pathname is checked as well as the origin.
    if (url.origin !== redirectBaseUrl || url.pathname.startsWith('//')) {
      return null;
    }

    // `/` and API routes are not pages worth returning to.
    if (url.pathname === '/' || /^\/api(\/|$)/.test(url.pathname)) {
      return null;
    }

    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

export function getPostLoginRedirect(
  requestedPath: string | undefined,
  defaultPath: string | undefined
) {
  return (
    getSafeRedirectPath(requestedPath) ??
    getSafeRedirectPath(defaultPath) ??
    '/dashboard'
  );
}
