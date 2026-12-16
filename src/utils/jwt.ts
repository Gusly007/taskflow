import { randomBytes, createHash, createHmac } from 'crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { JWT_SECRET, JWT_EXPIRES_IN } from '../config/env';

// What we put in the token, and what req.user contains after authMiddleware.
export interface TokenPayload {
  id: number;
}

export const generateToken = (payload: TokenPayload): string =>
  // The env var is a plain string ("1d", "12h"...); jsonwebtoken types only accept a known format.
  jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN as SignOptions['expiresIn'] });

// Throws if the token is invalid or expired, or was not issued by generateToken.
export const verifyToken = (token: string): TokenPayload => {
  const decoded = jwt.verify(token, JWT_SECRET);
  if (typeof decoded === 'string' || typeof decoded.id !== 'number') {
    throw new Error('Invalid token payload');
  }
  return { id: decoded.id };
};

// Refresh token: not a JWT, just 64 random bytes. This raw value goes to the client and is never stored.
export const generateRefreshToken = (): string => randomBytes(64).toString('hex');

// What the database stores (refresh_tokens.tokenHash), and what a token presented later is looked up by.
// A plain SHA-256 is enough here (no bcrypt): the token is random and long, it cannot be guessed.
export const hashRefreshToken = (refreshToken: string): string =>
  createHash('sha256').update(refreshToken).digest('hex');

// The refresh token that replaces this one at rotation. Derived from it with a server secret rather
// than random, so the API can give the same answer again when the same token is presented twice
// (concurrent requests, lost response) although it only stores hashes. Same format as
// generateRefreshToken (128 hex characters), and impossible to compute without JWT_SECRET.
export const deriveNextRefreshToken = (refreshToken: string): string =>
  createHmac('sha512', JWT_SECRET).update(`refresh-token-rotation:${refreshToken}`).digest('hex');
