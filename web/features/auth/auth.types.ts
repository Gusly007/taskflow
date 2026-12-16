export interface User {
  id: number;
  name: string;
  email: string;
}

// What POST /auth/login, /auth/register and /auth/refresh return.
export interface AuthResult {
  user: User;
  token: string; // access token (short-lived JWT)
  refreshToken: string;
  refreshTokenExpiresAt: string; // ISO date: when the session ends
}
