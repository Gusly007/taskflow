import { UniqueConstraintError, type CreationAttributes } from 'sequelize';
import { RefreshToken } from '../models';

// Saves a new session. tokenHash is the SHA-256 of the token sent to the client, never the token itself.
export const create = async (data: CreationAttributes<RefreshToken>): Promise<RefreshToken> => RefreshToken.create(data);

// Saves a session, or returns the one that already has this hash: at rotation, the next token is
// derived from the current one, so concurrent rotations of the same token try to save the same row.
export const createOrFind = async (data: CreationAttributes<RefreshToken>): Promise<RefreshToken> => {
  try {
    return await RefreshToken.create(data);
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      const existing = await findByTokenHash(data.tokenHash);
      if (existing) return existing;
    }
    throw error;
  }
};

export const findById = async (id: number): Promise<RefreshToken | null> => RefreshToken.findByPk(id);

export const findByTokenHash = async (tokenHash: string): Promise<RefreshToken | null> =>
  RefreshToken.findOne({ where: { tokenHash } });

// Revokes one session if it is still active, and links it to the session that replaced it (rotation).
// One atomic UPDATE: returns false when it was already revoked (logout, revoke-all, or a concurrent
// rotation got there first).
export const revoke = async (id: number, replacedById: number | null = null): Promise<boolean> => {
  const [count] = await RefreshToken.update({ revokedAt: new Date(), replacedById }, { where: { id, revokedAt: null } });
  return count > 0;
};

// Revokes every active session of a user (logged out on all devices). Returns how many were revoked.
export const revokeAllForUser = async (userId: number): Promise<number> => {
  const [count] = await RefreshToken.update({ revokedAt: new Date() }, { where: { userId, revokedAt: null } });
  return count;
};
