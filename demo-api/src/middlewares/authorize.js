import { AppError } from '../utils/AppError.js';

// AuthZ: "are you allowed?"  → 403. Always put AFTER authenticate.
export const authorize = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : next(new AppError(403, 'Forbidden'));
