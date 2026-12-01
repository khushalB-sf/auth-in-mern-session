import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

// AuthN: "who are you?"  → 401 if we can't tell
export const authenticate = (req, res, next) => {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return next(new AppError(401, 'Missing token'));
  try {
    // pin the algorithm → blocks the "alg: none" forgery trick
    const p = jwt.verify(h.slice(7), env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
    req.user = { id: p.sub, role: p.role };
    next();
  } catch {
    next(new AppError(401, 'Invalid or expired token')); // FE reacts to 401 by calling /refresh
  }
};
