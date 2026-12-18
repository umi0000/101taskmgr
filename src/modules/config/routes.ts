import { Hono } from 'hono';
import * as v from 'valibot';
import { prepareAuditStatement } from '../../db/audit';
import { getRuntimeConfig, invalidateRuntimeConfig } from '../../db/configStore';
import { requireAdminLive, requireAuth } from '../../middleware/auth';
import { type AppHonoEnv, isProductionEnv } from '../../types/env';
import { maskSecret } from '../../utils/crypto';
import { AppError, ok, parseJsonBody } from '../../utils/http';
import {
  fetchJwks,
  fetchOidcDiscovery,
  normalizeIssuerUrl,
  parseJwksJson,
} from '../../utils/oidc';

export const configRoutes = new Hono<AppHonoEnv>();

const optionalUrlSchema = v.pipe(
  v.string(),
  v.trim(),
  v.maxLength(500),
  v.check(
    (val) => val === '' || /^https?:\/\/.+/i.test(val),
    '必须是有效的 http:// 或 https:// 地址，或留空',
  ),
);

const hexColorSchema = v.pipe(
  v.string(),
  v.trim(),
  v.regex(/^#[0-9a-fA-F]{6}$/, '主题色必须是合法的 6 位十六进制颜色值，如 #F26BAA'),
);

const updateSiteSchema = v.object({
  site_name: v.pipe(v.string(), v.trim(), v.minLength(1, '站点名称不能为空'), v.maxLength(100)),
  site_subtitle: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(200)), ''),
  logo_url: v.optional(optionalUrlSchema, ''),
  announcement: v.optional(v.pipe(v.string(), v.maxLength(2000)), ''),
  canonical_url: v.optional(optionalUrlSchema, ''),
  theme_color: v.optional(hexColorSchema, '#F26BAA'),
});

const updateOidcSchema = v.object({
  enabled: v.boolean(),
  mode: v.optional(v.picklist(['backend_proxy', 'frontend_pkce'] as const), 'backend_proxy'),
  issuer_url: v.optional(optionalUrlSchema, ''),
  client_id: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(200)), ''),
  client_secret: v.optional(v.pipe(v.string(), v.maxLength(500))),
  clear_client_secret: v.optional(v.boolean(), false),
  scopes: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)), 'openid profile email'),
  button_label: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)), '使用 Keycloak 登录'),
  authorization_endpoint: v.optional(optionalUrlSchema, ''),
  token_endpoint: v.optional(optionalUrlSchema, ''),
  jwks_json: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(50000)), ''),
});

const testOidcSchema = v.object({
  issuer_url: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1, '请填写 issuer_url'),
    v.check((val) => /^https?:\/\/.+/i.test(val), 'issuer_url 必须是有效的 http:// 或 https:// 地址'),
  ),
});

export function buildOidcRedirectUri(
  requestUrl: string,
  canonicalUrl: string,
  mode: 'backend_proxy' | 'frontend_pkce' = 'backend_proxy',
): string {
  const base = canonicalUrl.trim() ? canonicalUrl.trim().replace(/\/+$/, '') : new URL(requestUrl).origin;
  return mode === 'frontend_pkce'
    ? `${base}/auth/oidc/callback`
    : `${base}/api/auth/oidc/callback`;
}

function countJwksKeysSafe(raw: string): number {
  if (!raw.trim()) return 0;
  try {
    return parseJwksJson(raw).length;
  } catch {
    return 0;
  }
}

/**
 * Public configuration endpoint (served from Isolate memory cache, 0 D1 reads on warm isolates).
 */
configRoutes.get('/config/public', async (c) => {
  const runtime = await getRuntimeConfig(c.env);
  const cfg = runtime.oidcConfig;
  const mode = cfg.mode === 'frontend_pkce' ? 'frontend_pkce' : 'backend_proxy';
  const oidcReady =
    cfg.enabled &&
    Boolean(cfg.issuer_url) &&
    Boolean(cfg.client_id) &&
    (mode === 'backend_proxy' ||
      (Boolean(cfg.authorization_endpoint) &&
        Boolean(cfg.token_endpoint) &&
        countJwksKeysSafe(cfg.jwks_json) > 0));

  c.header('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');
  return ok(c, {
    env_mode: isProductionEnv(c.env) ? 'production' : 'preview',
    site: {
      site_name: runtime.siteConfig.site_name,
      site_subtitle: runtime.siteConfig.site_subtitle,
      logo_url: runtime.siteConfig.logo_url,
      announcement: runtime.siteConfig.announcement,
      theme_color: runtime.siteConfig.theme_color || '#F26BAA',
    },
    oidc: {
      enabled: oidcReady,
      mode,
      button_label: cfg.button_label,
    },
  });
});

/**
 * Admin: get full site & Keycloak OIDC configuration (client_secret masked).
 */
configRoutes.get('/admin/settings', requireAuth(), requireAdminLive, async (c) => {
  const runtime = await getRuntimeConfig(c.env, true);
  const mode = runtime.oidcConfig.mode === 'frontend_pkce' ? 'frontend_pkce' : 'backend_proxy';
  return ok(c, {
    site: runtime.siteConfig,
    oidc: {
      ...runtime.oidcConfig,
      mode,
      has_client_secret: Boolean(runtime.oidcClientSecret),
      client_secret_masked: maskSecret(runtime.oidcClientSecret),
      jwks_keys_count: countJwksKeysSafe(runtime.oidcConfig.jwks_json),
      redirect_uri: buildOidcRedirectUri(c.req.url, runtime.siteConfig.canonical_url, mode),
      backend_redirect_uri: buildOidcRedirectUri(c.req.url, runtime.siteConfig.canonical_url, 'backend_proxy'),
      frontend_redirect_uri: buildOidcRedirectUri(c.req.url, runtime.siteConfig.canonical_url, 'frontend_pkce'),
    },
  });
});

/**
 * Admin: update site settings.
 */
configRoutes.put('/admin/settings/site', requireAuth(), requireAdminLive, async (c) => {
  const body = await parseJsonBody(c, updateSiteSchema);
  const auth = c.get('auth')!;
  const now = Date.now();

  const normalizedCanonical = body.canonical_url.replace(/\/+$/, '');
  const nextSiteConfig = {
    site_name: body.site_name,
    site_subtitle: body.site_subtitle,
    logo_url: body.logo_url,
    announcement: body.announcement,
    canonical_url: normalizedCanonical,
    theme_color: body.theme_color.toUpperCase(),
  };

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO system_settings (key, value, updated_at) VALUES ('site_config', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(JSON.stringify(nextSiteConfig), now),
    prepareAuditStatement(
      c.env.DB,
      {
        actorId: auth.userId,
        action: 'settings.site_update',
        targetType: 'system_settings',
        targetId: 'site_config',
        detail: { site_name: nextSiteConfig.site_name },
      },
      now,
    ),
  ]);

  invalidateRuntimeConfig(c.env.DB, false);
  const refreshed = await getRuntimeConfig(c.env, true);
  const mode = refreshed.oidcConfig.mode === 'frontend_pkce' ? 'frontend_pkce' : 'backend_proxy';

  return ok(c, {
    site: nextSiteConfig,
    oidc_redirect_uri: buildOidcRedirectUri(c.req.url, nextSiteConfig.canonical_url, mode),
    backend_redirect_uri: buildOidcRedirectUri(c.req.url, nextSiteConfig.canonical_url, 'backend_proxy'),
    frontend_redirect_uri: buildOidcRedirectUri(c.req.url, nextSiteConfig.canonical_url, 'frontend_pkce'),
  });
});

/**
 * Admin: update Keycloak OIDC configuration.
 */
configRoutes.put('/admin/settings/oidc', requireAuth(), requireAdminLive, async (c) => {
  const body = await parseJsonBody(c, updateOidcSchema);
  const auth = c.get('auth')!;
  const now = Date.now();

  const normalizedIssuer = body.issuer_url ? normalizeIssuerUrl(body.issuer_url) : '';
  const mode = body.mode;

  if (body.jwks_json) {
    // Validate JSON & non-empty keys array
    parseJwksJson(body.jwks_json);
  }

  if (body.enabled) {
    if (!normalizedIssuer || !body.client_id) {
      throw new AppError(
        400,
        'OIDC_CONFIG_INCOMPLETE',
        '启用 Keycloak OIDC 登录前，必须填写完整的 issuer_url 与 client_id',
      );
    }
    if (mode === 'frontend_pkce') {
      if (!body.authorization_endpoint || !body.token_endpoint || !body.jwks_json) {
        throw new AppError(
          400,
          'OIDC_CONFIG_INCOMPLETE',
          '前端 PKCE 直连模式启用前，请先点击「浏览器一键拉取配置与公钥」或填写 authorization_endpoint、token_endpoint 与 JWKS 公钥 JSON',
        );
      }
    }
  }

  const nextOidcConfig = {
    enabled: body.enabled,
    mode,
    issuer_url: normalizedIssuer,
    client_id: body.client_id,
    scopes: body.scopes,
    button_label: body.button_label,
    authorization_endpoint: body.authorization_endpoint,
    token_endpoint: body.token_endpoint,
    jwks_json: body.jwks_json,
  };

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO system_settings (key, value, updated_at) VALUES ('oidc_config', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(JSON.stringify(nextOidcConfig), now),
  ];

  if (body.clear_client_secret) {
    stmts.push(
      c.env.DB.prepare(`DELETE FROM system_secrets WHERE key = 'oidc_client_secret'`),
    );
  } else if (body.client_secret !== undefined && body.client_secret.length > 0) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO system_secrets (key, value, updated_at) VALUES ('oidc_client_secret', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).bind(body.client_secret, now),
    );
  }

  stmts.push(
    prepareAuditStatement(
      c.env.DB,
      {
        actorId: auth.userId,
        action: 'settings.oidc_update',
        targetType: 'system_settings',
        targetId: 'oidc_config',
        detail: {
          enabled: nextOidcConfig.enabled,
          mode: nextOidcConfig.mode,
          issuer_url: nextOidcConfig.issuer_url,
          client_id: nextOidcConfig.client_id,
        },
      },
      now,
    ),
  );

  await c.env.DB.batch(stmts);
  invalidateRuntimeConfig(c.env.DB, true);

  const refreshed = await getRuntimeConfig(c.env, true);
  return ok(c, {
    oidc: {
      ...refreshed.oidcConfig,
      has_client_secret: Boolean(refreshed.oidcClientSecret),
      client_secret_masked: maskSecret(refreshed.oidcClientSecret),
      jwks_keys_count: countJwksKeysSafe(refreshed.oidcConfig.jwks_json),
      redirect_uri: buildOidcRedirectUri(c.req.url, refreshed.siteConfig.canonical_url, mode),
      backend_redirect_uri: buildOidcRedirectUri(c.req.url, refreshed.siteConfig.canonical_url, 'backend_proxy'),
      frontend_redirect_uri: buildOidcRedirectUri(c.req.url, refreshed.siteConfig.canonical_url, 'frontend_pkce'),
    },
  });
});

/**
 * Admin: live-test Keycloak issuer_url discovery & JWKS reachability.
 */
configRoutes.post('/admin/settings/oidc/test', requireAuth(), requireAdminLive, async (c) => {
  const body = await parseJsonBody(c, testOidcSchema);
  const discovery = await fetchOidcDiscovery(body.issuer_url, true);
  const keys = await fetchJwks(discovery.jwks_uri, true);

  return ok(c, {
    reachable: true,
    issuer: discovery.issuer,
    authorization_endpoint: discovery.authorization_endpoint,
    token_endpoint: discovery.token_endpoint,
    jwks_uri: discovery.jwks_uri,
    signing_keys_count: keys.length,
  });
});
