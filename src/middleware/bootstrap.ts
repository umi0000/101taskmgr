import type { MiddlewareHandler } from 'hono';
import { ensureDatabaseReady } from '../db/migrations';
import type { AppHonoEnv } from '../types/env';
import { AppError } from '../utils/http';

const MAX_BODY_BYTES = 256 * 1024; // 256KB safeguard for Worker memory limit

export const bodySizeGuard: MiddlewareHandler<AppHonoEnv> = async (c, next) => {
  const contentLength = c.req.header('content-length');
  if (contentLength) {
    const size = Number(contentLength);
    if (Number.isFinite(size) && size > MAX_BODY_BYTES) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', '请求体超过最大限制 (256KB)');
    }
  }
  await next();
};

export const bootstrapDatabase: MiddlewareHandler<AppHonoEnv> = async (c, next) => {
  await ensureDatabaseReady(c.env.DB);
  await next();
};
