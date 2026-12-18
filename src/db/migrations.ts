import { PERM } from '../types/permissions';
import { hashPassword, randomToken } from '../utils/crypto';

export const BUILTIN_ADMIN_ID = 'admin_builtin';

export const DEFAULT_SITE_CONFIG = {
  site_name: '101taskmgr',
  site_subtitle: '工作室任务协作与资源分发台账',
  logo_url: '',
  announcement: '',
  canonical_url: '',
  theme_color: '#F26BAA',
};

export const DEFAULT_OIDC_CONFIG = {
  enabled: false,
  mode: 'backend_proxy' as const,
  issuer_url: '',
  client_id: '',
  scopes: 'openid profile email',
  button_label: '使用 Keycloak 登录',
  authorization_endpoint: '',
  token_endpoint: '',
  jwks_json: '',
};

interface MigrationStep {
  version: number;
  name: string;
  buildStatements: (db: D1Database, now: number) => Promise<D1PreparedStatement[]>;
}

const MIGRATIONS: readonly MigrationStep[] = [
  {
    version: 1,
    name: '0001_initial_schema',
    buildStatements: async (db, now) => {
      const initialAdminHash = await hashPassword('admin');
      const generatedJwtSecret = randomToken(32);

      const ddl: string[] = [
        `CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at INTEGER NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS system_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS system_secrets (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
          username TEXT NOT NULL,
          display_name TEXT NOT NULL,
          email TEXT,
          keycloak_sub TEXT UNIQUE,
          permissions INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
          last_login_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_admin_username
          ON users(username) WHERE role = 'admin'`,
        `CREATE INDEX IF NOT EXISTS idx_users_role_status
          ON users(role, status)`,
        `CREATE TABLE IF NOT EXISTS admin_credentials (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          password_hash TEXT NOT NULL,
          must_change_credentials INTEGER NOT NULL DEFAULT 1 CHECK (must_change_credentials IN (0, 1)),
          updated_at INTEGER NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)`,
        `CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'recruiting' CHECK (status IN ('recruiting', 'assigned', 'completed')),
          due_at INTEGER,
          completed_at INTEGER,
          created_by TEXT NOT NULL REFERENCES users(id),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_tasks_active_board
          ON tasks(created_at DESC, id DESC)
          WHERE status IN ('recruiting', 'assigned')`,
        `CREATE INDEX IF NOT EXISTS idx_tasks_status_cursor
          ON tasks(status, created_at DESC, id DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_tasks_creator_cursor
          ON tasks(created_by, created_at DESC, id DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_tasks_all_cursor
          ON tasks(created_at DESC, id DESC)`,
        `CREATE TABLE IF NOT EXISTS task_participants (
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          assigned_by TEXT NOT NULL REFERENCES users(id),
          assigned_at INTEGER NOT NULL,
          PRIMARY KEY (task_id, user_id)
        ) WITHOUT ROWID`,
        `CREATE INDEX IF NOT EXISTS idx_tp_user ON task_participants(user_id, task_id)`,
        `CREATE TABLE IF NOT EXISTS resource_grants (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          spec TEXT,
          recipient_id TEXT NOT NULL REFERENCES users(id),
          granted_by TEXT NOT NULL REFERENCES users(id),
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
          granted_at INTEGER NOT NULL,
          expires_at INTEGER,
          note TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_rg_all_cursor
          ON resource_grants(created_at DESC, id DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_rg_recipient_cursor
          ON resource_grants(recipient_id, created_at DESC, id DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_rg_status_cursor
          ON resource_grants(status, created_at DESC, id DESC)`,
        `CREATE TABLE IF NOT EXISTS resource_grant_tasks (
          grant_id TEXT NOT NULL REFERENCES resource_grants(id) ON DELETE CASCADE,
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          PRIMARY KEY (grant_id, task_id)
        ) WITHOUT ROWID`,
        `CREATE INDEX IF NOT EXISTS idx_rgt_task ON resource_grant_tasks(task_id, grant_id)`,
        `CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY,
          actor_id TEXT NOT NULL REFERENCES users(id),
          action TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          detail_json TEXT,
          created_at INTEGER NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC)`,
      ];

      const stmts: D1PreparedStatement[] = ddl.map((sql) => db.prepare(sql));

      // Seed default site & OIDC config (INSERT OR IGNORE guarantees concurrency safety)
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)`,
          )
          .bind('site_config', JSON.stringify(DEFAULT_SITE_CONFIG), now),
        db
          .prepare(
            `INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)`,
          )
          .bind('oidc_config', JSON.stringify(DEFAULT_OIDC_CONFIG), now),
        db
          .prepare(
            `INSERT OR IGNORE INTO system_secrets (key, value, updated_at) VALUES (?, ?, ?)`,
          )
          .bind('jwt_signing_key', generatedJwtSecret, now),
        db
          .prepare(
            `INSERT OR IGNORE INTO users
              (id, role, username, display_name, email, keycloak_sub, permissions, status, created_at, updated_at)
             VALUES (?, 'admin', 'admin', '系统管理员', NULL, NULL, ?, 'active', ?, ?)`,
          )
          .bind(BUILTIN_ADMIN_ID, PERM.TASK_MANAGE | PERM.RESOURCE_MANAGE, now, now),
        db
          .prepare(
            `INSERT OR IGNORE INTO admin_credentials
              (user_id, password_hash, must_change_credentials, updated_at)
             VALUES (?, ?, 1, ?)`,
          )
          .bind(BUILTIN_ADMIN_ID, initialAdminHash, now),
      );

      return stmts;
    },
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

// Per-isolate memoization keyed by D1Database instance so warm requests pay 0 D1 reads
const readyMap = new WeakMap<D1Database, Promise<void>>();

async function getCurrentSchemaVersion(db: D1Database): Promise<number> {
  try {
    const row = await db
      .prepare('SELECT MAX(version) AS version FROM schema_migrations')
      .first<{ version: number | null }>();
    return row?.version ?? 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('no such table')) {
      return 0;
    }
    throw err;
  }
}

async function runMigrations(db: D1Database): Promise<void> {
  let currentVersion = await getCurrentSchemaVersion(db);
  if (currentVersion >= LATEST_SCHEMA_VERSION) {
    return;
  }

  for (const step of MIGRATIONS) {
    if (step.version <= currentVersion) continue;
    const now = Date.now();
    const stmts = await step.buildStatements(db, now);
    stmts.push(
      db
        .prepare(
          `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`,
        )
        .bind(step.version, step.name, now),
    );

    try {
      await db.batch(stmts);
      currentVersion = step.version;
    } catch (err) {
      // Concurrency recovery: another edge isolate may have committed this version first
      const latestAfterRace = await getCurrentSchemaVersion(db);
      if (latestAfterRace >= step.version) {
        currentVersion = latestAfterRace;
        continue;
      }
      throw err;
    }
  }
}

export function ensureDatabaseReady(db: D1Database): Promise<void> {
  const existing = readyMap.get(db);
  if (existing) {
    return existing;
  }

  const promise = runMigrations(db).catch((err) => {
    readyMap.delete(db);
    throw err;
  });
  readyMap.set(db, promise);
  return promise;
}
