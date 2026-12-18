import type { Env, OidcConfig, SiteConfig } from '../types/env';
import { importHmacKey } from '../utils/crypto';
import { clearOidcCaches } from '../utils/oidc';
import { DEFAULT_OIDC_CONFIG, DEFAULT_SITE_CONFIG } from './migrations';

export interface RuntimeConfig {
  siteConfig: SiteConfig;
  oidcConfig: OidcConfig;
  oidcClientSecret: string;
  jwtKey: CryptoKey;
}

interface CachedRuntime {
  config: RuntimeConfig;
  expiresAt: number;
}

const CONFIG_CACHE_TTL_MS = 60 * 1000; // 60 seconds per isolate
const configCache = new WeakMap<D1Database, CachedRuntime>();

function parseJsonSafe<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return { ...fallback };
  try {
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return { ...fallback };
  }
}

/**
 * Loads site settings, OIDC config, and JWT signing key in ONE D1 batch per cold isolate
 * (refreshed every 60s or immediately on admin config update).
 */
export async function getRuntimeConfig(env: Env, forceRefresh = false): Promise<RuntimeConfig> {
  const now = Date.now();
  if (!forceRefresh) {
    const cached = configCache.get(env.DB);
    if (cached && cached.expiresAt > now) {
      return cached.config;
    }
  }

  const [settingsRes, secretsRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT key, value FROM system_settings WHERE key IN ('site_config', 'oidc_config')`,
    ),
    env.DB.prepare(
      `SELECT key, value FROM system_secrets WHERE key IN ('jwt_signing_key', 'oidc_client_secret')`,
    ),
  ]);

  const settingsMap = new Map<string, string>();
  for (const row of (settingsRes?.results ?? []) as Array<{ key: string; value: string }>) {
    settingsMap.set(row.key, row.value);
  }

  const secretsMap = new Map<string, string>();
  for (const row of (secretsRes?.results ?? []) as Array<{ key: string; value: string }>) {
    secretsMap.set(row.key, row.value);
  }

  const siteConfig = parseJsonSafe<SiteConfig>(settingsMap.get('site_config'), DEFAULT_SITE_CONFIG);
  const oidcConfig = parseJsonSafe<OidcConfig>(settingsMap.get('oidc_config'), DEFAULT_OIDC_CONFIG);
  const oidcClientSecret = secretsMap.get('oidc_client_secret') ?? '';

  // Allow explicit env.JWT_SECRET override; otherwise use auto-generated D1 secret
  const jwtSecretRaw = env.JWT_SECRET?.trim() || secretsMap.get('jwt_signing_key');
  if (!jwtSecretRaw) {
    throw new Error('Missing jwt_signing_key in D1 system_secrets');
  }
  const jwtKey = await importHmacKey(jwtSecretRaw);

  const config: RuntimeConfig = {
    siteConfig,
    oidcConfig,
    oidcClientSecret,
    jwtKey,
  };

  configCache.set(env.DB, {
    config,
    expiresAt: now + CONFIG_CACHE_TTL_MS,
  });

  return config;
}

export function invalidateRuntimeConfig(db: D1Database, clearOidc = false): void {
  configCache.delete(db);
  if (clearOidc) {
    clearOidcCaches();
  }
}
