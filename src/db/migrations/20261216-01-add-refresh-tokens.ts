// Adds refresh tokens: one row per session (one login on one device), so a user can stay logged
// in on several devices and each session can be revoked on its own (logout, lost device...).
//
// - tokenHash: only a hash of the token is stored (SHA-256), never the token the client holds,
//   like passwords: a database leak must not hand out working sessions. Unique, so a token is
//   looked up by its hash.
// - revokedAt: set on logout, or when the token is used and replaced by a new one (rotation).
//   NULL while the token is usable (and not past expiresAt).
// - replacedById: the token that replaced this one at rotation. A revoked token presented again
//   means it was stolen: the chain it belongs to can then be revoked.
//
// Deleting a user deletes their refresh tokens.
import { DataTypes, type QueryInterface } from 'sequelize';

export const up = async (queryInterface: QueryInterface): Promise<void> => {
  await queryInterface.createTable('refresh_tokens', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'users', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    tokenHash: { type: DataTypes.STRING, allowNull: false, unique: true },
    expiresAt: { type: DataTypes.DATE, allowNull: false },
    revokedAt: { type: DataTypes.DATE, allowNull: true },
    replacedById: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'refresh_tokens', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
    createdAt: { type: DataTypes.DATE, allowNull: false },
    updatedAt: { type: DataTypes.DATE, allowNull: false },
  });
  await queryInterface.addIndex('refresh_tokens', ['userId'], { name: 'refresh_tokens_user_id_idx' });
};

export const down = async (queryInterface: QueryInterface): Promise<void> => {
  await queryInterface.dropTable('refresh_tokens');
};
