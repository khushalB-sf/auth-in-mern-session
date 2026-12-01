import { AppError } from '../utils/AppError.js';

export const errorHandler = (err, req, res, next) => {
  if (err.name === 'CastError') err = new AppError(400, 'Invalid id'); // bad ObjectId
  if (!err.status) console.error(err); // unexpected errors are logged server-side only
  res.status(err.status ?? 500).json({
    message: err.status ? err.message : 'Internal server error', // never leak stack traces / DB errors
    details: err.details,
  });
};
