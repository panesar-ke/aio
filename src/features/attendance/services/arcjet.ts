import arcjet, { shield, slidingWindow } from '@arcjet/next';

import { env } from '@/env/server';

/**
 * Route-specific instance for the TCMS ingest endpoint. The caller is a Node
 * script, so bot detection is deliberately absent (it would block it).
 * Keyed on the client IP (Arcjet's default characteristic).
 */
export const tcmsIngestArcjet = arcjet({
  key: env.ARCJET_KEY,
  rules: [
    shield({ mode: 'LIVE' }),
    slidingWindow({ mode: 'LIVE', interval: '1m', max: 120 }),
  ],
});
