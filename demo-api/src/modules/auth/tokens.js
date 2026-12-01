import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { RefreshToken } from '../../models/refreshToken.model.js';

const REFRESH_DAYS = 7;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const cookieOpts = {
  httpOnly: true,                            // JS can't read it → XSS can't steal it
  secure: env.NODE_ENV === 'production',     // HTTPS only in prod
  sameSite: 'lax',                           // CSRF mitigation. FE & BE on different SITES? → 'none' + secure
  path: '/api/auth',                         // browser sends it ONLY to auth routes
  maxAge: REFRESH_DAYS * 24 * 60 * 60 * 1000,
};

export const signAccess = (user) =>
  jwt.sign({ sub: user.id, role: user.role }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' });

// Creates a refresh token (cookie) + access token (returned to caller → JSON body)
export async function issueTokens(res, user) {
  const refresh = crypto.randomBytes(48).toString('base64url'); // opaque random string, NOT a JWT
  await RefreshToken.create({
    user: user.id,
    tokenHash: sha256(refresh),              // DB leak ≠ usable sessions (same idea as password hashing)
    expiresAt: new Date(Date.now() + cookieOpts.maxAge),
  });
  res.cookie('rt', refresh, cookieOpts);
  return signAccess(user);
}

// atomic find+delete → a refresh token can be used exactly once (rotation)
export const findAndConsumeRefresh = (raw) => RefreshToken.findOneAndDelete({ tokenHash: sha256(raw) });
export const revokeRefresh = (raw) => RefreshToken.deleteOne({ tokenHash: sha256(raw) });
export const revokeAll = (userId) => RefreshToken.deleteMany({ user: userId });
