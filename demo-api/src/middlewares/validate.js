import { AppError } from '../utils/AppError.js';

export const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) {
    return next(new AppError(400, 'Validation failed',
      r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))));
  }
  req.body = r.data; // use the cleaned data from here on (unknown keys stripped)
  next();
};
