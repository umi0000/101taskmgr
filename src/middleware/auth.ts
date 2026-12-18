import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { getRuntimeConfig } from '../db/configStore';
import type { AppHonoEnv, AuthPrincipal } from '../types/env';
import { hasPermission } from '../types/permissions';
import { verifyAccessJwt } from '../utils/crypto';
import { AppError } from '../utils/http';

export const ACCESS_COOKIE_NAME = 'access_token';
export const REFRESH_COOKIE_NAME = 'refresh_token';
export const OIDC_STATE_COOKIE_NAME = 'oidc_state';

function extractAccessToken(c: Context<AppHonoEnv>): string | null {
  const authHeader = c.req.header('Authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = getCookie(c, ACCESS_COOKIE_NAME);
  return cookieToken?.trim() || null;
}

/**
 * Verifies Access JWT at the edge (0 D1 reads on warm isolates).
 * Blocks restricted setup_required tokens unless allowSetupToken=true.
 */
export function requireAuth(options?: { allowSetupToken?: boolean }): MiddlewareHandler<AppHonoEnv> {
  const allowSetup = options?.allowSetupToken ?? false;
  return async (c, next) => {
    const token = extractAccessToken(c);
    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', '请先登录');
    }

    const runtime = await getRuntimeConfig(c.env);
    const payload = await verifyAccessJwt(token, runtime.jwtKey);
    if (!payload) {
      throw new AppError(401, 'INVALID_TOKEN', '登录凭证无效或已过期，请刷新或重新登录');
    }

    const principal: AuthPrincipal = {
      userId: payload.sub,
      role: payload.role,
      permissions: payload.perm,
      setupRequired: payload.setup === true,
    };

    if (principal.setupRequired && !allowSetup) {
      throw new AppError(
        403,
        'ADMIN_SETUP_REQUIRED',
        '生产环境首次登录必须先修改默认管理员账号与密码',
      );
    }

    c.set('auth', principal);
    await next();
  };
}

/**
 * Verifies the user's live status and permissions directly in D1.
 * Used on privileged mutations and management queries so revoking permissions
 * or disabling a user takes effect immediately without waiting for JWT expiry.
 */
export async function verifyLiveUser(
  c: Context<AppHonoEnv>,
): Promise<{ userId: string; role: 'admin' | 'user'; permissions: number }> {
  const auth = c.get('auth');
  if (!auth) {
    throw new AppError(401, 'UNAUTHORIZED', '请先登录');
  }
  if (auth.setupRequired) {
    throw new AppError(
      403,
      'ADMIN_SETUP_REQUIRED',
      '生产环境首次登录必须先修改默认管理员账号与密码',
    );
  }

  const row = await c.env.DB.prepare(
    `SELECT id, role, permissions, status FROM users WHERE id = ?`,
  )
    .bind(auth.userId)
    .first<{
      id: string;
      role: 'admin' | 'user';
      permissions: number;
      status: 'active' | 'disabled';
    }>();

  if (!row) {
    throw new AppError(401, 'UNAUTHORIZED', '用户不存在，请重新登录');
  }
  if (row.status !== 'active') {
    throw new AppError(403, 'USER_DISABLED', '账号已被管理员禁用');
  }

  // Refresh in-context principal with live D1 role & permissions
  auth.role = row.role;
  auth.permissions = row.permissions;

  return {
    userId: row.id,
    role: row.role,
    permissions: row.permissions,
  };
}

export const requireAdminLive: MiddlewareHandler<AppHonoEnv> = async (c, next) => {
  const live = await verifyLiveUser(c);
  if (live.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', '仅管理员可执行此操作');
  }
  await next();
};

export function requirePermissionLive(requiredBit: number): MiddlewareHandler<AppHonoEnv> {
  return async (c, next) => {
    const live = await verifyLiveUser(c);
    if (!hasPermission(live.role, live.permissions, requiredBit)) {
      throw new AppError(403, 'FORBIDDEN', '当前账号缺少执行该操作的权限');
    }
    await next();
  };
}

export function requireAnyPermissionLive(requiredBits: number[]): MiddlewareHandler<AppHonoEnv> {
  return async (c, next) => {
    const live = await verifyLiveUser(c);
    const allowed =
      live.role === 'admin' ||
      requiredBits.some((bit) => hasPermission(live.role, live.permissions, bit));
    if (!allowed) {
      throw new AppError(403, 'FORBIDDEN', '当前账号缺少执行该操作的权限');
    }
    await next();
  };
}
