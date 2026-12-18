import { Hono } from 'hono';
import * as v from 'valibot';
import { prepareAuditStatement } from '../../db/audit';
import {
  requireAuth,
  requirePermissionLive,
  verifyLiveUser,
} from '../../middleware/auth';
import type { AppHonoEnv } from '../../types/env';
import { hasPermission, PERM } from '../../types/permissions';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  ok,
  parseJsonBody,
  parseLimit,
} from '../../utils/http';
import { generateUlid } from '../../utils/id';

export const resourcesRoutes = new Hono<AppHonoEnv>();

type GrantStatus = 'active' | 'expired' | 'revoked';

interface LinkedTaskBrief {
  id: string;
  title: string;
  status: 'recruiting' | 'assigned' | 'completed';
}

interface GrantDbRow {
  id: string;
  title: string;
  spec: string | null;
  recipient_id: string;
  recipient_username: string;
  recipient_display_name: string;
  granted_by: string;
  granter_username: string;
  granter_display_name: string;
  status: GrantStatus;
  granted_at: number;
  expires_at: number | null;
  note: string | null;
  created_at: number;
  updated_at: number;
  tasks_json: string;
}

const grantStatusSchema = v.picklist(['active', 'expired', 'revoked'] as const);

const createGrantSchema = v.object({
  title: v.pipe(v.string(), v.trim(), v.minLength(1, '资源名称不能为空'), v.maxLength(200)),
  spec: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(200))), null),
  recipient_id: v.pipe(v.string(), v.trim(), v.minLength(1, '请选择资源接收人')),
  status: v.optional(grantStatusSchema, 'active'),
  granted_at: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  expires_at: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0))), null),
  note: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(2000))), null),
  task_ids: v.optional(v.array(v.pipe(v.string(), v.trim(), v.minLength(1))), []),
});

const updateGrantSchema = v.object({
  title: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1, '资源名称不能为空'), v.maxLength(200))),
  spec: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(200)))),
  recipient_id: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1))),
  status: v.optional(grantStatusSchema),
  granted_at: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  expires_at: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0)))),
  note: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(2000)))),
  task_ids: v.optional(v.array(v.pipe(v.string(), v.trim(), v.minLength(1)))),
});

function parseTasksJson(raw: string): LinkedTaskBrief[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as LinkedTaskBrief[]) : [];
  } catch {
    return [];
  }
}

function formatGrantRow(row: GrantDbRow, now: number = Date.now()) {
  const effectiveStatus: GrantStatus =
    row.status === 'active' && row.expires_at !== null && row.expires_at <= now
      ? 'expired'
      : row.status;

  return {
    id: row.id,
    title: row.title,
    spec: row.spec,
    recipient: {
      id: row.recipient_id,
      username: row.recipient_username,
      display_name: row.recipient_display_name,
    },
    granted_by: {
      id: row.granted_by,
      username: row.granter_username,
      display_name: row.granter_display_name,
    },
    status: effectiveStatus,
    granted_at: row.granted_at,
    expires_at: row.expires_at,
    note: row.note,
    tasks: parseTasksJson(row.tasks_json),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const GRANT_SELECT_SQL = `
  SELECT
    rg.id, rg.title, rg.spec,
    rg.recipient_id, ru.username AS recipient_username, ru.display_name AS recipient_display_name,
    rg.granted_by, gu.username AS granter_username, gu.display_name AS granter_display_name,
    rg.status, rg.granted_at, rg.expires_at, rg.note, rg.created_at, rg.updated_at,
    COALESCE(
      (SELECT json_group_array(
         json_object('id', t.id, 'title', t.title, 'status', t.status)
       )
       FROM resource_grant_tasks rgt
       JOIN tasks t ON t.id = rgt.task_id
       WHERE rgt.grant_id = rg.id),
      '[]'
    ) AS tasks_json
  FROM resource_grants rg
  JOIN users ru ON ru.id = rg.recipient_id
  JOIN users gu ON gu.id = rg.granted_by
`;

async function fetchSingleGrant(db: D1Database, grantId: string): Promise<GrantDbRow | null> {
  return db
    .prepare(`${GRANT_SELECT_SQL} WHERE rg.id = ?`)
    .bind(grantId)
    .first<GrantDbRow>();
}

async function validateRecipient(db: D1Database, recipientId: string): Promise<void> {
  const user = await db
    .prepare(`SELECT id, status FROM users WHERE id = ?`)
    .bind(recipientId)
    .first<{ id: string; status: string }>();
  if (!user) {
    throw new AppError(400, 'INVALID_RECIPIENT', '资源接收用户不存在');
  }
  if (user.status !== 'active') {
    throw new AppError(400, 'RECIPIENT_DISABLED', '资源接收用户已被禁用');
  }
}

async function validateTaskIds(db: D1Database, taskIds: string[]): Promise<string[]> {
  const unique = Array.from(new Set(taskIds));
  if (unique.length === 0) return [];
  if (unique.length > 100) {
    throw new AppError(400, 'TOO_MANY_TASKS', '单条资源发放记录最多关联 100 个任务');
  }

  const res = await db
    .prepare(
      `SELECT t.id FROM json_each(?) AS j
       JOIN tasks AS t ON t.id = j.value`,
    )
    .bind(JSON.stringify(unique))
    .all<{ id: string }>();

  const valid = new Set((res.results ?? []).map((r) => r.id));
  const invalid = unique.filter((id) => !valid.has(id));
  if (invalid.length > 0) {
    throw new AppError(400, 'INVALID_TASK_IDS', '包含不存在的任务 ID', { invalid_ids: invalid });
  }
  return unique;
}

/**
 * List resource distribution records (cursor-paginated, single RTT).
 * - Admin / resource:manage: can view global ledger (scope=all or default) and filter freely.
 * - Regular users: can only view records distributed to themselves (recipient_id = auth.userId).
 */
resourcesRoutes.get('/grants', requireAuth(), async (c) => {
  const auth = c.get('auth')!;
  const scopeParam = (c.req.query('scope')?.trim() || 'auto') as 'auto' | 'mine' | 'all';
  if (scopeParam !== 'auto' && scopeParam !== 'mine' && scopeParam !== 'all') {
    throw new AppError(400, 'VALIDATION_ERROR', 'scope 参数仅支持 auto / mine / all');
  }

  let canManageResources = false;
  if (
    scopeParam === 'all' ||
    (scopeParam === 'auto' &&
      (auth.role === 'admin' || (auth.permissions & PERM.RESOURCE_MANAGE) !== 0))
  ) {
    const live = await verifyLiveUser(c);
    canManageResources = hasPermission(live.role, live.permissions, PERM.RESOURCE_MANAGE);
  }

  if (scopeParam === 'all' && !canManageResources) {
    throw new AppError(403, 'FORBIDDEN', '仅管理员或拥有资源管理权限的用户可查看全局资源发放台账');
  }

  const effectiveScope: 'all' | 'mine' =
    scopeParam === 'mine' ? 'mine' : canManageResources ? 'all' : 'mine';

  const recipientFilter = c.req.query('recipient_id')?.trim() || null;
  const taskIdFilter = c.req.query('task_id')?.trim() || null;
  const statusFilter = c.req.query('status')?.trim() || null;
  if (
    statusFilter &&
    statusFilter !== 'active' &&
    statusFilter !== 'expired' &&
    statusFilter !== 'revoked'
  ) {
    throw new AppError(400, 'VALIDATION_ERROR', 'status 参数仅支持 active / expired / revoked');
  }

  const limit = parseLimit(c.req.query('limit'), 20, 100);
  const cursorRaw = c.req.query('cursor');
  const now = Date.now();

  const conditions: string[] = [];
  const bindings: unknown[] = [];

  if (effectiveScope === 'mine') {
    conditions.push(`rg.recipient_id = ?`);
    bindings.push(auth.userId);
  } else if (recipientFilter) {
    conditions.push(`rg.recipient_id = ?`);
    bindings.push(recipientFilter);
  }

  if (taskIdFilter) {
    conditions.push(
      `EXISTS (SELECT 1 FROM resource_grant_tasks rgt_f WHERE rgt_f.grant_id = rg.id AND rgt_f.task_id = ?)`,
    );
    bindings.push(taskIdFilter);
  }

  if (statusFilter === 'active') {
    conditions.push(`rg.status = 'active' AND (rg.expires_at IS NULL OR rg.expires_at > ?)`);
    bindings.push(now);
  } else if (statusFilter === 'expired') {
    conditions.push(`(rg.status = 'expired' OR (rg.status = 'active' AND rg.expires_at IS NOT NULL AND rg.expires_at <= ?))`);
    bindings.push(now);
  } else if (statusFilter === 'revoked') {
    conditions.push(`rg.status = 'revoked'`);
  }

  if (cursorRaw) {
    const cursor = decodeCursor(cursorRaw);
    conditions.push(`(rg.created_at < ? OR (rg.created_at = ? AND rg.id < ?))`);
    bindings.push(cursor.ts, cursor.ts, cursor.id);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    ${GRANT_SELECT_SQL}
    ${whereClause}
    ORDER BY rg.created_at DESC, rg.id DESC
    LIMIT ?
  `;
  bindings.push(limit + 1);

  const res = await c.env.DB.prepare(sql)
    .bind(...bindings)
    .all<GrantDbRow>();

  const rows = res.results ?? [];
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? encodeCursor(last.created_at, last.id) : null;

  return ok(
    c,
    pageRows.map((row) => formatGrantRow(row, now)),
    200,
    { scope: effectiveScope, has_more: hasMore, next_cursor: nextCursor },
  );
});

/**
 * Get single resource distribution record.
 * Visible to admin, resource:manage users, or the recipient themselves.
 */
resourcesRoutes.get('/grants/:id', requireAuth(), async (c) => {
  const auth = c.get('auth')!;
  const grantId = c.req.param('id');

  const row = await fetchSingleGrant(c.env.DB, grantId);
  if (!row) {
    throw new AppError(404, 'GRANT_NOT_FOUND', '资源发放记录不存在');
  }

  if (row.recipient_id !== auth.userId) {
    const live = await verifyLiveUser(c);
    if (!hasPermission(live.role, live.permissions, PERM.RESOURCE_MANAGE)) {
      throw new AppError(403, 'FORBIDDEN', '无权查看他人的资源发放记录');
    }
  }

  return ok(c, formatGrantRow(row));
});

/**
 * Register a new resource distribution (decoupled from tasks, optionally links 0..N tasks).
 */
resourcesRoutes.post(
  '/grants',
  requireAuth(),
  requirePermissionLive(PERM.RESOURCE_MANAGE),
  async (c) => {
    const body = await parseJsonBody(c, createGrantSchema);
    const auth = c.get('auth')!;

    await validateRecipient(c.env.DB, body.recipient_id);
    const taskIds = await validateTaskIds(c.env.DB, body.task_ids);

    const now = Date.now();
    const grantId = generateUlid(now);
    const grantedAt = body.granted_at ?? now;

    if (body.expires_at !== null && body.expires_at <= grantedAt) {
      throw new AppError(400, 'VALIDATION_ERROR', '到期时间 expires_at 必须晚于发放时间 granted_at');
    }

    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO resource_grants
          (id, title, spec, recipient_id, granted_by, status, granted_at, expires_at, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        grantId,
        body.title,
        body.spec,
        body.recipient_id,
        auth.userId,
        body.status,
        grantedAt,
        body.expires_at,
        body.note,
        now,
        now,
      ),
    ];

    if (taskIds.length > 0) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT OR IGNORE INTO resource_grant_tasks (grant_id, task_id)
           SELECT ?, value FROM json_each(?)`,
        ).bind(grantId, JSON.stringify(taskIds)),
      );
    }

    stmts.push(
      prepareAuditStatement(
        c.env.DB,
        {
          actorId: auth.userId,
          action: 'resource.grant_create',
          targetType: 'resource_grant',
          targetId: grantId,
          detail: {
            title: body.title,
            recipient_id: body.recipient_id,
            task_count: taskIds.length,
          },
        },
        now,
      ),
    );

    await c.env.DB.batch(stmts);

    const created = await fetchSingleGrant(c.env.DB, grantId);
    return ok(c, created ? formatGrantRow(created) : { id: grantId }, 201);
  },
);

/**
 * Update a resource distribution record or its linked tasks.
 */
resourcesRoutes.patch(
  '/grants/:id',
  requireAuth(),
  requirePermissionLive(PERM.RESOURCE_MANAGE),
  async (c) => {
    const grantId = c.req.param('id');
    const body = await parseJsonBody(c, updateGrantSchema);
    const auth = c.get('auth')!;

    if (
      body.title === undefined &&
      body.spec === undefined &&
      body.recipient_id === undefined &&
      body.status === undefined &&
      body.granted_at === undefined &&
      body.expires_at === undefined &&
      body.note === undefined &&
      body.task_ids === undefined
    ) {
      throw new AppError(400, 'VALIDATION_ERROR', '请至少提供一个需要更新的字段');
    }

    const existing = await c.env.DB.prepare(
      `SELECT id, title, spec, recipient_id, status, granted_at, expires_at, note
       FROM resource_grants WHERE id = ?`,
    )
      .bind(grantId)
      .first<{
        id: string;
        title: string;
        spec: string | null;
        recipient_id: string;
        status: GrantStatus;
        granted_at: number;
        expires_at: number | null;
        note: string | null;
      }>();

    if (!existing) {
      throw new AppError(404, 'GRANT_NOT_FOUND', '资源发放记录不存在');
    }

    if (body.recipient_id !== undefined && body.recipient_id !== existing.recipient_id) {
      await validateRecipient(c.env.DB, body.recipient_id);
    }

    let validatedTaskIds: string[] | undefined;
    if (body.task_ids !== undefined) {
      validatedTaskIds = await validateTaskIds(c.env.DB, body.task_ids);
    }

    const nextGrantedAt = body.granted_at ?? existing.granted_at;
    const nextExpiresAt = body.expires_at !== undefined ? body.expires_at : existing.expires_at;
    if (nextExpiresAt !== null && nextExpiresAt <= nextGrantedAt) {
      throw new AppError(400, 'VALIDATION_ERROR', '到期时间 expires_at 必须晚于发放时间 granted_at');
    }

    const now = Date.now();
    const nextTitle = body.title ?? existing.title;
    const nextSpec = body.spec !== undefined ? body.spec : existing.spec;
    const nextRecipientId = body.recipient_id ?? existing.recipient_id;
    const nextStatus = body.status ?? existing.status;
    const nextNote = body.note !== undefined ? body.note : existing.note;

    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `UPDATE resource_grants
         SET title = ?, spec = ?, recipient_id = ?, status = ?,
             granted_at = ?, expires_at = ?, note = ?, updated_at = ?
         WHERE id = ?`,
      ).bind(
        nextTitle,
        nextSpec,
        nextRecipientId,
        nextStatus,
        nextGrantedAt,
        nextExpiresAt,
        nextNote,
        now,
        grantId,
      ),
    ];

    if (validatedTaskIds !== undefined) {
      const jsonIds = JSON.stringify(validatedTaskIds);
      stmts.push(
        c.env.DB.prepare(
          `DELETE FROM resource_grant_tasks
           WHERE grant_id = ? AND task_id NOT IN (SELECT value FROM json_each(?))`,
        ).bind(grantId, jsonIds),
      );
      if (validatedTaskIds.length > 0) {
        stmts.push(
          c.env.DB.prepare(
            `INSERT OR IGNORE INTO resource_grant_tasks (grant_id, task_id)
             SELECT ?, value FROM json_each(?)`,
          ).bind(grantId, jsonIds),
        );
      }
    }

    stmts.push(
      prepareAuditStatement(
        c.env.DB,
        {
          actorId: auth.userId,
          action: 'resource.grant_update',
          targetType: 'resource_grant',
          targetId: grantId,
          detail: {
            status: nextStatus,
            tasks_updated: validatedTaskIds !== undefined,
          },
        },
        now,
      ),
    );

    await c.env.DB.batch(stmts);

    const updated = await fetchSingleGrant(c.env.DB, grantId);
    return ok(c, updated ? formatGrantRow(updated) : { id: grantId });
  },
);

/**
 * Delete a resource distribution record.
 */
resourcesRoutes.delete(
  '/grants/:id',
  requireAuth(),
  requirePermissionLive(PERM.RESOURCE_MANAGE),
  async (c) => {
    const grantId = c.req.param('id');
    const auth = c.get('auth')!;

    const existing = await c.env.DB.prepare(`SELECT id, title FROM resource_grants WHERE id = ?`)
      .bind(grantId)
      .first<{ id: string; title: string }>();

    if (!existing) {
      throw new AppError(404, 'GRANT_NOT_FOUND', '资源发放记录不存在');
    }

    const now = Date.now();
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM resource_grants WHERE id = ?`).bind(grantId),
      prepareAuditStatement(
        c.env.DB,
        {
          actorId: auth.userId,
          action: 'resource.grant_delete',
          targetType: 'resource_grant',
          targetId: grantId,
          detail: { title: existing.title },
        },
        now,
      ),
    ]);

    return ok(c, { deleted: true, id: grantId });
  },
);
