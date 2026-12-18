export type AppEnvMode = 'production' | 'preview';

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_ENV?: string;
  JWT_SECRET?: string;
}

export interface AuthPrincipal {
  userId: string;
  role: 'admin' | 'user';
  permissions: number;
  setupRequired: boolean;
}

export interface AppVariables {
  auth?: AuthPrincipal;
}

export interface AppHonoEnv {
  Bindings: Env;
  Variables: AppVariables;
}

export interface SiteConfig {
  site_name: string;
  site_subtitle: string;
  logo_url: string;
  announcement: string;
  canonical_url: string;
  theme_color: string;
}

export type OidcMode = 'backend_proxy' | 'frontend_pkce';

export interface OidcConfig {
  enabled: boolean;
  mode: OidcMode;
  issuer_url: string;
  client_id: string;
  scopes: string;
  button_label: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_json: string;
}

export function isProductionEnv(env: Env): boolean {
  return (env.APP_ENV ?? 'production').toLowerCase() === 'production';
}
