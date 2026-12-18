import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { ensureDatabaseReady } from './db/migrations';
import { requireAdminLive, requireAuth } from './middleware/auth';
import { bodySizeGuard, bootstrapDatabase } from './middleware/bootstrap';
import { authRoutes } from './modules/auth/routes';
import { configRoutes } from './modules/config/routes';
import { resourcesRoutes } from './modules/resources/routes';
import { tasksRoutes } from './modules/tasks/routes';
import { usersRoutes } from './modules/users/routes';
import { type AppHonoEnv, type Env, isProductionEnv } from './types/env';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  fail,
  ok,
  parseLimit,
} from './utils/http';

export function createApp() {
  const app = new Hono<AppHonoEnv>();

  app.use(
    '/api/*',
    cors({
      origin: (origin) => origin || '*',
      credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      maxAge: 86400,
    }),
  );

  app.use('/api/*', bodySizeGuard);
  app.use('/api/*', bootstrapDatabase);

  app.get('/api/health', (c) => {
    return ok(c, {
      status: 'ok',
      env_mode: isProductionEnv(c.env) ? 'production' : 'preview',
      timestamp: Date.now(),
    });
  });

  // Mount business routes
  app.route('/api', configRoutes);
  app.route('/api/auth', authRoutes);
  app.route('/api/users', usersRoutes);
  app.route('/api/tasks', tasksRoutes);
  app.route('/api/resources', resourcesRoutes);

  // Admin-only lightweight audit log viewer
  app.get('/api/admin/audit-logs', requireAuth(), requireAdminLive, async (c) => {
    const limit = parseLimit(c.req.query('limit'), 30, 100);
    const cursorRaw = c.req.query('cursor');
    const actionFilter = c.req.query('action')?.trim() || null;

    const conditions: string[] = [];
    const bindings: unknown[] = [];

    if (actionFilter) {
      conditions.push(`a.action = ?`);
      bindings.push(actionFilter);
    }
    if (cursorRaw) {
      const cursor = decodeCursor(cursorRaw);
      conditions.push(`(a.created_at < ? OR (a.created_at = ? AND a.id < ?))`);
      bindings.push(cursor.ts, cursor.ts, cursor.id);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await c.env.DB.prepare(
      `SELECT a.id, a.actor_id, u.username AS actor_username, u.display_name AS actor_display_name,
              a.action, a.target_type, a.target_id, a.detail_json, a.created_at
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       ${whereClause}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT ?`,
    )
      .bind(...bindings, limit + 1)
      .all<{
        id: string;
        actor_id: string;
        actor_username: string | null;
        actor_display_name: string | null;
        action: string;
        target_type: string;
        target_id: string;
        detail_json: string | null;
        created_at: number;
      }>();

    const rows = res.results ?? [];
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && last ? encodeCursor(last.created_at, last.id) : null;

    return ok(
      c,
      pageRows.map((r) => ({
        id: r.id,
        actor: {
          id: r.actor_id,
          username: r.actor_username,
          display_name: r.actor_display_name,
        },
        action: r.action,
        target_type: r.target_type,
        target_id: r.target_id,
        detail: r.detail_json ? (JSON.parse(r.detail_json) as Record<string, unknown>) : null,
        created_at: r.created_at,
      })),
      200,
      { has_more: hasMore, next_cursor: nextCursor },
    );
  });

  app.notFound((c) => fail(c, 404, 'NOT_FOUND', `接口路径不存在: ${c.req.path}`));

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return fail(c, err.status, err.code, err.message, err.details);
    }
    console.error('[Unhandled Worker Error]', err);
    const detail = !isProductionEnv(c.env) && err instanceof Error ? err.message : undefined;
    return fail(c, 500, 'INTERNAL_ERROR', '服务器内部错误，请稍后重试', detail);
  });

  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        await ensureDatabaseReady(env.DB);
        const now = Date.now();
        await env.DB.batch([
          env.DB.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).bind(now),
          env.DB.prepare(
            `UPDATE resource_grants
             SET status = 'expired', updated_at = ?
             WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?`,
          ).bind(now, now),
        ]);
      })(),
    );
  },
};
