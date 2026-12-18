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

export const tasksRoutes = new Hono<AppHonoEnv>();

type TaskStatus = 'recruiting' | 'assigned' | 'completed';

interface UserBrief {
  id: string;
  username: string;
  display_name: string;
}

interface TaskListDbRow {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  due_at: number | null;
  completed_at: number | null;
  created_by: string;
  creator_username: string;
  creator_display_name: string;
  created_at: number;
  updated_at: number;
  assignees_json: string;
}

interface LinkedGrantRow {
  id: string;
  title: string;
  spec: string | null;
  recipient_id: string;
  recipient_username: string;
  recipient_display_name: string;
  status: 'active' | 'expired' | 'revoked';
  granted_at: number;
  expires_at: number | null;
}

const taskStatusSchema = v.picklist(['recruiting', 'assigned', 'completed'] as const);

const createTaskSchema = v.object({
  title: v.pipe(v.string(), v.trim(), v.minLength(1, '任务标题不能为空'), v.maxLength(200)),
  description: v.optional(v.pipe(v.string(), v.maxLength(20000)), ''),
  due_at: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0))), null),
  assignee_ids: v.optional(v.array(v.pipe(v.string(), v.trim(), v.minLength(1))), []),
  status: v.optional(taskStatusSchema),
});

const updateTaskSchema = v.object({
  title: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1, '任务标题不能为空'), v.maxLength(200))),
  description: v.optional(v.pipe(v.string(), v.maxLength(20000))),
  due_at: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0)))),
  assignee_ids: v.optional(v.array(v.pipe(v.string(), v.trim(), v.minLength(1)))),
  status: v.optional(taskStatusSchema),
});

function parseAssigneesJson(raw: string): UserBrief[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as UserBrief[]) : [];
  } catch {
    return [];
  }
}

function formatTaskRow(row: TaskListDbRow) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    due_at: row.due_at,
    completed_at: row.completed_at,
    created_by: {
      id: row.created_by,
      username: row.creator_username,
      display_name: row.creator_display_name,
    },
    assignees: parseAssigneesJson(row.assignees_json),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function validateActiveUsers(db: D1Database, userIds: string[]): Promise<string[]> {
  const unique = Array.from(new Set(userIds));
  if (unique.length === 0) return [];
  if (unique.length > 100) {
    throw new AppError(400, 'TOO_MANY_ASSIGNEES', '单次最多指派 100 名用户');
  }

  const res = await db
    .prepare(
      `SELECT u.id FROM json_each(?) AS j
       JOIN users AS u ON u.id = j.value AND u.status = 'active'`,
    )
    .bind(JSON.stringify(unique))
    .all<{ id: string }>();

  const validIds = new Set((res.results ?? []).map((r) => r.id));
  const invalid = unique.filter((id) => !validIds.has(id));
  if (invalid.length > 0) {
    throw new AppError(400, 'INVALID_ASSIGNEES', '包含不存在或已被禁用的用户 ID', { invalid_ids: invalid });
  }
  return unique;
}

const TASK_SELECT_SQL = `
  SELECT
    t.id, t.title, t.description, t.status,
    t.due_at, t.completed_at, t.created_by,
    cu.username AS creator_username,
    cu.display_name AS creator_display_name,
    t.created_at, t.updated_at,
    COALESCE(
      (SELECT json_group_array(
         json_object('id', au.id, 'username', au.username, 'display_name', au.display_name)
       )
       FROM task_participants tp
       JOIN users au ON au.id = tp.user_id
       WHERE tp.task_id = t.id),
      '[]'
    ) AS assignees_json
  FROM tasks t
  JOIN users cu ON cu.id = t.created_by
`;

async function fetchSingleTask(db: D1Database, taskId: string): Promise<TaskListDbRow | null> {
  return db
    .prepare(`${TASK_SELECT_SQL} WHERE t.id = ?`)
    .bind(taskId)
    .first<TaskListDbRow>();
}

/**
 * List distinct task publishers for task board filter dropdown (accessible to any logged-in user).
 */
tasksRoutes.get('/publishers', requireAuth(), async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT DISTINCT u.id, u.username, u.display_name
     FROM tasks t
     JOIN users u ON u.id = t.created_by
     ORDER BY u.display_name ASC, u.id ASC`,
  ).all<UserBrief>();

  return ok(c, res.results ?? []);
});

/**
 * List tasks (cursor-paginated, single RTT JSON aggregation).
 * - scope=board (default): active on-board tasks ('recruiting' | 'assigned'), uses partial index idx_tasks_active_board.
 * - scope=mine: tasks assigned to current user (INCLUDES user's own 'completed' tasks), driven by idx_tp_user.
 * - scope=all: all tasks including 'completed' (requires live admin or task:manage permission).
 * Supports filtering by status, created_by (publisher), assignee_id, and keyword q.
 */
tasksRoutes.get('/', requireAuth(), async (c) => {
  const auth = c.get('auth')!;
  const scope = (c.req.query('scope')?.trim() || 'board') as 'board' | 'mine' | 'all';
  if (scope !== 'board' && scope !== 'mine' && scope !== 'all') {
    throw new AppError(400, 'VALIDATION_ERROR', 'scope 参数仅支持 board / mine / all');
  }

  const statusFilter = c.req.query('status')?.trim();
  if (
    statusFilter &&
    statusFilter !== 'recruiting' &&
    statusFilter !== 'assigned' &&
    statusFilter !== 'completed'
  ) {
    throw new AppError(400, 'VALIDATION_ERROR', 'status 参数仅支持 recruiting / assigned / completed');
  }

  const createdByFilter = c.req.query('created_by')?.trim() || null;
  const assigneeFilter = c.req.query('assignee_id')?.trim() || null;
  const q = c.req.query('q')?.trim() || '';
  const limit = parseLimit(c.req.query('limit'), 20, 100);
  const cursorRaw = c.req.query('cursor');

  if (scope === 'all') {
    const live = await verifyLiveUser(c);
    if (!hasPermission(live.role, live.permissions, PERM.TASK_MANAGE)) {
      throw new AppError(403, 'FORBIDDEN', '仅管理员或拥有任务管理权限的用户可查看全局历史任务');
    }
  } else if (scope === 'board' && statusFilter === 'completed') {
    throw new AppError(
      403,
      'FORBIDDEN',
      '已完成任务已从任务面板下架，请使用 scope=mine 查看本人已完成任务，或由管理员使用 scope=all 查看',
    );
  }

  const conditions: string[] = [];
  const bindings: unknown[] = [];

  if (scope === 'board') {
    if (statusFilter) {
      conditions.push(`t.status = ?`);
      bindings.push(statusFilter);
    } else {
      conditions.push(`t.status IN ('recruiting', 'assigned')`);
    }
  } else if (scope === 'mine') {
    conditions.push(`EXISTS (SELECT 1 FROM task_participants tp_me WHERE tp_me.task_id = t.id AND tp_me.user_id = ?)`);
    bindings.push(auth.userId);
    if (statusFilter) {
      conditions.push(`t.status = ?`);
      bindings.push(statusFilter);
    }
  } else {
    if (statusFilter) {
      conditions.push(`t.status = ?`);
      bindings.push(statusFilter);
    }
  }

  if (createdByFilter) {
    conditions.push(`t.created_by = ?`);
    bindings.push(createdByFilter);
  }

  if (assigneeFilter && scope !== 'mine') {
    conditions.push(`EXISTS (SELECT 1 FROM task_participants tp_f WHERE tp_f.task_id = t.id AND tp_f.user_id = ?)`);
    bindings.push(assigneeFilter);
  }

  if (q) {
    const like = `%${q}%`;
    conditions.push(`(t.title LIKE ? OR t.description LIKE ?)`);
    bindings.push(like, like);
  }

  if (cursorRaw) {
    const cursor = decodeCursor(cursorRaw);
    conditions.push(`(t.created_at < ? OR (t.created_at = ? AND t.id < ?))`);
    bindings.push(cursor.ts, cursor.ts, cursor.id);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    ${TASK_SELECT_SQL}
    ${whereClause}
    ORDER BY t.created_at DESC, t.id DESC
    LIMIT ?
  `;
  bindings.push(limit + 1);

  const res = await c.env.DB.prepare(sql)
    .bind(...bindings)
    .all<TaskListDbRow>();

  const rows = res.results ?? [];
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? encodeCursor(last.created_at, last.id) : null;

  return ok(
    c,
    pageRows.map(formatTaskRow),
    200,
    { scope, has_more: hasMore, next_cursor: nextCursor },
  );
});

/**
 * Get single task details (with assignees + visible linked resource grants in 1 batch RTT).
 * Completed tasks are visible to: admin, task:manage users, OR participants assigned to the task.
 */
tasksRoutes.get('/:id', requireAuth(), async (c) => {
  const auth = c.get('auth')!;
  const taskId = c.req.param('id');

  const [taskRes, grantsRes] = await c.env.DB.batch([
    c.env.DB.prepare(`${TASK_SELECT_SQL} WHERE t.id = ?`).bind(taskId),
    c.env.DB.prepare(
      `SELECT rg.id, rg.title, rg.spec, rg.recipient_id,
              ru.username AS recipient_username, ru.display_name AS recipient_display_name,
              rg.status, rg.granted_at, rg.expires_at
       FROM resource_grant_tasks rgt
       JOIN resource_grants rg ON rg.id = rgt.grant_id
       JOIN users ru ON ru.id = rg.recipient_id
       WHERE rgt.task_id = ?
       ORDER BY rg.created_at DESC`,
    ).bind(taskId),
  ]);

  const taskRow = (taskRes?.results?.[0] as TaskListDbRow | undefined) ?? null;
  if (!taskRow) {
    throw new AppError(404, 'TASK_NOT_FOUND', '任务不存在');
  }

  const formatted = formatTaskRow(taskRow);
  const isParticipant = formatted.assignees.some((u) => u.id === auth.userId);

  let canManageTasks = false;
  let canManageResources = false;
  if (auth.role === 'admin' || auth.permissions !== 0 || taskRow.status === 'completed') {
    const live = await verifyLiveUser(c);
    canManageTasks = hasPermission(live.role, live.permissions, PERM.TASK_MANAGE);
    canManageResources = hasPermission(live.role, live.permissions, PERM.RESOURCE_MANAGE);
  }

  if (taskRow.status === 'completed' && !canManageTasks && !isParticipant) {
    throw new AppError(
      403,
      'FORBIDDEN',
      '该已完成任务已从公共面板下架，仅管理员、任务授权用户或参与人本人可查看',
    );
  }

  const now = Date.now();
  const allLinkedGrants = (grantsRes?.results ?? []) as LinkedGrantRow[];
  const visibleGrants = allLinkedGrants
    .filter((g) => canManageResources || canManageTasks || g.recipient_id === auth.userId)
    .map((g) => ({
      id: g.id,
      title: g.title,
      spec: g.spec,
      recipient: {
        id: g.recipient_id,
        username: g.recipient_username,
        display_name: g.recipient_display_name,
      },
      status: g.status === 'active' && g.expires_at !== null && g.expires_at <= now ? 'expired' : g.status,
      granted_at: g.granted_at,
      expires_at: g.expires_at,
    }));

  return ok(c, {
    ...formatted,
    linked_resource_grants: visibleGrants,
  });
});

/**
 * Create a task (admin or task:manage).
 * Default status: 'recruiting' if assignee_ids is empty, 'assigned' if >= 1 assignee.
 */
tasksRoutes.post('/', requireAuth(), requirePermissionLive(PERM.TASK_MANAGE), async (c) => {
  const body = await parseJsonBody(c, createTaskSchema);
  const auth = c.get('auth')!;
  const assigneeIds = await validateActiveUsers(c.env.DB, body.assignee_ids);

  const now = Date.now();
  const taskId = generateUlid(now);
  const resolvedStatus: TaskStatus =
    body.status ?? (assigneeIds.length > 0 ? 'assigned' : 'recruiting');
  const completedAt = resolvedStatus === 'completed' ? now : null;

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO tasks
        (id, title, description, status, due_at, completed_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      taskId,
      body.title,
      body.description,
      resolvedStatus,
      body.due_at,
      completedAt,
      auth.userId,
      now,
      now,
    ),
  ];

  if (assigneeIds.length > 0) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO task_participants (task_id, user_id, assigned_by, assigned_at)
         SELECT ?, value, ?, ? FROM json_each(?)`,
      ).bind(taskId, auth.userId, now, JSON.stringify(assigneeIds)),
    );
  }

  stmts.push(
    prepareAuditStatement(
      c.env.DB,
      {
        actorId: auth.userId,
        action: 'task.create',
        targetType: 'task',
        targetId: taskId,
        detail: { title: body.title, status: resolvedStatus, assignee_count: assigneeIds.length },
      },
      now,
    ),
  );

  await c.env.DB.batch(stmts);

  const created = await fetchSingleTask(c.env.DB, taskId);
  return ok(c, created ? formatTaskRow(created) : { id: taskId }, 201);
});

/**
 * Update task fields, assignees, or status (admin or task:manage).
 */
tasksRoutes.patch('/:id', requireAuth(), requirePermissionLive(PERM.TASK_MANAGE), async (c) => {
  const taskId = c.req.param('id');
  const body = await parseJsonBody(c, updateTaskSchema);
  const auth = c.get('auth')!;

  if (
    body.title === undefined &&
    body.description === undefined &&
    body.due_at === undefined &&
    body.assignee_ids === undefined &&
    body.status === undefined
  ) {
    throw new AppError(400, 'VALIDATION_ERROR', '请至少提供一个需要更新的字段');
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, title, description, status, due_at, completed_at
     FROM tasks WHERE id = ?`,
  )
    .bind(taskId)
    .first<{
      id: string;
      title: string;
      description: string;
      status: TaskStatus;
      due_at: number | null;
      completed_at: number | null;
    }>();

  if (!existing) {
    throw new AppError(404, 'TASK_NOT_FOUND', '任务不存在');
  }

  let validatedAssignees: string[] | undefined;
  if (body.assignee_ids !== undefined) {
    validatedAssignees = await validateActiveUsers(c.env.DB, body.assignee_ids);
  }

  const now = Date.now();
  let nextStatus: TaskStatus = existing.status;
  if (body.status !== undefined) {
    nextStatus = body.status;
  } else if (validatedAssignees !== undefined && existing.status !== 'completed') {
    nextStatus = validatedAssignees.length > 0 ? 'assigned' : 'recruiting';
  }

  let nextCompletedAt = existing.completed_at;
  if (nextStatus === 'completed' && existing.status !== 'completed') {
    nextCompletedAt = now;
  } else if (nextStatus !== 'completed') {
    nextCompletedAt = null;
  }

  const nextTitle = body.title ?? existing.title;
  const nextDescription = body.description ?? existing.description;
  const nextDueAt = body.due_at !== undefined ? body.due_at : existing.due_at;

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE tasks
       SET title = ?, description = ?, status = ?, due_at = ?, completed_at = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(
      nextTitle,
      nextDescription,
      nextStatus,
      nextDueAt,
      nextCompletedAt,
      now,
      taskId,
    ),
  ];

  if (validatedAssignees !== undefined) {
    const jsonIds = JSON.stringify(validatedAssignees);
    stmts.push(
      c.env.DB.prepare(
        `DELETE FROM task_participants
         WHERE task_id = ? AND user_id NOT IN (SELECT value FROM json_each(?))`,
      ).bind(taskId, jsonIds),
    );
    if (validatedAssignees.length > 0) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT OR IGNORE INTO task_participants (task_id, user_id, assigned_by, assigned_at)
           SELECT ?, value, ?, ? FROM json_each(?)`,
        ).bind(taskId, auth.userId, now, jsonIds),
      );
    }
  }

  stmts.push(
    prepareAuditStatement(
      c.env.DB,
      {
        actorId: auth.userId,
        action: nextStatus === 'completed' && existing.status !== 'completed' ? 'task.complete' : 'task.update',
        targetType: 'task',
        targetId: taskId,
        detail: {
          status: nextStatus,
          assignees_updated: validatedAssignees !== undefined,
        },
      },
      now,
    ),
  );

  await c.env.DB.batch(stmts);

  const updated = await fetchSingleTask(c.env.DB, taskId);
  return ok(c, updated ? formatTaskRow(updated) : { id: taskId });
});

/**
 * Permanently delete a task (admin or task:manage).
 * Associated resource grants are preserved; only bridge rows in resource_grant_tasks cascade-delete.
 */
tasksRoutes.delete('/:id', requireAuth(), requirePermissionLive(PERM.TASK_MANAGE), async (c) => {
  const taskId = c.req.param('id');
  const auth = c.get('auth')!;

  const existing = await c.env.DB.prepare(`SELECT id, title FROM tasks WHERE id = ?`)
    .bind(taskId)
    .first<{ id: string; title: string }>();

  if (!existing) {
    throw new AppError(404, 'TASK_NOT_FOUND', '任务不存在');
  }

  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM tasks WHERE id = ?`).bind(taskId),
    prepareAuditStatement(
      c.env.DB,
      {
        actorId: auth.userId,
        action: 'task.delete',
        targetType: 'task',
        targetId: taskId,
        detail: { title: existing.title },
      },
      now,
    ),
  ]);

  return ok(c, { deleted: true, id: taskId });
});
