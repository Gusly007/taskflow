// Runs before every page and Server Action (Next 16 renamed middleware.ts to proxy.ts).
// 1. Keeps the session alive: when the access token is about to expire, trades the refresh token
//    for new tokens and rewrites the cookie. It has to happen here, before rendering: Server
//    Components can't set cookies.
// 2. Optimistic redirects: it reads the cookie, it doesn't verify the token. lib/dal.ts is the real guard.
// 3. Tells the page where the user is (CURRENT_PATH_HEADER): if the access token still expires during
//    a slow page, app/session-expired refreshes it and brings the user back there.
import { NextResponse, type NextRequest } from 'next/server';
import { CURRENT_PATH_HEADER } from '@/lib/paths';
import {
  REFRESH_MARGIN_MS,
  SESSION_COOKIE,
  accessTokenExpiresSoon,
  decodeSession,
  encodeSession,
  sessionCookieOptions,
} from '@/lib/session';
import { refreshSession, unavailableResponse } from '@/lib/session-refresh';

const PROTECTED_PREFIXES = ['/tasks'];
const AUTH_PAGES = ['/login', '/register'];

type CookieUpdate = { value: string; expiresAt: Date } | 'delete' | null;

export default async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  let session = await decodeSession(request.cookies.get(SESSION_COOKIE)?.value);
  let cookieUpdate: CookieUpdate = null;

  if (session && accessTokenExpiresSoon(session.token, REFRESH_MARGIN_MS)) {
    const outcome = await refreshSession(session.refreshToken);
    if (outcome.status === 'refreshed') {
      const expiresAt = new Date(outcome.result.refreshTokenExpiresAt);
      session = outcome.result;
      cookieUpdate = { value: await encodeSession(outcome.result, expiresAt), expiresAt };
    } else if (outcome.status === 'rejected') {
      // Logged out elsewhere, expired, or revoked: the session is over.
      session = null;
      cookieUpdate = 'delete';
    } else if (accessTokenExpiresSoon(session.token, 0)) {
      // 'unavailable' (API down or too slow) with an access token already expired: the page could
      // not call the API. Keep the cookie and ask to retry instead.
      return unavailableResponse();
    }
    // 'unavailable' with a token still valid for a little while: carry on, the next request retries.
  }

  const isProtected = PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  let response: NextResponse;
  if (isProtected && !session) {
    const url = new URL('/login', request.url);
    url.searchParams.set('next', pathname + search); // come back here after logging in
    response = NextResponse.redirect(url);
  } else if (AUTH_PAGES.includes(pathname) && session) {
    response = NextResponse.redirect(new URL('/tasks', request.url));
  } else {
    // This request's page or Server Action reads the cookie from the request: hand it the new one.
    if (cookieUpdate === 'delete') request.cookies.delete(SESSION_COOKIE);
    else if (cookieUpdate) request.cookies.set(SESSION_COOKIE, cookieUpdate.value);
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(CURRENT_PATH_HEADER, pathname + search); // replaces any value sent by the browser
    response = NextResponse.next({ request: { headers: requestHeaders } });
  }

  // And the browser keeps it for the next requests.
  if (cookieUpdate === 'delete') response.cookies.delete(SESSION_COOKIE);
  else if (cookieUpdate) response.cookies.set(SESSION_COOKIE, cookieUpdate.value, sessionCookieOptions(cookieUpdate.expiresAt));

  return response;
}

export const config = {
  // Skip Next's own files and anything with an extension (favicon.ico, images...).
  matcher: ['/((?!_next/static|_next/image|session-expired|.*\\..*).*)'],
};
