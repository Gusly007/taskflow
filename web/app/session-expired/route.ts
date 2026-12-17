// lib/api-client.ts sends here when the API answers 401 to a logged-in user, with ?next=<the page>.
// A Route Handler can write cookies, which a Server Component can't.
// - The access token expired during the request (proxy.ts renews it only in its last minute, and a
//   slow page can outlive that): trade the refresh token, then go back to the page, still logged in.
// - The access token was refused although far from expiring (JWT_SECRET changed...), or the refresh
//   token is refused too: the session is over, drop the cookie and go to /login.
//   Checking the expiry also rules out a redirect loop: right after a refresh the token is fresh,
//   so a second 401 on the same page ends the session instead of refreshing again.
// It never revokes the refresh token on the API: a GET that ends sessions could be triggered by any
// other website.
import { NextResponse, type NextRequest } from 'next/server';
import { safePath } from '@/lib/paths';
import {
  REFRESH_MARGIN_MS,
  SESSION_COOKIE,
  accessTokenExpiresSoon,
  decodeSession,
  encodeSession,
  sessionCookieOptions,
} from '@/lib/session';
import { refreshSession, unavailableResponse } from '@/lib/session-refresh';

export async function GET(request: NextRequest) {
  const next = safePath(request.nextUrl.searchParams.get('next'), '/tasks');
  const session = await decodeSession(request.cookies.get(SESSION_COOKIE)?.value);

  if (session && accessTokenExpiresSoon(session.token, REFRESH_MARGIN_MS)) {
    const outcome = await refreshSession(session.refreshToken);
    if (outcome.status === 'refreshed') {
      const expiresAt = new Date(outcome.result.refreshTokenExpiresAt);
      const response = NextResponse.redirect(new URL(next, request.url));
      response.cookies.set(SESSION_COOKIE, await encodeSession(outcome.result, expiresAt), sessionCookieOptions(expiresAt));
      return response;
    }
    // API down or too slow: the session may well still be valid, keep it. Reloading this page retries.
    if (outcome.status === 'unavailable') return unavailableResponse();
  }

  const login = new URL('/login', request.url);
  login.searchParams.set('expired', '1');
  login.searchParams.set('next', next); // back to the page after signing in
  const response = NextResponse.redirect(login);
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
