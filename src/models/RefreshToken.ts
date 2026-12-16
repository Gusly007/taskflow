import { DataTypes, Model, type CreationOptional, type InferAttributes, type InferCreationAttributes } from 'sequelize';
import { sequelize } from '../config/db';

// One row per session (one login on one device). The rules are explained in the migration
// 20261216-01-add-refresh-tokens.
class RefreshToken extends Model<InferAttributes<RefreshToken>, InferCreationAttributes<RefreshToken>> {
  declare id: CreationOptional<number>;
  declare userId: number;
  // SHA-256 of the token the client holds: the token itself is never stored.
  declare tokenHash: string;
  declare expiresAt: Date;
  // Set on logout or when the token is replaced (rotation); null while the token is usable.
  declare revokedAt: CreationOptional<Date | null>;
  // The token that replaced this one at rotation.
  declare replacedById: CreationOptional<number | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

RefreshToken.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    tokenHash: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },
    expiresAt: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    revokedAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    replacedById: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    // Filled in by Sequelize (timestamps: true), listed for the init() types.
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  },
  {
    sequelize,
    modelName: 'RefreshToken',
    tableName: 'refresh_tokens',
    timestamps: true,
  },
);

export default RefreshToken;
