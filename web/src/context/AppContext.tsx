import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../lib/api';
import {
  applyThemeColor,
  DEFAULT_THEME_COLOR,
  getStoredUserThemeColor,
  normalizeHexColor,
  setStoredUserThemeColor,
} from '../lib/theme';
import type { AuthUser, PublicConfig } from '../types/api';

interface AppContextValue {
  publicConfig: PublicConfig;
  user: AuthUser | null;
  requireCredentialSetup: boolean;
  loading: boolean;
  isAdmin: boolean;
  canManageTasks: boolean;
  canManageResources: boolean;
  userThemeColor: string | null;
  activeThemeColor: string;
  setUserThemeColor: (hex: string | null) => void;
  refreshAuth: () => Promise<void>;
  refreshPublicConfig: () => Promise<void>;
  setAuthSession: (user: AuthUser | null, requireSetup?: boolean) => void;
  logout: () => Promise<void>;
}

const DEFAULT_PUBLIC_CONFIG: PublicConfig = {
  env_mode: 'production',
  site: {
    site_name: '101taskmgr',
    site_subtitle: '工作室任务协作与资源分发台账',
    logo_url: '',
    announcement: '',
    theme_color: DEFAULT_THEME_COLOR,
  },
  oidc: {
    enabled: false,
    mode: 'backend_proxy',
    button_label: '使用 Keycloak 登录',
  },
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [publicConfig, setPublicConfig] = useState<PublicConfig>(DEFAULT_PUBLIC_CONFIG);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [requireCredentialSetup, setRequireCredentialSetup] = useState(false);
  const [loading, setLoading] = useState(true);
  const [userThemeColor, setUserThemeColorState] = useState<string | null>(() =>
    getStoredUserThemeColor(),
  );

  const siteDefaultTheme =
    normalizeHexColor(publicConfig.site.theme_color || '') ?? DEFAULT_THEME_COLOR;
  const activeThemeColor = userThemeColor ?? siteDefaultTheme;

  useEffect(() => {
    applyThemeColor(activeThemeColor);
  }, [activeThemeColor]);

  const setUserThemeColor = useCallback((hex: string | null) => {
    if (!hex) {
      setStoredUserThemeColor(null);
      setUserThemeColorState(null);
      return;
    }
    const normalized = normalizeHexColor(hex);
    if (!normalized) return;
    setStoredUserThemeColor(normalized);
    setUserThemeColorState(normalized);
  }, []);

  const refreshPublicConfig = useCallback(async () => {
    try {
      const cfg = await api.getPublicConfig();
      setPublicConfig(cfg);
      document.title = cfg.site.site_name || '101taskmgr';
    } catch {
      // Keep fallback defaults if offline
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const me = await api.getMe();
      setUser(me.user);
      setRequireCredentialSetup(me.require_credential_setup);
    } catch {
      setUser(null);
      setRequireCredentialSetup(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      await Promise.all([refreshPublicConfig(), refreshAuth()]);
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [refreshPublicConfig, refreshAuth]);

  const setAuthSession = useCallback((nextUser: AuthUser | null, requireSetup = false) => {
    setUser(nextUser);
    setRequireCredentialSetup(requireSetup);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Ignore network errors on logout
    }
    setUser(null);
    setRequireCredentialSetup(false);
  }, []);

  const isAdmin = user?.role === 'admin';
  const canManageTasks = Boolean(isAdmin || user?.permissions.includes('task:manage'));
  const canManageResources = Boolean(isAdmin || user?.permissions.includes('resource:manage'));

  const value = useMemo<AppContextValue>(
    () => ({
      publicConfig,
      user,
      requireCredentialSetup,
      loading,
      isAdmin,
      canManageTasks,
      canManageResources,
      userThemeColor,
      activeThemeColor,
      setUserThemeColor,
      refreshAuth,
      refreshPublicConfig,
      setAuthSession,
      logout,
    }),
    [
      publicConfig,
      user,
      requireCredentialSetup,
      loading,
      isAdmin,
      canManageTasks,
      canManageResources,
      userThemeColor,
      activeThemeColor,
      setUserThemeColor,
      refreshAuth,
      refreshPublicConfig,
      setAuthSession,
      logout,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
