import * as userRepository from '../repositories/userRepository';
import * as refreshTokenRepository from '../repositories/refreshTokenRepository';
import { hashPassword, comparePassword } from '../utils/hash';
import { generateToken, generateRefreshToken, hashRefreshToken, deriveNextRefreshToken } from '../utils/jwt';
import { REFRESH_TOKEN_EXPIRES_DAYS } from '../config/env';
import ApiError from '../utils/apiError';
import type { RefreshToken, User } from '../models';

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

export type LoginInput = Pick<RegisterInput, 'email' | 'password'>;

// What the client receives: never the password hash.
export interface AuthResult {
  user: { id: number; name: string; email: string };
  // Access token (JWT, short-lived): sent as "Authorization: Bearer" on every request.
  token: string;
  // Refresh token (long-lived): only used to get a new access token. Only its hash is stored.
  refreshToken: string;
  // When the refresh token, so the session, ends: the client keeps its session until then.
  refreshTokenExpiresAt: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// For this long after a refresh token was traded, presenting it again gives the same answer as the
// first time: a client sending several requests at once (tabs, parallel page loads) refreshes them
// all with the same token, and a client whose response was lost retries with it.
export const REFRESH_REUSE_GRACE_MS = 30 * 1000;

// Same answer for every refused refresh token (unknown, expired, revoked): nothing to learn from it.
const invalidRefreshToken = (): ApiError => new ApiError(401, 'Invalid refresh token');

// Each session lasts REFRESH_TOKEN_EXPIRES_DAYS from its creation, so refreshing extends it (sliding expiration).
const sessionExpiry = (): Date => new Date(Date.now() + REFRESH_TOKEN_EXPIRES_DAYS * DAY_MS);

const isActive = (session: RefreshToken, now: number): boolean =>
  session.revokedAt === null && session.expiresAt.getTime() > now;

const toAuthResult = (user: User, refreshToken: string, session: RefreshToken): AuthResult => ({
  user: { id: user.id, name: user.name, email: user.email },
  token: generateToken({ id: user.id }),
  refreshToken,
  refreshTokenExpiresAt: session.expiresAt,
});

// Opens a session (register, login): a new access token, and a random refresh token saved in
// refresh_tokens (one row per session, so several devices can be logged in).
const startSession = async (user: User): Promise<AuthResult> => {
  const refreshToken = generateRefreshToken();
  const session = await refreshTokenRepository.create({
    userId: user.id,
    tokenHash: hashRefreshToken(refreshToken),
    expiresAt: sessionExpiry(),
  });
  return toAuthResult(user, refreshToken, session);
};

export const register = async ({ name, email, password }: RegisterInput): Promise<AuthResult> => {
  const existingUser = await userRepository.findByEmail(email);
  if (existingUser) {
    throw new ApiError(409, 'Email already in use');
  }

  const hashedPassword = await hashPassword(password);
  const user = await userRepository.create({ name, email, password: hashedPassword });

  return startSession(user);
};

export const login = async ({ email, password }: LoginInput): Promise<AuthResult> => {
  const user = await userRepository.findByEmail(email);
  if (!user) {
    throw new ApiError(401, 'Invalid credentials');
  }

  const isMatch = await comparePassword(password, user.password);
  if (!isMatch) {
    throw new ApiError(401, 'Invalid credentials');
  }

  return startSession(user);
};

// A refresh token presented after it was traded (session.replacedById set): answers again with its
// replacement, or decides it was copied.
const refreshAgain = async (user: User, session: RefreshToken, nextToken: string, now: number): Promise<AuthResult> => {
  const next = await refreshTokenRepository.findById(session.replacedById as number);
  if (!next) throw invalidRefreshToken();

  if (isActive(next, now) && next.tokenHash === hashRefreshToken(nextToken)) {
    // Its replacement has not been used yet. Shortly after the trade: concurrent requests or a quick
    // retry of the same client, which get the same replacement (no second session).
    if (now - (session.revokedAt as Date).getTime() < REFRESH_REUSE_GRACE_MS) return toAuthResult(user, nextToken, next);
    // Later on: most likely a response that never reached the client, possibly a copy. Either way,
    // end this session only (that device logs in again), not the user's other sessions.
    await refreshTokenRepository.revoke(next.id);
    throw invalidRefreshToken();
  }

  // The replacement was itself traded: this token is used after the session moved on, so someone
  // else holds a copy of it. Their session and the real user's can't be told apart: log the user
  // out everywhere. (A replacement merely logged out or expired is a plain refusal.)
  if (next.replacedById !== null) await refreshTokenRepository.revokeAllForUser(session.userId);
  throw invalidRefreshToken();
};

// Trades a refresh token for a new access token and the next refresh token (rotation): the one
// presented is revoked, so each refresh token works once (see refreshAgain for a second use).
// The next refresh token is derived from the one presented (deriveNextRefreshToken), so concurrent
// rotations of the same token all end up with the same next session instead of several.
export const refresh = async (refreshToken: string): Promise<AuthResult> => {
  const now = Date.now();
  const session = await refreshTokenRepository.findByTokenHash(hashRefreshToken(refreshToken));
  if (!session || session.expiresAt.getTime() <= now) throw invalidRefreshToken();

  const user = await userRepository.findById(session.userId);
  if (!user) throw invalidRefreshToken();

  const nextToken = deriveNextRefreshToken(refreshToken);
  if (session.revokedAt) {
    // Revoked without being traded: logged out, or every session of the user was revoked.
    if (session.replacedById === null) throw invalidRefreshToken();
    return refreshAgain(user, session, nextToken, now);
  }

  const next = await refreshTokenRepository.createOrFind({
    userId: user.id,
    tokenHash: hashRefreshToken(nextToken),
    expiresAt: sessionExpiry(),
  });
  // Atomic: only succeeds if the token is still active at this very moment.
  if (!(await refreshTokenRepository.revoke(session.id, next.id))) {
    await session.reload();
    // Logged out (or revoke-all) while we were rotating: the new session must not outlive it.
    if (session.replacedById !== next.id) {
      await refreshTokenRepository.revoke(next.id);
      throw invalidRefreshToken();
    }
    // Otherwise a concurrent request of the same client traded it for this same next session.
  }

  return toAuthResult(user, nextToken, next);
};

// Ends the session of this refresh token. Unknown or already revoked tokens are ignored:
// logging out twice, or with an expired session, is not an error.
export const logout = async (refreshToken: string): Promise<void> => {
  const session = await refreshTokenRepository.findByTokenHash(hashRefreshToken(refreshToken));
  if (session) await refreshTokenRepository.revoke(session.id);
};
