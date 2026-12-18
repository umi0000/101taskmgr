import type {
  AdminSettings,
  ApiFailure,
  ApiSuccess,
  AuditLogItem,
  AuthUser,
  GrantStatus,
  ManagedUser,
  PaginationMeta,
  PermissionName,
  PublicConfig,
  ResourceGrantItem,
  TaskDetail,
  TaskItem,
  TaskStatus,
  UserBrief,
} from '../types/api';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let refreshInFlight: Promise<boolean> | null = null;

async function attemptRefresh(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          credentials: 'include',
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  skipRefresh?: boolean;
}

async function rawRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<{ data: T; meta?: PaginationMeta }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  let bodyStr: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(options.body);
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers,
    body: bodyStr,
  });

  const payload = (await res.json().catch(() => null)) as ApiSuccess<T> | ApiFailure | null;

  if (
    res.status === 401 &&
    !options.skipRefresh &&
    payload &&
    !payload.ok &&
    (payload.error.code === 'INVALID_TOKEN' || payload.error.code === 'UNAUTHORIZED')
  ) {
    const refreshed = await attemptRefresh();
    if (refreshed) {
      return rawRequest<T>(path, { ...options, skipRefresh: true });
    }
  }

  if (!res.ok || !payload || !payload.ok) {
    const err = payload && !payload.ok ? payload.error : null;
    throw new ApiClientError(
      res.status,
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? `请求失败 (${res.status})`,
      err?.details,
    );
  }

  return { data: payload.data, meta: payload.meta };
}

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export const api = {
  // Public & Settings
  getPublicConfig: () =>
    rawRequest<PublicConfig>('/api/config/public', { skipRefresh: true }).then((r) => r.data),

  getAdminSettings: () =>
    rawRequest<AdminSettings>('/api/admin/settings').then((r) => r.data),

  updateSiteSettings: (body: {
    site_name: string;
    site_subtitle: string;
    logo_url: string;
    announcement: string;
    canonical_url: string;
    theme_color: string;
  }) =>
    rawRequest<{
      site: AdminSettings['site'];
      oidc_redirect_uri: string;
      backend_redirect_uri: string;
      frontend_redirect_uri: string;
    }>('/api/admin/settings/site', { method: 'PUT', body }).then((r) => r.data),

  updateOidcSettings: (body: {
    enabled: boolean;
    mode: 'backend_proxy' | 'frontend_pkce';
    issuer_url: string;
    client_id: string;
    client_secret?: string;
    clear_client_secret?: boolean;
    scopes: string;
    button_label: string;
    authorization_endpoint?: string;
    token_endpoint?: string;
    jwks_json?: string;
  }) =>
    rawRequest<{ oidc: AdminSettings['oidc'] }>('/api/admin/settings/oidc', {
      method: 'PUT',
      body,
    }).then((r) => r.data),

  testOidcConnection: (issuer_url: string) =>
    rawRequest<{
      reachable: boolean;
      issuer: string;
      authorization_endpoint: string;
      token_endpoint: string;
      jwks_uri: string;
      signing_keys_count: number;
    }>('/api/admin/settings/oidc/test', {
      method: 'POST',
      body: { issuer_url },
    }).then((r) => r.data),

  // Auth
  getMe: () =>
    rawRequest<{ require_credential_setup: boolean; user: AuthUser }>('/api/auth/me').then(
      (r) => r.data,
    ),

  adminLogin: (username: string, password: string) =>
    rawRequest<{
      require_credential_setup: boolean;
      access_token: string;
      expires_in: number;
      user: AuthUser;
    }>('/api/auth/admin/login', {
      method: 'POST',
      body: { username, password },
      skipRefresh: true,
    }).then((r) => r.data),

  setupAdminCredentials: (body: {
    current_password: string;
    new_username: string;
    new_password: string;
    display_name?: string;
  }) =>
    rawRequest<{
      require_credential_setup: boolean;
      access_token: string;
      expires_in: number;
      user: AuthUser;
    }>('/api/auth/admin/setup-credentials', {
      method: 'POST',
      body,
      skipRefresh: true,
    }).then((r) => r.data),

  oidcPkceStart: () =>
    rawRequest<{
      nonce: string;
      authorization_endpoint: string;
      token_endpoint: string;
      client_id: string;
      scopes: string;
      redirect_uri: string;
    }>('/api/auth/oidc/pkce-start', {
      method: 'POST',
      skipRefresh: true,
    }).then((r) => r.data),

  oidcPkceExchange: (id_token: string) =>
    rawRequest<{
      access_token: string;
      expires_in: number;
      user: AuthUser;
    }>('/api/auth/oidc/pkce-exchange', {
      method: 'POST',
      body: { id_token },
      skipRefresh: true,
    }).then((r) => r.data),

  logout: () =>
    rawRequest<{ logged_out: boolean }>('/api/auth/logout', {
      method: 'POST',
      skipRefresh: true,
    }).then((r) => r.data),

  // Users
  listUsers: (params?: {
    q?: string;
    role?: 'admin' | 'user';
    status?: 'active' | 'disabled';
    limit?: number;
    cursor?: string | null;
  }) =>
    rawRequest<ManagedUser[]>(
      `/api/users${buildQuery({
        q: params?.q,
        role: params?.role,
        status: params?.status,
        limit: params?.limit,
        cursor: params?.cursor,
      })}`,
    ),

  updateUser: (
    id: string,
    body: {
      permissions?: PermissionName[];
      status?: 'active' | 'disabled';
      display_name?: string;
    },
  ) =>
    rawRequest<ManagedUser>(`/api/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body,
    }).then((r) => r.data),

  // Tasks
  listTaskPublishers: () =>
    rawRequest<UserBrief[]>('/api/tasks/publishers').then((r) => r.data),

  listTasks: (params?: {
    scope?: 'board' | 'mine' | 'all';
    status?: TaskStatus | '';
    created_by?: string;
    assignee_id?: string;
    q?: string;
    limit?: number;
    cursor?: string | null;
  }) =>
    rawRequest<TaskItem[]>(
      `/api/tasks${buildQuery({
        scope: params?.scope,
        status: params?.status,
        created_by: params?.created_by,
        assignee_id: params?.assignee_id,
        q: params?.q,
        limit: params?.limit,
        cursor: params?.cursor,
      })}`,
    ),

  getTask: (id: string) =>
    rawRequest<TaskDetail>(`/api/tasks/${encodeURIComponent(id)}`).then((r) => r.data),

  createTask: (body: {
    title: string;
    description: string;
    due_at: number | null;
    assignee_ids: string[];
    status?: TaskStatus;
  }) =>
    rawRequest<TaskItem>('/api/tasks', { method: 'POST', body }).then((r) => r.data),

  updateTask: (
    id: string,
    body: {
      title?: string;
      description?: string;
      due_at?: number | null;
      assignee_ids?: string[];
      status?: TaskStatus;
    },
  ) =>
    rawRequest<TaskItem>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body,
    }).then((r) => r.data),

  deleteTask: (id: string) =>
    rawRequest<{ deleted: boolean; id: string }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }).then((r) => r.data),

  // Resource Grants
  listResourceGrants: (params?: {
    scope?: 'auto' | 'mine' | 'all';
    recipient_id?: string;
    task_id?: string;
    status?: GrantStatus | '';
    limit?: number;
    cursor?: string | null;
  }) =>
    rawRequest<ResourceGrantItem[]>(
      `/api/resources/grants${buildQuery({
        scope: params?.scope,
        recipient_id: params?.recipient_id,
        task_id: params?.task_id,
        status: params?.status,
        limit: params?.limit,
        cursor: params?.cursor,
      })}`,
    ),

  getResourceGrant: (id: string) =>
    rawRequest<ResourceGrantItem>(`/api/resources/grants/${encodeURIComponent(id)}`).then(
      (r) => r.data,
    ),

  createResourceGrant: (body: {
    title: string;
    spec: string | null;
    recipient_id: string;
    status?: GrantStatus;
    granted_at?: number;
    expires_at: number | null;
    note: string | null;
    task_ids: string[];
  }) =>
    rawRequest<ResourceGrantItem>('/api/resources/grants', {
      method: 'POST',
      body,
    }).then((r) => r.data),

  updateResourceGrant: (
    id: string,
    body: {
      title?: string;
      spec?: string | null;
      recipient_id?: string;
      status?: GrantStatus;
      granted_at?: number;
      expires_at?: number | null;
      note?: string | null;
      task_ids?: string[];
    },
  ) =>
    rawRequest<ResourceGrantItem>(`/api/resources/grants/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body,
    }).then((r) => r.data),

  deleteResourceGrant: (id: string) =>
    rawRequest<{ deleted: boolean; id: string }>(
      `/api/resources/grants/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ).then((r) => r.data),

  // Audit logs
  listAuditLogs: (params?: { action?: string; limit?: number; cursor?: string | null }) =>
    rawRequest<AuditLogItem[]>(
      `/api/admin/audit-logs${buildQuery({
        action: params?.action,
        limit: params?.limit,
        cursor: params?.cursor,
      })}`,
    ),
};
