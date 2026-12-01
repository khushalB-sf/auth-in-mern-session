import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../../config/env.js';
import { validate } from '../../middlewares/validate.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { registerSchema, loginSchema } from './auth.schema.js';
import * as c from './auth.controller.js';

// 10 tries / 15 min / IP → brute-force brake. Skipped in tests so they don't trip it.
// ponytail: in-memory store = per-process; use a Redis store when you run >1 instance.
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, skip: () => env.NODE_ENV === 'test' });

const r = Router();
r.post('/register',   authLimiter, validate(registerSchema), c.register);
r.post('/login',      authLimiter, validate(loginSchema),    c.login);
r.post('/refresh',    c.refresh);
r.post('/logout',     c.logout);
r.post('/logout-all', authenticate, c.logoutAll);
r.get('/me',          authenticate, c.me);

export default r;
