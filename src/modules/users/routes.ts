import { Hono } from 'hono';
import * as v from 'valibot';
import { prepareAuditStatement } from '../../db/audit';
import { BUILTIN_ADMIN_ID } from '../../db/migrations';
import {
  requireAdminLive,
  requireAnyPermissionLive,
  requireAuth,
} from '../../middleware/auth';
import type { AppHonoEnv } from '../../types/env';
import {
  decodePermissions,
  encodePermissions,
  PERM,
  type PermissionName,
} from '../../types/permissions';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  ok,
  parseJsonBody,
  parseLimit,
} from '../../utils/http';

export const usersRoutes = new Hono<AppHonoEnv>();

interface UserDbRow {
  id: string;
  role: 'admin' | 'user';
  username: string;
  display_name: string;
  email: string | null;
  permissions: number;
  status: 'active' | 'disabled';
  last_login_at: number | null;
  created_at: number;
  updated_at: number;
}

const permissionNameSchema = v.picklist(['task:manage', 'resource:manage'] as const);

const updateUserSchema = v.object({
  permissions: v.optional(v.array(permissionNameSchema)),
  status: v.optional(v.picklist(['active', 'disabled'] as const)),
  display_name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
});

function formatUserForAdmin(row: UserDbRow) {
  return {
    id: row.id,
    role: row.role,
    username: row.username,
    display_name: row.display_name,
    email: row.email,
    permissions: decodePermissions(row.permissions, row.role),
    status: row.status,
    last_login_at: row.last_login_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function formatUserForPicker(row: UserDbRow) {
  return {
    id: row.id,
    role: row.role,
    username: row.username,
    display_name: row.display_name,
    email: row.email,
    status: row.status,
  };
}

/**
 * List users (cursor-paginated).
 * - Admin: sees full user details & permissions, can filter by role/status/q.
 * - task:manage / resource:manage users: sees picker list of active studio users for assignment/granting.
 */
usersRoutes.get(
  '/',
  requireAuth(),
  requireAnyPermissionLive([PERM.TASK_MANAGE, PERM.RESOURCE_MANAGE]),
  async (c) => {
    const auth = c.get('auth')!;
    const isAdmin = auth.role === 'admin';
    const limit = parseLimit(c.req.query('limit'), 20, 100);
    const cursorRaw = c.req.query('cursor');
    const q = c.req.query('q')?.trim() ?? '';
    const roleFilter = c.req.query('role')?.trim();
    const statusFilter = c.req.query('status')?.trim();

    if (roleFilter && roleFilter !== 'admin' && roleFilter !== 'user') {
      throw new AppError(400, 'VALIDATION_ERROR', 'role 参数仅支持 admin 或 user');
    }
    if (statusFilter && statusFilter !== 'active' && statusFilter !== 'disabled') {
      throw new AppError(400, 'VALIDATION_ERROR', 'status 参数仅支持 active 或 disabled');
    }

    const conditions: string[] = [];
    const bindings: unknown[] = [];

    if (!isAdmin) {
      // Authorized regular users only need active studio members for pickers
      conditions.push(`role = 'user'`);
      conditions.push(`status = 'active'`);
    } else {
      if (roleFilter) {
        conditions.push(`role = ?`);
        bindings.push(roleFilter);
      }
      if (statusFilter) {
        conditions.push(`status = ?`);
        bindings.push(statusFilter);
      }
    }

    if (q) {
      const like = `%${q}%`;
      conditions.push(`(username LIKE ? OR display_name LIKE ? OR COALESCE(email, '') LIKE ?)`);
      bindings.push(like, like, like);
    }

    if (cursorRaw) {
      const cursor = decodeCursor(cursorRaw);
      conditions.push(`(created_at < ? OR (created_at = ? AND id < ?))`);
      bindings.push(cursor.ts, cursor.ts, cursor.id);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `
      SELECT id, role, username, display_name, email, permissions, status, last_login_at, created_at, updated_at
      FROM users
      ${whereClause}
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `;
    bindings.push(limit + 1);

    const res = await c.env.DB.prepare(sql)
      .bind(...bindings)
      .all<UserDbRow>();

    const rows = res.results ?? [];
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && last ? encodeCursor(last.created_at, last.id) : null;

    return ok(
      c,
      pageRows.map((row) => (isAdmin ? formatUserForAdmin(row) : formatUserForPicker(row))),
      200,
      { has_more: hasMore, next_cursor: nextCursor },
    );
  },
);

/**
 * Admin: get single user details.
 */
usersRoutes.get('/:id', requireAuth(), requireAdminLive, async (c) => {
  const userId = c.req.param('id');
  const row = await c.env.DB.prepare(
    `SELECT id, role, username, display_name, email, permissions, status, last_login_at, created_at, updated_at
     FROM users WHERE id = ?`,
  )
    .bind(userId)
    .first<UserDbRow>();

  if (!row) {
    throw new AppError(404, 'USER_NOT_FOUND', '用户不存在');
  }
  return ok(c, formatUserForAdmin(row));
});

/**
 * Admin: update a regular user's permissions, status, or display_name.
 */
usersRoutes.patch('/:id', requireAuth(), requireAdminLive, async (c) => {
  const targetId = c.req.param('id');
  if (targetId === BUILTIN_ADMIN_ID) {
    throw new AppError(400, 'CANNOT_MODIFY_BUILTIN_ADMIN', '不能通过用户管理接口修改内置管理员的权限或状态');
  }

  const body = await parseJsonBody(c, updateUserSchema);
  if (
    body.permissions === undefined &&
    body.status === undefined &&
    body.display_name === undefined
  ) {
    throw new AppError(400, 'VALIDATION_ERROR', '请至少提供一个需要更新的字段 (permissions / status / display_name)');
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, role, username, display_name, email, permissions, status, last_login_at, created_at, updated_at
     FROM users WHERE id = ?`,
  )
    .bind(targetId)
    .first<UserDbRow>();

  if (!existing) {
    throw new AppError(404, 'USER_NOT_FOUND', '用户不存在');
  }
  if (existing.role === 'admin') {
    throw new AppError(400, 'CANNOT_MODIFY_BUILTIN_ADMIN', '不能修改内置管理员');
  }

  const nextPermissions =
    body.permissions !== undefined
      ? encodePermissions(body.permissions as PermissionName[])
      : existing.permissions;
  const nextStatus = body.status ?? existing.status;
  const nextDisplayName = body.display_name ?? existing.display_name;
  const now = Date.now();
  const auth = c.get('auth')!;

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE users SET permissions = ?, status = ?, display_name = ?, updated_at = ? WHERE id = ?`,
    ).bind(nextPermissions, nextStatus, nextDisplayName, now, targetId),
  ];

  // Immediately revoke all sessions if user is disabled
  if (nextStatus === 'disabled') {
    stmts.push(c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetId));
  }

  stmts.push(
    prepareAuditStatement(
      c.env.DB,
      {
        actorId: auth.userId,
        action: 'user.update',
        targetType: 'user',
        targetId,
        detail: {
          permissions: decodePermissions(nextPermissions, 'user'),
          status: nextStatus,
        },
      },
      now,
    ),
  );

  await c.env.DB.batch(stmts);

  return ok(
    c,
    formatUserForAdmin({
      ...existing,
      permissions: nextPermissions,
      status: nextStatus,
      display_name: nextDisplayName,
      updated_at: now,
    }),
  );
});
