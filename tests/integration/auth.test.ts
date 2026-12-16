import { createHash } from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import { sequelize } from '../../src/config/db';
import { migrator } from '../../src/db/migrator';
import { User, RefreshToken } from '../../src/models';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const DAY_MS = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  // Same schema as production: built by the real migrations, not by sync().
  await migrator.up();
});

afterAll(async () => {
  await sequelize.close();
});

beforeEach(async () => {
  await User.destroy({ where: {} });
});

describe('Auth API', () => {
  const validUser = {
    name: 'John Doe',
    email: 'john@example.com',
    password: 'password123',
  };

  // ==================== REGISTER ====================

  describe('POST /api/auth/register', () => {
    it('registers a new user and returns token + refresh token + user (without password)', async () => {
      const res = await request(app).post('/api/auth/register').send(validUser);

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('success');
      expect(res.body.statusCode).toBe(201);
      expect(res.body.data).toHaveProperty('token');
      expect(res.body.data.refreshToken).toMatch(/^[0-9a-f]{128}$/);
      expect(res.body.data.user).toHaveProperty('id');
      expect(res.body.data.user.name).toBe(validUser.name);
      expect(res.body.data.user.email).toBe(validUser.email);
      expect(res.body.data.user).not.toHaveProperty('password');
    });

    it('saves a session for the new user: the hash of the refresh token, never the token itself', async () => {
      const before = Date.now();
      const res = await request(app).post('/api/auth/register').send(validUser);
      const { refreshToken, user } = res.body.data;

      const sessions = await RefreshToken.findAll({ where: { userId: user.id } });
      expect(sessions).toHaveLength(1);
      expect(sessions[0].tokenHash).toBe(sha256(refreshToken));
      expect(sessions[0].tokenHash).not.toBe(refreshToken);
      expect(sessions[0].revokedAt).toBeNull();
      expect(sessions[0].replacedById).toBeNull();
      // Default lifetime: 7 days (REFRESH_TOKEN_EXPIRES_DAYS).
      const expiresAt = sessions[0].expiresAt.getTime();
      expect(expiresAt).toBeGreaterThanOrEqual(before + 7 * DAY_MS);
      expect(expiresAt).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS);
      // The client is told when its session ends.
      expect(new Date(res.body.data.refreshTokenExpiresAt).getTime()).toBe(expiresAt);
    });

    it('returns 409 if email is already in use', async () => {
      await request(app).post('/api/auth/register').send(validUser);
      const res = await request(app).post('/api/auth/register').send(validUser);

      expect(res.status).toBe(409);
      expect(res.body.status).toBe('error');
      expect(res.body.message).toBe('Email already in use');
    });

    it('returns 400 if name is missing', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ email: 'test@test.com', password: 'password123' });

      expect(res.status).toBe(400);
    });

    it('returns 400 if email is invalid', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Test', email: 'not-an-email', password: 'password123' });

      expect(res.status).toBe(400);
    });

    it('returns 400 if password is too short', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Test', email: 'test@test.com', password: '123' });

      expect(res.status).toBe(400);
    });
  });

  // ==================== LOGIN ====================

  describe('POST /api/auth/login', () => {
    beforeEach(async () => {
      await request(app).post('/api/auth/register').send(validUser);
    });

    it('logs in with valid credentials and returns token + refresh token', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: validUser.email, password: validUser.password });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('success');
      expect(res.body.data).toHaveProperty('token');
      expect(res.body.data.refreshToken).toMatch(/^[0-9a-f]{128}$/);
      expect(res.body.data.user.email).toBe(validUser.email);
      expect(res.body.data.user).not.toHaveProperty('password');
    });

    it('opens a new session on each login, next to the existing ones', async () => {
      const credentials = { email: validUser.email, password: validUser.password };
      const first = await request(app).post('/api/auth/login').send(credentials);
      const second = await request(app).post('/api/auth/login').send(credentials);

      expect(first.body.data.refreshToken).not.toBe(second.body.data.refreshToken);
      // Register + 2 logins = 3 sessions, none revoked.
      const sessions = await RefreshToken.findAll({ where: { userId: first.body.data.user.id } });
      expect(sessions).toHaveLength(3);
      expect(sessions.map((s) => s.tokenHash)).toEqual(
        expect.arrayContaining([sha256(first.body.data.refreshToken), sha256(second.body.data.refreshToken)]),
      );
      expect(sessions.every((s) => s.revokedAt === null)).toBe(true);
    });

    it('returns 401 with wrong password', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: validUser.email, password: 'wrongpassword' });

      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Invalid credentials');
      // Only the session opened at register: a failed login opens none.
      expect(await RefreshToken.count()).toBe(1);
    });

    it('returns 401 with non-existent email', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'nobody@test.com', password: 'password123' });

      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Invalid credentials');
    });

    it('returns 400 if fields are missing', async () => {
      const res = await request(app).post('/api/auth/login').send({});

      expect(res.status).toBe(400);
    });
  });
});
