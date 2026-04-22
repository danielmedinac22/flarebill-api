import type { Request, Response, NextFunction } from 'express';
import { AppError, ValidationError } from '../lib/errors';
import { logger } from '../lib/logger';
import { ZodError } from 'zod';

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  const log = req.requestId
    ? logger.withRequestId(req.requestId)
    : logger;

  if (err instanceof ValidationError) {
    log.warn('validation error', { path: req.path, message: err.message });
    return res.status(err.statusCode).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
  }

  if (err instanceof AppError) {
    log.warn('app error', {
      path: req.path,
      code: err.code,
      status: err.statusCode,
    });
    return res.status(err.statusCode).json({
      error: { code: err.code, message: err.message },
    });
  }

  if (err instanceof ZodError) {
    log.warn('zod error', { path: req.path });
    return res.status(400).json({
      error: {
        code: 'validation_error',
        message: 'invalid request body',
        details: err.issues,
      },
    });
  }

  const msg = err instanceof Error ? err.message : 'unknown error';
  log.error('unhandled error', { path: req.path, message: msg });
  return res.status(500).json({
    error: { code: 'internal_error', message: 'internal server error' },
  });
}
