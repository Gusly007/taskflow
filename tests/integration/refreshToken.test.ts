import { createHash } from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import { sequelize } from '../../src/config/db';
import { migrator } from '../../src/db/migrator';
import { User, RefreshToken } from '../../src/models';
import * as refreshTokenRepository from '../../src/repositories/refreshTokenRepository';
import { REFRESH_REUSE_GRACE_MS } from '../../src/services/authService';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const DAY_MS = 24 * 60 * 60 * 1000;

interface Session {
  userId: number;
  token: string;
  refreshToken: string;
}

const credentials = { email: 'ann@test.com', password: 'password123' };

const register = async (): Promise<Session> => {
  const res = await request(app).post('/api/auth/register').send({ name: 'Ann', ...credentials });
  return { userId: res.body.data.user.id, token: res.body.data.token, refreshToken: res.body.data.refreshToken };
};

const login = async (): Promise<Session> => {
  const res = await request(app).post('/api/auth/login').send(credentials);
  return { userId: res.body.data.user.id, token: res.body.data.token, refreshToken: res.body.data.refreshToken };
};

const refresh = (refreshToken?: string) => request(app).post('/api/auth/refresh').send({ refreshToken });
const logout = (refreshToken?: string) => request(app).post('/api/auth/logout').send({ refreshToken });
const sessionOf = async (refreshToken: string): Promise<RefreshToken> =>
  RefreshToken.findOne({ where: { tokenHash: sha256(refreshToken) }, rejectOnEmpty: true });
// Pretends the token was traded longer ago than the grace period.
const tradedLongAgo = (refreshToken: string) =>
  RefreshToken.update(
    { revokedAt: new Date(Date.now() - REFRESH_REUSE_GRACE_MS - 1000) },
    { where: { tokenHash: sha256(refreshToken) } },
  );

beforeAll(async () => {
  await migrator.up();
});

afterAll(async () => {
  await sequelize.close();
});

beforeEach(async () => {
  // Deleting the users deletes their refresh tokens (ON DELETE CASCADE).
  await User.destroy({ where: {} });
});

describe('POST /api/auth/refresh', () => {
  it('trades the refresh token for a new access token and a new refresh token', async () => {
    const { refreshToken } = await register();

    const res = await refresh(refreshToken);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data.user.email).toBe(credentials.email);
    expect(res.body.data.refreshToken).toMatch(/^[0-9a-f]{128}$/);
    expect(res.body.data.refreshToken).not.toBe(refreshToken);
    // The new access token works.
    const tasks = await request(app).get('/api/tasks').set('Authorization', `Bearer ${res.body.data.token}`);
    expect(tasks.status).toBe(200);
  });

  it('revokes the refresh token used and links it to the new one (rotation)', async () => {
    const { refreshToken } = await register();

    const res = await refresh(refreshToken);

    const used = await sessionOf(refreshToken);
    const next = await sessionOf(res.body.data.refreshToken);
    expect(used.revokedAt).toBeInstanceOf(Date);
    expect(used.replacedById).toBe(next.id);
    expect(next.revokedAt).toBeNull();
  });

  it('gives the new session a full lifetime again (sliding expiration)', async () => {
    const { refreshToken } = await register();
    await RefreshToken.update({ expiresAt: new Date(Date.now() + DAY_MS) }, { where: { tokenHash: sha256(refreshToken) } });
    const before = Date.now();

    const res = await refresh(refreshToken);

    const expiresAt = new Date(res.body.data.refreshTokenExpiresAt).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 7 * DAY_MS);
    expect(expiresAt).toBe((await sessionOf(res.body.data.refreshToken)).expiresAt.getTime());
  });

  it('gives the same answer to the same token presented again shortly after (retry, concurrent request)', async () => {
    const { userId, refreshToken } = await register();
    const first = await refresh(refreshToken);

    const second = await refresh(refreshToken);

    expect(second.status).toBe(200);
    expect(second.body.data.refreshToken).toBe(first.body.data.refreshToken);
    // No second session: the registered one (now traded) and its replacement.
    expect(await RefreshToken.count({ where: { userId } })).toBe(2);
    expect((await sessionOf(first.body.data.refreshToken)).revokedAt).toBeNull();
  });

  it('gives the same new token to requests refreshing at the same time', async () => {
    const { userId, refreshToken } = await register();

    const answers = await Promise.all([refresh(refreshToken), refresh(refreshToken), refresh(refreshToken)]);

    expect(answers.map((res) => res.status)).toEqual([200, 200, 200]);
    expect(new Set(answers.map((res) => res.body.data.refreshToken)).size).toBe(1);
    expect(await RefreshToken.count({ where: { userId, revokedAt: null } })).toBe(1);
  });

  it('ends only that session when a token is presented again long after, its replacement still unused', async () => {
    const { userId, refreshToken } = await register();
    const otherDevice = await login();
    const first = await refresh(refreshToken);
    await tradedLongAgo(refreshToken);

    const res = await refresh(refreshToken);

    // Most likely the first answer never reached the client: that device logs in again.
    expect(res.status).toBe(401);
    expect((await sessionOf(first.body.data.refreshToken)).revokedAt).toBeInstanceOf(Date);
    // The user's other sessions are not touched.
    expect((await refresh(otherDevice.refreshToken)).status).toBe(200);
    expect(await RefreshToken.count({ where: { userId, revokedAt: null } })).toBe(1);
  });

  it('takes a token used after its replacement was traded for a stolen one: every session is revoked', async () => {
    const { userId, refreshToken } = await register();
    const otherDevice = await login();
    const first = await refresh(refreshToken);
    await refresh(first.body.data.refreshToken);

    const res = await refresh(refreshToken);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid refresh token');
    expect(await RefreshToken.count({ where: { userId, revokedAt: null } })).toBe(0);
    expect((await refresh(otherDevice.refreshToken)).status).toBe(401);
  });

  it('does not bring back a session logged out right after a rotation', async () => {
    const { refreshToken } = await register();
    const otherDevice = await login();
    const first = await refresh(refreshToken);
    await logout(first.body.data.refreshToken);

    // A request still carrying the old token, a moment later.
    const res = await refresh(refreshToken);

    expect(res.status).toBe(401);
    // A logout is not a theft: the other sessions stay.
    expect((await refresh(otherDevice.refreshToken)).status).toBe(200);
  });

  it('does not let a refresh racing with a logout create a session that survives it', async () => {
    const { userId, refreshToken } = await register();
    const createOrFind = refreshTokenRepository.createOrFind;
    // The logout lands between the moment refresh reads the token and the moment it trades it.
    const spy = jest.spyOn(refreshTokenRepository, 'createOrFind').mockImplementationOnce(async (data) => {
      await logout(refreshToken);
      return createOrFind(data);
    });

    const res = await refresh(refreshToken);
    spy.mockRestore();

    expect(res.status).toBe(401);
    expect(await RefreshToken.count({ where: { userId, revokedAt: null } })).toBe(0);
  });

  it('refuses a logged out token, and leaves the other sessions alone', async () => {
    const { refreshToken } = await register();
    const otherDevice = await login();
    await logout(refreshToken);

    const res = await refresh(refreshToken);

    expect(res.status).toBe(401);
    expect((await refresh(otherDevice.refreshToken)).status).toBe(200);
  });

  it('refuses an expired token', async () => {
    const { refreshToken } = await register();
    await RefreshToken.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { tokenHash: sha256(refreshToken) } });

    const res = await refresh(refreshToken);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid refresh token');
  });

  it('refuses an unknown token', async () => {
    await register();

    const res = await refresh('f'.repeat(128));

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid refresh token');
  });

  it('returns 400 if refreshToken is missing', async () => {
    const res = await refresh();

    expect(res.status).toBe(400);
  });
});

describe('POST /api/auth/logout', () => {
  it('revokes the session and answers 204 without a body', async () => {
    const { refreshToken } = await register();

    const res = await logout(refreshToken);

    expect(res.status).toBe(204);
    expect(res.body).toEqual({});
    const session = await sessionOf(refreshToken);
    expect(session.revokedAt).toBeInstanceOf(Date);
    expect(session.replacedById).toBeNull();
  });

  it('answers 204 for an unknown token and when logging out twice', async () => {
    const { refreshToken } = await register();

    expect((await logout('f'.repeat(128))).status).toBe(204);
    expect((await logout(refreshToken)).status).toBe(204);
    expect((await logout(refreshToken)).status).toBe(204);
  });

  it('returns 400 if refreshToken is missing', async () => {
    const res = await logout();

    expect(res.status).toBe(400);
  });
});
