import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import * as v from 'valibot';
import { prepareAuditStatement } from '../../db/audit';
import { getRuntimeConfig } from '../../db/configStore';
import { BUILTIN_ADMIN_ID } from '../../db/migrations';
import {
  ACCESS_COOKIE_NAME,
  OIDC_STATE_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  requireAuth,
} from '../../middleware/auth';
import { type AppHonoEnv, isProductionEnv } from '../../types/env';
import { decodePermissions } from '../../types/permissions';
import {
  hashPassword,
  randomToken,
  sha256Hex,
  signAccessJwt,
  signStatePayload,
  verifyPassword,
  verifyStatePayload,
} from '../../utils/crypto';
import { AppError, ok, parseJsonBody } from '../../utils/http';
import { generateUlid } from '../../utils/id';
import {
  buildPkceChallenge,
  exchangeCodeForTokens,
  fetchOidcDiscovery,
  parseJwksJson,
  verifyOidcIdToken,
  verifyOidcIdTokenWithKeys,
  type VerifiedIdTokenClaims,
} from '../../utils/oidc';
import { buildOidcRedirectUri } from '../config/routes';

export const authRoutes = new Hono<AppHonoEnv>();

const ACCESS_TOKEN_TTL_SEC = 15 * 60;          // 15 minutes
const SETUP_TOKEN_TTL_SEC = 10 * 60;           // 10 minutes
const REFRESH_TOKEN_TTL_SEC = 14 * 24 * 3600;  // 14 days
const OIDC_STATE_TTL_SEC = 5 * 60;             // 5 minutes
const OIDC_PKCE_NONCE_COOKIE_NAME = 'oidc_pkce_nonce';

interface UserRow {
  id: string;
  role: 'admin' | 'user';
  username: string;
  display_name: string;
  email: string | null;
  permissions: number;
  status: 'active' | 'disabled';
}

interface OidcStateCookiePayload {
  state: string;
  nonce: string;
  code_verifier: string;
  redirect_to: string;
  exp: number;
}

interface OidcPkceNonceCookiePayload {
  nonce: string;
  exp: number;
}

const pkceExchangeSchema = v.object({
  id_token: v.pipe(v.string(), v.trim(), v.minLength(10, '缺少有效的 id_token'), v.maxLength(16384)),
});

async function completeOidcUserLogin(
  c: Context<AppHonoEnv>,
  claims: VerifiedIdTokenClaims,
  jwtKey: CryptoKey,
) {
  const now = Date.now();
  const newUserId = generateUlid(now);
  const username = claims.preferred_username?.trim() || claims.email?.trim() || claims.sub;
  const displayName = claims.name?.trim() || username;
  const email = claims.email?.trim() || null;

  const userRow = await c.env.DB.prepare(
    `INSERT INTO users
      (id, role, username, display_name, email, keycloak_sub, permissions, status, last_login_at, created_at, updated_at)
     VALUES (?, 'user', ?, ?, ?, ?, 0, 'active', ?, ?, ?)
     ON CONFLICT(keycloak_sub) DO UPDATE SET
      username = excluded.username,
      display_name = excluded.display_name,
      email = excluded.email,
      last_login_at = excluded.last_login_at,
      updated_at = excluded.updated_at
     RETURNING id, role, username, display_name, email, permissions, status`,
  )
    .bind(newUserId, username, displayName, email, claims.sub, now, now, now)
    .first<UserRow>();

  if (!userRow) {
    throw new AppError(500, 'USER_UPSERT_FAILED', '同步 Keycloak 用户信息失败');
  }
  if (userRow.status !== 'active') {
    throw new AppError(403, 'USER_DISABLED', '当前账号已被管理员禁用');
  }

  const rawRefresh = randomToken(32);
  const refreshHash = await sha256Hex(rawRefresh);
  const refreshExpiresAt = now + REFRESH_TOKEN_TTL_SEC * 1000;

  await c.env.DB.prepare(
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
  )
    .bind(refreshHash, userRow.id, refreshExpiresAt, now)
    .run();

  const accessToken = await signAccessJwt(
    {
      sub: userRow.id,
      role: userRow.role,
      perm: userRow.permissions,
    },
    jwtKey,
    ACCESS_TOKEN_TTL_SEC,
  );

  setAuthCookies(c, accessToken, ACCESS_TOKEN_TTL_SEC, rawRefresh);

  return {
    access_token: accessToken,
    expires_in: ACCESS_TOKEN_TTL_SEC,
    user: formatUser(userRow),
  };
}

const adminLoginSchema = v.object({
  username: v.pipe(v.string(), v.trim(), v.minLength(1, '请输入账号'), v.maxLength(100)),
  password: v.pipe(v.string(), v.minLength(1, '请输入密码'), v.maxLength(200)),
});

const setupCredentialsSchema = v.object({
  current_password: v.pipe(v.string(), v.minLength(1, '请输入当前密码'), v.maxLength(200)),
  new_username: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(2, '新账号长度至少 2 个字符'),
    v.maxLength(64, '新账号长度不能超过 64 个字符'),
    v.regex(/^[a-zA-Z0-9._-]+$/, '新账号仅支持字母、数字、点、下划线与连字符'),
  ),
  new_password: v.pipe(v.string(), v.minLength(4, '新密码长度至少 4 个字符'), v.maxLength(200)),
  display_name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
});

function formatUser(row: UserRow) {
  return {
    id: row.id,
    role: row.role,
    username: row.username,
    display_name: row.display_name,
    email: row.email,
    permissions: decodePermissions(row.permissions, row.role),
    status: row.status,
  };
}

function isSecureRequest(c: Context<AppHonoEnv>): boolean {
  return new URL(c.req.url).protocol === 'https:';
}

function setAuthCookies(
  c: Context<AppHonoEnv>,
  accessToken: string,
  accessMaxAge: number,
  refreshToken?: string,
): void {
  const secure = isSecureRequest(c);
  setCookie(c, ACCESS_COOKIE_NAME, accessToken, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/',
    maxAge: accessMaxAge,
  });
  if (refreshToken) {
    setCookie(c, REFRESH_COOKIE_NAME, refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'Lax',
      path: '/api/auth',
      maxAge: REFRESH_TOKEN_TTL_SEC,
    });
  }
}

function clearAuthCookies(c: Context<AppHonoEnv>): void {
  const secure = isSecureRequest(c);
  deleteCookie(c, ACCESS_COOKIE_NAME, { path: '/', secure });
  deleteCookie(c, REFRESH_COOKIE_NAME, { path: '/api/auth', secure });
}

function sanitizeRedirectPath(raw: string | undefined): string {
  if (!raw) return '/';
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    return raw;
  }
  return '/';
}

/**
 * Built-in Admin Login (username + password).
 * In production: enforces credential change if must_change_credentials === 1.
 * In preview: allows direct login with admin/admin without forcing rotation.
 */
authRoutes.post('/admin/login', async (c) => {
  const body = await parseJsonBody(c, adminLoginSchema);
  const runtime = await getRuntimeConfig(c.env);

  const row = await c.env.DB.prepare(
    `SELECT u.id, u.role, u.username, u.display_name, u.email, u.permissions, u.status,
            ac.password_hash, ac.must_change_credentials
     FROM users u
     JOIN admin_credentials ac ON ac.user_id = u.id
     WHERE u.role = 'admin' AND u.username = ?`,
  )
    .bind(body.username)
    .first<
      UserRow & {
        password_hash: string;
        must_change_credentials: number;
      }
    >();

  if (!row) {
    throw new AppError(401, 'INVALID_CREDENTIALS', '管理员账号或密码错误');
  }
  if (row.status !== 'active') {
    throw new AppError(403, 'USER_DISABLED', '账号已被禁用');
  }

  const passwordValid = await verifyPassword(body.password, row.password_hash);
  if (!passwordValid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', '管理员账号或密码错误');
  }

  const requireSetup = isProductionEnv(c.env) && row.must_change_credentials === 1;
  const now = Date.now();

  if (requireSetup) {
    const setupToken = await signAccessJwt(
      {
        sub: row.id,
        role: 'admin',
        perm: 0,
        setup: true,
      },
      runtime.jwtKey,
      SETUP_TOKEN_TTL_SEC,
    );
    setAuthCookies(c, setupToken, SETUP_TOKEN_TTL_SEC);
    return ok(c, {
      require_credential_setup: true,
      access_token: setupToken,
      expires_in: SETUP_TOKEN_TTL_SEC,
      user: formatUser(row),
    });
  }

  const rawRefresh = randomToken(32);
  const refreshHash = await sha256Hex(rawRefresh);
  const refreshExpiresAt = now + REFRESH_TOKEN_TTL_SEC * 1000;

  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`).bind(
      now,
      now,
      row.id,
    ),
    c.env.DB.prepare(
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    ).bind(refreshHash, row.id, refreshExpiresAt, now),
  ]);

  const accessToken = await signAccessJwt(
    {
      sub: row.id,
      role: 'admin',
      perm: row.permissions,
    },
    runtime.jwtKey,
    ACCESS_TOKEN_TTL_SEC,
  );

  setAuthCookies(c, accessToken, ACCESS_TOKEN_TTL_SEC, rawRefresh);

  return ok(c, {
    require_credential_setup: false,
    access_token: accessToken,
    expires_in: ACCESS_TOKEN_TTL_SEC,
    user: formatUser(row),
  });
});

/**
 * Built-in Admin credential setup / rotation.
 * Accessible with either restricted setup_required token or full admin token.
 */
authRoutes.post(
  '/admin/setup-credentials',
  requireAuth({ allowSetupToken: true }),
  async (c) => {
    const auth = c.get('auth')!;
    if (auth.role !== 'admin' || auth.userId !== BUILTIN_ADMIN_ID) {
      throw new AppError(403, 'FORBIDDEN', '仅内置管理员可修改管理员账号密码');
    }

    const body = await parseJsonBody(c, setupCredentialsSchema);
    const prod = isProductionEnv(c.env);

    if (prod) {
      if (body.new_username.toLowerCase() === 'admin') {
        throw new AppError(400, 'WEAK_CREDENTIALS', '生产环境不允许继续使用默认账号名 admin');
      }
      if (body.new_password.toLowerCase() === 'admin') {
        throw new AppError(400, 'WEAK_CREDENTIALS', '生产环境不允许继续使用默认密码 admin');
      }
      if (body.new_password.length < 8) {
        throw new AppError(400, 'WEAK_CREDENTIALS', '生产环境管理员密码长度至少 8 位');
      }
    }

    const existing = await c.env.DB.prepare(
      `SELECT u.id, u.role, u.username, u.display_name, u.email, u.permissions, u.status,
              ac.password_hash
       FROM users u
       JOIN admin_credentials ac ON ac.user_id = u.id
       WHERE u.id = ? AND u.role = 'admin'`,
    )
      .bind(BUILTIN_ADMIN_ID)
      .first<UserRow & { password_hash: string }>();

    if (!existing) {
      throw new AppError(404, 'ADMIN_NOT_FOUND', '未找到内置管理员账号');
    }

    const currentValid = await verifyPassword(body.current_password, existing.password_hash);
    if (!currentValid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', '当前密码不正确');
    }

    const newHash = await hashPassword(body.new_password);
    const nextDisplayName = body.display_name ?? existing.display_name;
    const now = Date.now();
    const rawRefresh = randomToken(32);
    const refreshHash = await sha256Hex(rawRefresh);
    const refreshExpiresAt = now + REFRESH_TOKEN_TTL_SEC * 1000;

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE users SET username = ?, display_name = ?, last_login_at = ?, updated_at = ?
         WHERE id = ?`,
      ).bind(body.new_username, nextDisplayName, now, now, BUILTIN_ADMIN_ID),
      c.env.DB.prepare(
        `UPDATE admin_credentials
         SET password_hash = ?, must_change_credentials = 0, updated_at = ?
         WHERE user_id = ?`,
      ).bind(newHash, now, BUILTIN_ADMIN_ID),
      c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(BUILTIN_ADMIN_ID),
      c.env.DB.prepare(
        `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
      ).bind(refreshHash, BUILTIN_ADMIN_ID, refreshExpiresAt, now),
      prepareAuditStatement(
        c.env.DB,
        {
          actorId: BUILTIN_ADMIN_ID,
          action: 'admin.credentials_updated',
          targetType: 'user',
          targetId: BUILTIN_ADMIN_ID,
          detail: { new_username: body.new_username },
        },
        now,
      ),
    ]);

    const runtime = await getRuntimeConfig(c.env);
    const accessToken = await signAccessJwt(
      {
        sub: BUILTIN_ADMIN_ID,
        role: 'admin',
        perm: existing.permissions,
      },
      runtime.jwtKey,
      ACCESS_TOKEN_TTL_SEC,
    );

    setAuthCookies(c, accessToken, ACCESS_TOKEN_TTL_SEC, rawRefresh);

    return ok(c, {
      require_credential_setup: false,
      access_token: accessToken,
      expires_in: ACCESS_TOKEN_TTL_SEC,
      user: formatUser({
        ...existing,
        username: body.new_username,
        display_name: nextDisplayName,
      }),
    });
  },
);

/**
 * Keycloak OIDC Authorization Code + PKCE login initiation.
 */
authRoutes.get('/oidc/login', async (c) => {
  const runtime = await getRuntimeConfig(c.env);
  const { oidcConfig, siteConfig, jwtKey } = runtime;

  if (!oidcConfig.enabled || !oidcConfig.issuer_url || !oidcConfig.client_id) {
    throw new AppError(400, 'OIDC_NOT_CONFIGURED', '管理员尚未启用或配置 Keycloak OIDC 登录');
  }

  const discovery = await fetchOidcDiscovery(oidcConfig.issuer_url);
  const state = randomToken(16);
  const nonce = randomToken(16);
  const codeVerifier = randomToken(32);
  const codeChallenge = await buildPkceChallenge(codeVerifier);
  const redirectTo = sanitizeRedirectPath(c.req.query('redirect'));
  const redirectUri = buildOidcRedirectUri(c.req.url, siteConfig.canonical_url);

  const statePayload: OidcStateCookiePayload = {
    state,
    nonce,
    code_verifier: codeVerifier,
    redirect_to: redirectTo,
    exp: Math.floor(Date.now() / 1000) + OIDC_STATE_TTL_SEC,
  };

  const signedState = await signStatePayload(
    statePayload as unknown as Record<string, unknown>,
    jwtKey,
  );

  setCookie(c, OIDC_STATE_COOKIE_NAME, signedState, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: 'Lax',
    path: '/api/auth/oidc',
    maxAge: OIDC_STATE_TTL_SEC,
  });

  const authUrl = new URL(discovery.authorization_endpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', oidcConfig.client_id);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', oidcConfig.scopes || 'openid profile email');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return c.redirect(authUrl.toString(), 302);
});

/**
 * Keycloak OIDC Callback.
 */
authRoutes.get('/oidc/callback', async (c) => {
  const oauthError = c.req.query('error');
  if (oauthError) {
    throw new AppError(
      401,
      'OIDC_AUTH_DENIED',
      c.req.query('error_description') || `Keycloak 认证被拒绝: ${oauthError}`,
    );
  }

  const code = c.req.query('code');
  const returnedState = c.req.query('state');
  const rawStateCookie = getCookie(c, OIDC_STATE_COOKIE_NAME);

  // Always clear one-time state cookie immediately
  deleteCookie(c, OIDC_STATE_COOKIE_NAME, {
    path: '/api/auth/oidc',
    secure: isSecureRequest(c),
  });

  if (!code || !returnedState || !rawStateCookie) {
    throw new AppError(400, 'OIDC_INVALID_CALLBACK', '缺少 OIDC 回调参数或状态 Cookie 已失效');
  }

  const runtime = await getRuntimeConfig(c.env);
  const { oidcConfig, oidcClientSecret, siteConfig, jwtKey } = runtime;

  if (!oidcConfig.enabled || !oidcConfig.issuer_url || !oidcConfig.client_id) {
    throw new AppError(400, 'OIDC_NOT_CONFIGURED', 'Keycloak OIDC 登录未启用');
  }

  const statePayload = await verifyStatePayload<OidcStateCookiePayload>(rawStateCookie, jwtKey);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!statePayload || statePayload.exp <= nowSec || statePayload.state !== returnedState) {
    throw new AppError(400, 'OIDC_STATE_MISMATCH', 'OIDC state 校验失败或已过期，请重新发起登录');
  }

  const discovery = await fetchOidcDiscovery(oidcConfig.issuer_url);
  const redirectUri = buildOidcRedirectUri(c.req.url, siteConfig.canonical_url);

  const tokens = await exchangeCodeForTokens({
    tokenEndpoint: discovery.token_endpoint,
    code,
    codeVerifier: statePayload.code_verifier,
    redirectUri,
    clientId: oidcConfig.client_id,
    clientSecret: oidcClientSecret || undefined,
  });

  const claims = await verifyOidcIdToken({
    idToken: tokens.id_token,
    discovery,
    clientId: oidcConfig.client_id,
    expectedNonce: statePayload.nonce,
  });

  const sessionResult = await completeOidcUserLogin(c, claims, jwtKey);

  // If client explicitly requests JSON (e.g., API test), return JSON; otherwise redirect to frontend
  if (c.req.query('format') === 'json') {
    return ok(c, sessionResult);
  }

  return c.redirect(sanitizeRedirectPath(statePayload.redirect_to), 302);
});

/**
 * Frontend PKCE Direct Mode (Step 1):
 * Issues a server-signed one-time nonce HttpOnly cookie and returns public Keycloak endpoints
 * so the browser can perform Authorization Code + PKCE directly (0 Worker outbound requests).
 */
authRoutes.post('/oidc/pkce-start', async (c) => {
  const runtime = await getRuntimeConfig(c.env);
  const { oidcConfig, siteConfig, jwtKey } = runtime;

  if (
    !oidcConfig.enabled ||
    oidcConfig.mode !== 'frontend_pkce' ||
    !oidcConfig.issuer_url ||
    !oidcConfig.client_id ||
    !oidcConfig.authorization_endpoint ||
    !oidcConfig.token_endpoint ||
    !oidcConfig.jwks_json
  ) {
    throw new AppError(400, 'OIDC_PKCE_NOT_CONFIGURED', '前端 PKCE 直连模式未启用或配置不完整');
  }

  const nonce = randomToken(16);
  const payload: OidcPkceNonceCookiePayload = {
    nonce,
    exp: Math.floor(Date.now() / 1000) + OIDC_STATE_TTL_SEC,
  };
  const signedNonce = await signStatePayload(
    payload as unknown as Record<string, unknown>,
    jwtKey,
  );

  setCookie(c, OIDC_PKCE_NONCE_COOKIE_NAME, signedNonce, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: 'Lax',
    path: '/api/auth/oidc',
    maxAge: OIDC_STATE_TTL_SEC,
  });

  return ok(c, {
    nonce,
    authorization_endpoint: oidcConfig.authorization_endpoint,
    token_endpoint: oidcConfig.token_endpoint,
    client_id: oidcConfig.client_id,
    scopes: oidcConfig.scopes || 'openid profile email',
    redirect_uri: buildOidcRedirectUri(c.req.url, siteConfig.canonical_url, 'frontend_pkce'),
  });
});

/**
 * Frontend PKCE Direct Mode (Step 2):
 * Accepts the id_token obtained by the browser from Keycloak, verifies RS256/ES256 signature
 * locally using the D1-stored JWKS public keys + server-issued nonce cookie (0 Worker outbound calls).
 */
authRoutes.post('/oidc/pkce-exchange', async (c) => {
  const rawNonceCookie = getCookie(c, OIDC_PKCE_NONCE_COOKIE_NAME);
  deleteCookie(c, OIDC_PKCE_NONCE_COOKIE_NAME, {
    path: '/api/auth/oidc',
    secure: isSecureRequest(c),
  });

  if (!rawNonceCookie) {
    throw new AppError(400, 'OIDC_NONCE_MISSING', '登录防重放凭证已过期或缺失，请重新发起登录');
  }

  const body = await parseJsonBody(c, pkceExchangeSchema);
  const runtime = await getRuntimeConfig(c.env);
  const { oidcConfig, jwtKey } = runtime;

  if (
    !oidcConfig.enabled ||
    oidcConfig.mode !== 'frontend_pkce' ||
    !oidcConfig.issuer_url ||
    !oidcConfig.client_id ||
    !oidcConfig.jwks_json
  ) {
    throw new AppError(400, 'OIDC_PKCE_NOT_CONFIGURED', '前端 PKCE 直连模式未启用或配置不完整');
  }

  const noncePayload = await verifyStatePayload<OidcPkceNonceCookiePayload>(rawNonceCookie, jwtKey);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!noncePayload || noncePayload.exp <= nowSec || !noncePayload.nonce) {
    throw new AppError(400, 'OIDC_NONCE_EXPIRED', '登录会话已过期，请重新发起登录');
  }

  const keys = parseJwksJson(oidcConfig.jwks_json);
  const claims = await verifyOidcIdTokenWithKeys({
    idToken: body.id_token,
    expectedIssuer: oidcConfig.issuer_url,
    clientId: oidcConfig.client_id,
    expectedNonce: noncePayload.nonce,
    keys,
    cacheNamespace: `static-jwks:${oidcConfig.issuer_url}`,
  });

  const sessionResult = await completeOidcUserLogin(c, claims, jwtKey);
  return ok(c, sessionResult);
});

/**
 * Refresh short-lived Access JWT using HttpOnly refresh_token cookie (rotates refresh session).
 */
authRoutes.post('/refresh', async (c) => {
  let rawRefresh = getCookie(c, REFRESH_COOKIE_NAME);
  if (!rawRefresh) {
    const body = (await c.req.json().catch(() => null)) as { refresh_token?: string } | null;
    rawRefresh = body?.refresh_token;
  }
  if (!rawRefresh) {
    throw new AppError(401, 'NO_REFRESH_TOKEN', '缺少刷新凭证，请重新登录');
  }

  const now = Date.now();
  const oldHash = await sha256Hex(rawRefresh);

  const sessionRow = await c.env.DB.prepare(
    `SELECT s.id AS session_id, s.expires_at,
            u.id, u.role, u.username, u.display_name, u.email, u.permissions, u.status
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = ?`,
  )
    .bind(oldHash)
    .first<UserRow & { session_id: string; expires_at: number }>();

  if (!sessionRow || sessionRow.expires_at <= now) {
    if (sessionRow) {
      await c.env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(oldHash).run();
    }
    clearAuthCookies(c);
    throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', '登录已过期，请重新登录');
  }

  if (sessionRow.status !== 'active') {
    await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(sessionRow.id).run();
    clearAuthCookies(c);
    throw new AppError(403, 'USER_DISABLED', '账号已被管理员禁用');
  }

  const nextRefresh = randomToken(32);
  const nextRefreshHash = await sha256Hex(nextRefresh);
  const nextExpiresAt = now + REFRESH_TOKEN_TTL_SEC * 1000;

  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(oldHash),
    c.env.DB.prepare(
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    ).bind(nextRefreshHash, sessionRow.id, nextExpiresAt, now),
  ]);

  const runtime = await getRuntimeConfig(c.env);
  const accessToken = await signAccessJwt(
    {
      sub: sessionRow.id,
      role: sessionRow.role,
      perm: sessionRow.permissions,
    },
    runtime.jwtKey,
    ACCESS_TOKEN_TTL_SEC,
  );

  setAuthCookies(c, accessToken, ACCESS_TOKEN_TTL_SEC, nextRefresh);

  return ok(c, {
    access_token: accessToken,
    expires_in: ACCESS_TOKEN_TTL_SEC,
    user: formatUser(sessionRow),
  });
});

/**
 * Logout: revokes D1 refresh session and clears cookies.
 */
authRoutes.post('/logout', async (c) => {
  const rawRefresh = getCookie(c, REFRESH_COOKIE_NAME);
  if (rawRefresh) {
    const hash = await sha256Hex(rawRefresh);
    await c.env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(hash).run();
  }
  clearAuthCookies(c);
  return ok(c, { logged_out: true });
});

/**
 * Get current authenticated user info (live from D1, also supports setup_required token).
 */
authRoutes.get('/me', requireAuth({ allowSetupToken: true }), async (c) => {
  const auth = c.get('auth')!;
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.role, u.username, u.display_name, u.email, u.permissions, u.status,
            ac.must_change_credentials
     FROM users u
     LEFT JOIN admin_credentials ac ON ac.user_id = u.id
     WHERE u.id = ?`,
  )
    .bind(auth.userId)
    .first<UserRow & { must_change_credentials: number | null }>();

  if (!row) {
    throw new AppError(401, 'UNAUTHORIZED', '用户不存在，请重新登录');
  }
  if (row.status !== 'active') {
    throw new AppError(403, 'USER_DISABLED', '账号已被管理员禁用');
  }

  const requireSetup =
    auth.setupRequired ||
    (row.role === 'admin' && isProductionEnv(c.env) && row.must_change_credentials === 1);

  return ok(c, {
    require_credential_setup: requireSetup,
    user: formatUser(row),
  });
});
