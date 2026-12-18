export type UserRole = 'admin' | 'user';
export type PermissionName = 'task:manage' | 'resource:manage';
export type UserStatus = 'active' | 'disabled';
export type TaskStatus = 'recruiting' | 'assigned' | 'completed';
export type GrantStatus = 'active' | 'expired' | 'revoked';

export interface UserBrief {
  id: string;
  username: string;
  display_name: string;
}

export interface AuthUser {
  id: string;
  role: UserRole;
  username: string;
  display_name: string;
  email: string | null;
  permissions: PermissionName[];
  status: UserStatus;
}

export interface ManagedUser extends AuthUser {
  last_login_at?: number | null;
  created_at?: number;
  updated_at?: number;
}

export type OidcMode = 'backend_proxy' | 'frontend_pkce';

export interface PublicConfig {
  env_mode: 'production' | 'preview';
  site: {
    site_name: string;
    site_subtitle: string;
    logo_url: string;
    announcement: string;
    theme_color: string;
  };
  oidc: {
    enabled: boolean;
    mode: OidcMode;
    button_label: string;
  };
}

export interface AdminSettings {
  site: {
    site_name: string;
    site_subtitle: string;
    logo_url: string;
    announcement: string;
    canonical_url: string;
    theme_color: string;
  };
  oidc: {
    enabled: boolean;
    mode: OidcMode;
    issuer_url: string;
    client_id: string;
    scopes: string;
    button_label: string;
    authorization_endpoint: string;
    token_endpoint: string;
    jwks_json: string;
    jwks_keys_count: number;
    has_client_secret: boolean;
    client_secret_masked: string;
    redirect_uri: string;
    backend_redirect_uri: string;
    frontend_redirect_uri: string;
  };
}

export interface LinkedGrantSummary {
  id: string;
  title: string;
  spec: string | null;
  recipient: UserBrief;
  status: GrantStatus;
  granted_at: number;
  expires_at: number | null;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  due_at: number | null;
  completed_at: number | null;
  created_by: UserBrief;
  assignees: UserBrief[];
  created_at: number;
  updated_at: number;
}

export interface TaskDetail extends TaskItem {
  linked_resource_grants: LinkedGrantSummary[];
}

export interface LinkedTaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
}

export interface ResourceGrantItem {
  id: string;
  title: string;
  spec: string | null;
  recipient: UserBrief;
  granted_by: UserBrief;
  status: GrantStatus;
  granted_at: number;
  expires_at: number | null;
  note: string | null;
  tasks: LinkedTaskSummary[];
  created_at: number;
  updated_at: number;
}

export interface AuditLogItem {
  id: string;
  actor: {
    id: string;
    username: string | null;
    display_name: string | null;
  };
  action: string;
  target_type: string;
  target_id: string;
  detail: Record<string, unknown> | null;
  created_at: number;
}

export interface PaginationMeta {
  scope?: string;
  has_more: boolean;
  next_cursor: string | null;
}

export interface ApiSuccess<T> {
  ok: true;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiFailure {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
