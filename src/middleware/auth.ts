import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/db';
import { UnauthorizedError } from '../lib/errors';

declare module 'express-serve-static-core' {
  interface Request {
    user?: {
      id: string;
      email: string;
      name: string;
      tier: string;
    };
    requestId?: string;
  }
}

export async function authMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  try {
    const header = req.header('X-User-Id');
    if (!header) {
      throw new UnauthorizedError('missing X-User-Id header');
    }
    const user = await prisma.user.findUnique({ where: { id: header } });
    if (!user) {
      throw new UnauthorizedError('unknown user');
    }
    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      tier: user.tier,
    };
    next();
  } catch (err) {
    next(err);
  }
}
