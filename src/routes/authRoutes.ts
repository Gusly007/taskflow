import { Router } from 'express';
import * as authController from '../controllers/authController';
import { validateRegister, validateLogin, validateRefreshToken } from '../validators/authValidator';
import validate from '../middlewares/validateMiddleware';
import { loginLimiter, registerLimiter } from '../middlewares/rateLimitMiddleware';

const router = Router();

/**
 * @swagger
 * tags:
 *   name: Auth
 *   description: Authentication endpoints
 */

/**
 * @swagger
 * /auth/register:
 *   post:
 *     summary: Register a new user
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *               - email
 *               - password
 *             properties:
 *               name:
 *                 type: string
 *                 example: John Doe
 *               email:
 *                 type: string
 *                 format: email
 *                 example: john@example.com
 *               password:
 *                 type: string
 *                 minLength: 6
 *                 example: password123
 *     responses:
 *       201:
 *         description: User registered successfully. Standard ApiResponse with data = { user, token, refreshToken, refreshTokenExpiresAt }
 *       400:
 *         description: Validation error
 *       409:
 *         description: Email already exists
 *       429:
 *         description: Too many attempts from this IP, try again later
 */
router.post('/register', registerLimiter, validateRegister, validate, authController.register);

/**
 * @swagger
 * /auth/login:
 *   post:
 *     summary: Login a user
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - password
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: john@example.com
 *               password:
 *                 type: string
 *                 example: password123
 *     responses:
 *       200:
 *         description: Login successful. Standard ApiResponse with data = { user, token, refreshToken, refreshTokenExpiresAt }
 *       401:
 *         description: Invalid credentials
 *       429:
 *         description: Too many failed login attempts from this IP, try again later
 */
router.post('/login', loginLimiter, validateLogin, validate, authController.login);

// No rate limit on /refresh and /logout: a refresh token (64 random bytes) cannot be guessed, and
// the web front calls them from its server, for every user, from the same IP.

/**
 * @swagger
 * /auth/refresh:
 *   post:
 *     summary: Trade a refresh token for a new access token and a new refresh token
 *     description: >
 *       Rotation: the refresh token sent is revoked, so each one works once; keep the new one.
 *       Sent again within 30 s (concurrent requests, retry), it gets the same answer again.
 *       Sent again later while its replacement is unused, that session is ended (401).
 *       Sent again after its replacement was itself traded, it is taken for a stolen one:
 *       every session of the user is revoked.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refreshToken]
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Standard ApiResponse with data = { user, token, refreshToken, refreshTokenExpiresAt }
 *       400:
 *         description: Validation error (refreshToken missing)
 *       401:
 *         description: Invalid refresh token (unknown, expired or revoked)
 */
router.post('/refresh', validateRefreshToken, validate, authController.refresh);

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     summary: End the session of a refresh token
 *     description: Revokes the refresh token. Unknown or already revoked tokens are ignored.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refreshToken]
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       204:
 *         description: Logged out (no body)
 *       400:
 *         description: Validation error (refreshToken missing)
 */
router.post('/logout', validateRefreshToken, validate, authController.logout);

export default router;
