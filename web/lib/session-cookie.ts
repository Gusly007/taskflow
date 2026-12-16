import 'server-only';
import { cookies } from 'next/headers';
import type { AuthResult } from '@/features/auth/auth.types';
import { SESSION_COOKIE, encodeSession, sessionCookieOptions } from './session';

// Only callable from Server Actions and Route Handlers: Server Components can't set cookies.
// The session ends with the refresh token; proxy.ts renews the access token until then.
export async function createSession(result: AuthResult): Promise<void> {
  const expiresAt = new Date(result.refreshTokenExpiresAt);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, await encodeSession(result, expiresAt), sessionCookieOptions(expiresAt));
}

export async function deleteSession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}
