// Trades the session's refresh token for new tokens (POST /auth/refresh). Called by proxy.ts before
// the page or Server Action runs, and by app/session-expired when the access token expired during a
// slow page: only there can the new tokens be written to the cookie (Server Components can't set cookies).
// The one call to the API outside a *.service.ts: proxy.ts can't import server-only modules
// (lib/api-client.ts and the services import 'server-only').
import { NextResponse } from 'next/server';
import type { AuthResult } from '@/features/auth/auth.types';

const API_URL = process.env.API_URL ?? 'http://localhost:3000';
// The page waits for this call: past this delay the API counts as unavailable instead of leaving
// the page hanging for minutes. If the API did rotate the token but answered too late, the cookie
// still holds the old refresh token: tried again within the API's 30 s grace (REFRESH_REUSE_GRACE_MS)
// it gets the same new tokens; later, this device has to log in again.
const REFRESH_TIMEOUT_MS = 10 * 1000;

export type RefreshOutcome =
  | { status: 'refreshed'; result: AuthResult }
  | { status: 'rejected' } // the API refused the refresh token (expired, revoked): the session is over
  | { status: 'unavailable' }; // API down, too slow or unexpected answer: keep the session, the next request retries

export async function refreshSession(refreshToken: string): Promise<RefreshOutcome> {
  try {
    const res = await fetch(new URL('/api/auth/refresh', API_URL), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    });
    if (res.status === 401) return { status: 'rejected' };
    if (!res.ok) return { status: 'unavailable' };
    const json = (await res.json()) as { data: AuthResult };
    return { status: 'refreshed', result: json.data };
  } catch {
    return { status: 'unavailable' }; // network error, or the timeout above
  }
}

// When the refresh can't reach the API and the access token can't be used: the session is not
// over, so keep the cookie and ask to try again (the retry also falls within the API's grace).
export const unavailableResponse = (): NextResponse =>
  new NextResponse('TaskFlow is temporarily unavailable. Please try again in a moment.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '5' },
  });
