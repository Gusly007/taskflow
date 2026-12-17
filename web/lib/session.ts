// The session cookie: holds the API's tokens and the logged-in user, signed with SESSION_SECRET.
// No 'server-only' import here because proxy.ts uses it too; the parts that touch cookies
// through next/headers live in session-cookie.ts and dal.ts.
import { SignJWT, jwtVerify, decodeJwt } from 'jose';
import type { User } from '@/features/auth/auth.types';

export const SESSION_COOKIE = 'taskflow_session';

export interface Session {
  token: string; // the API's access token (short-lived JWT), sent as "Authorization: Bearer" by lib/api-client.ts
  refreshToken: string; // traded for a new access token when it expires (proxy.ts); the session ends with it
  user: User;
}

const secretKey = (): Uint8Array => {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('Missing required environment variable: SESSION_SECRET');
  return new TextEncoder().encode(secret);
};

// The cookie lives as long as the refresh token (the API's refreshTokenExpiresAt), not as long as
// the access token: proxy.ts renews the access token on the way. Shared by createSession and proxy.ts.
export const sessionCookieOptions = (expiresAt: Date) => ({
  httpOnly: true, // invisible to browser JavaScript, so an XSS can't steal the tokens
  secure: process.env.NODE_ENV === 'production', // https only (localhost is http)
  sameSite: 'lax' as const, // not sent on cross-site POSTs (CSRF)
  expires: expiresAt,
  path: '/',
});

// proxy.ts refreshes the access token in its last minute, so it can't expire between there and the
// API call, unless the page takes longer than that: app/session-expired then refreshes it.
export const REFRESH_MARGIN_MS = 60 * 1000;

// True when the access token is expired or ends within marginMs: time to refresh it.
// Reads the token's own "exp" (no need to verify it, the API does that on every request).
export const accessTokenExpiresSoon = (token: string, marginMs: number): boolean => {
  try {
    const { exp } = decodeJwt(token);
    return !exp || exp * 1000 - Date.now() <= marginMs;
  } catch {
    return true; // not a readable JWT: let the refresh replace it
  }
};

export const encodeSession = (session: Session, expiresAt: Date): Promise<string> =>
  new SignJWT({ token: session.token, refreshToken: session.refreshToken, user: session.user })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(secretKey());

// Returns null for a missing, tampered or expired cookie, and for one written before refresh
// tokens existed (no refreshToken in it): that user simply logs in again.
export const decodeSession = async (value: string | undefined): Promise<Session | null> => {
  if (!value) return null;
  try {
    const { payload } = await jwtVerify<Partial<Session>>(value, secretKey(), { algorithms: ['HS256'] });
    if (!payload.token || !payload.refreshToken || !payload.user) return null;
    return { token: payload.token, refreshToken: payload.refreshToken, user: payload.user };
  } catch {
    return null;
  }
};
