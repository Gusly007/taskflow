// Trades the session's refresh token for new tokens (POST /auth/refresh). Called by proxy.ts before
// the page or Server Action runs: only there can the new tokens be written to the cookie (Server
// Components can't set cookies).
// The one call to the API outside a *.service.ts: proxy.ts can't import server-only modules
// (lib/api-client.ts and the services import 'server-only').
import type { AuthResult } from '@/features/auth/auth.types';

const API_URL = process.env.API_URL ?? 'http://localhost:3000';

export type RefreshOutcome =
  | { status: 'refreshed'; result: AuthResult }
  | { status: 'rejected' } // the API refused the refresh token (expired, revoked): the session is over
  | { status: 'unavailable' }; // API down or unexpected answer: keep the session, the next request retries

export async function refreshSession(refreshToken: string): Promise<RefreshOutcome> {
  try {
    const res = await fetch(new URL('/api/auth/refresh', API_URL), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    });
    if (res.status === 401) return { status: 'rejected' };
    if (!res.ok) return { status: 'unavailable' };
    const json = (await res.json()) as { data: AuthResult };
    return { status: 'refreshed', result: json.data };
  } catch {
    return { status: 'unavailable' };
  }
}
