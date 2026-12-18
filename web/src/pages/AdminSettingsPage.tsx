import {
  Check,
  CheckCircle,
  ClockCounterClockwise,
  Copy,
  FloppyDisk,
  GearSix,
  Globe,
  PlugCharging,
  ShieldCheck,
  WarningCircle,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { api, ApiClientError } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { DEFAULT_THEME_COLOR, normalizeHexColor, THEME_PRESETS } from '../lib/theme';
import type { AdminSettings, AuditLogItem } from '../types/api';

type SettingsTab = 'site' | 'oidc' | 'audit';

export function AdminSettingsPage() {
  const { refreshPublicConfig } = useApp();
  const [tab, setTab] = useState<SettingsTab>('site');

  // Site state
  const [siteName, setSiteName] = useState('101taskmgr');
  const [siteSubtitle, setSiteSubtitle] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [canonicalUrl, setCanonicalUrl] = useState('');
  const [siteThemeColor, setSiteThemeColor] = useState(DEFAULT_THEME_COLOR);

  // OIDC state
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [issuerUrl, setIssuerUrl] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecretInput, setClientSecretInput] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [hasClientSecret, setHasClientSecret] = useState(false);
  const [clientSecretMasked, setClientSecretMasked] = useState('');
  const [scopes, setScopes] = useState('openid profile email');
  const [buttonLabel, setButtonLabel] = useState('使用 Keycloak 登录');
  const [redirectUri, setRedirectUri] = useState('');
  const [copiedRedirect, setCopiedRedirect] = useState(false);

  // Test result
  const [testingOidc, setTestingOidc] = useState(false);
  const [testResult, setTestResult] = useState<{
    issuer: string;
    signing_keys_count: number;
  } | null>(null);

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditCursor, setAuditCursor] = useState<string | null>(null);

  // Global feedback
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const hydrateSettings = (data: AdminSettings) => {
    setSiteName(data.site.site_name);
    setSiteSubtitle(data.site.site_subtitle);
    setLogoUrl(data.site.logo_url);
    setAnnouncement(data.site.announcement);
    setCanonicalUrl(data.site.canonical_url);
    setSiteThemeColor(data.site.theme_color || DEFAULT_THEME_COLOR);

    setOidcEnabled(data.oidc.enabled);
    setIssuerUrl(data.oidc.issuer_url);
    setClientId(data.oidc.client_id);
    setHasClientSecret(data.oidc.has_client_secret);
    setClientSecretMasked(data.oidc.client_secret_masked);
    setScopes(data.oidc.scopes);
    setButtonLabel(data.oidc.button_label);
    setRedirectUri(data.oidc.redirect_uri);
    setClientSecretInput('');
    setClearSecret(false);
  };

  useEffect(() => {
    api
      .getAdminSettings()
      .then(hydrateSettings)
      .catch((err) => setErrorMsg(err instanceof ApiClientError ? err.message : '加载系统配置失败'))
      .finally(() => setLoading(false));
  }, []);

  const loadAuditLogs = useCallback(async (cursor?: string | null) => {
    setAuditLoading(true);
    try {
      const res = await api.listAuditLogs({ limit: 30, cursor });
      setAuditLogs((prev) => (cursor ? [...prev, ...res.data] : res.data));
      setAuditHasMore(Boolean(res.meta?.has_more));
      setAuditCursor(res.meta?.next_cursor ?? null);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '加载审计日志失败');
    } finally {
      setAuditLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'audit' && auditLogs.length === 0) {
      loadAuditLogs(null);
    }
  }, [tab, auditLogs.length, loadAuditLogs]);

  const handleSaveSite = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const validTheme = normalizeHexColor(siteThemeColor) ?? DEFAULT_THEME_COLOR;
      const res = await api.updateSiteSettings({
        site_name: siteName.trim(),
        site_subtitle: siteSubtitle.trim(),
        logo_url: logoUrl.trim(),
        announcement,
        canonical_url: canonicalUrl.trim(),
        theme_color: validTheme,
      });
      setSiteThemeColor(validTheme);
      setRedirectUri(res.oidc_redirect_uri);
      await refreshPublicConfig();
      setSuccessMsg('站点配置已保存并立即生效');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '保存站点配置失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveOidc = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.updateOidcSettings({
        enabled: oidcEnabled,
        issuer_url: issuerUrl.trim(),
        client_id: clientId.trim(),
        client_secret: clientSecretInput || undefined,
        clear_client_secret: clearSecret,
        scopes: scopes.trim() || 'openid profile email',
        button_label: buttonLabel.trim() || '使用 Keycloak 登录',
      });
      setHasClientSecret(res.oidc.has_client_secret);
      setClientSecretMasked(res.oidc.client_secret_masked);
      setRedirectUri(res.oidc.redirect_uri);
      setClientSecretInput('');
      setClearSecret(false);
      await refreshPublicConfig();
      setSuccessMsg('Keycloak OIDC 配置已保存至 D1');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '保存 OIDC 配置失败');
    } finally {
      setSaving(false);
    }
  };

  const handleTestOidc = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    setTestResult(null);
    if (!issuerUrl.trim()) {
      setErrorMsg('请先填写 Keycloak Issuer URL 再测试连接');
      return;
    }
    setTestingOidc(true);
    try {
      const res = await api.testOidcConnection(issuerUrl.trim());
      setTestResult({
        issuer: res.issuer,
        signing_keys_count: res.signing_keys_count,
      });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '连接 Keycloak 失败');
    } finally {
      setTestingOidc(false);
    }
  };

  const handleCopyRedirect = async () => {
    if (!redirectUri) return;
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopiedRedirect(true);
      window.setTimeout(() => setCopiedRedirect(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (loading) {
    return <div className="h-72 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FAFAFA]" />;
  }

  return (
    <div>
      <div className="mb-6">
        <div className="flex items-center gap-2.5">
          <GearSix size={24} className="text-[#111827]" aria-hidden="true" />
          <h1 className="text-2xl font-semibold tracking-tight text-[#111827]">系统设置</h1>
        </div>
        <p className="mt-1 text-sm text-[#6B7280]">
          站点信息与 Keycloak OIDC 配置均持久化在 Cloudflare D1，修改后无需重新部署
        </p>
      </div>

      {/* Horizontal Sub-Tabs */}
      <div className="mb-6 flex gap-1 border-b border-[#E5E7EB]">
        {(
          [
            { id: 'site', label: '站点配置', icon: Globe },
            { id: 'oidc', label: 'Keycloak OIDC', icon: ShieldCheck },
            { id: 'audit', label: '审计日志', icon: ClockCounterClockwise },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setSuccessMsg('');
                setErrorMsg('');
              }}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                active
                  ? 'border-brand text-[#111827]'
                  : 'border-transparent text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {successMsg && (
        <div className="mb-5 flex items-center gap-2 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-xs font-medium text-[#15803D]">
          <CheckCircle size={16} aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mb-5 flex items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]"
        >
          <WarningCircle size={16} aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Tab 1: Site Config */}
      {tab === 'site' && (
        <form
          onSubmit={handleSaveSite}
          className="max-w-2xl rounded-xl border border-[#E5E7EB] bg-white p-6"
        >
          <div className="space-y-5">
            <div>
              <label htmlFor="site-name" className="mb-1.5 block text-xs font-medium text-[#374151]">
                站点名称 *
              </label>
              <input
                id="site-name"
                type="text"
                required
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="site-sub" className="mb-1.5 block text-xs font-medium text-[#374151]">
                副标题 / 描述
              </label>
              <input
                id="site-sub"
                type="text"
                value={siteSubtitle}
                onChange={(e) => setSiteSubtitle(e.target.value)}
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="site-logo" className="mb-1.5 block text-xs font-medium text-[#374151]">
                自定义 Logo URL（留空使用默认橙色几何图标）
              </label>
              <input
                id="site-logo"
                type="url"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="https://example.com/logo.png"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="site-url" className="mb-1.5 block text-xs font-medium text-[#374151]">
                正式访问域名 Canonical URL（可选，用于锁定 OIDC 回调地址）
              </label>
              <input
                id="site-url"
                type="url"
                value={canonicalUrl}
                onChange={(e) => setCanonicalUrl(e.target.value)}
                placeholder="https://panel.example.com"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="site-ann" className="mb-1.5 block text-xs font-medium text-[#374151]">
                站点公告（填写后顶栏铃铛将展示红点提示）
              </label>
              <textarea
                id="site-ann"
                rows={4}
                value={announcement}
                onChange={(e) => setAnnouncement(e.target.value)}
                placeholder="例如：本周五下午同步任务交付进度..."
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="site-theme" className="mb-1.5 block text-xs font-medium text-[#374151]">
                网站默认主题色（未自定义主题色的访客默认使用此配色）
              </label>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="relative flex h-9 w-11 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-[#E5E7EB]">
                  <input
                    type="color"
                    aria-label="选择网站默认主题色"
                    value={normalizeHexColor(siteThemeColor) ?? DEFAULT_THEME_COLOR}
                    onChange={(e) => setSiteThemeColor(e.target.value.toUpperCase())}
                    className="h-12 w-14 cursor-pointer border-0 bg-transparent p-0"
                  />
                </label>
                <input
                  id="site-theme"
                  type="text"
                  maxLength={7}
                  value={siteThemeColor}
                  onChange={(e) => setSiteThemeColor(e.target.value)}
                  placeholder="#F26BAA"
                  className="w-28 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 font-mono text-xs uppercase text-[#111827] focus:border-brand focus:outline-none"
                />
                <div className="flex items-center gap-1.5">
                  {THEME_PRESETS.map((preset) => (
                    <button
                      key={preset.hex}
                      type="button"
                      title={preset.name}
                      aria-label={`选择 ${preset.name}`}
                      onClick={() => setSiteThemeColor(preset.hex)}
                      className={`h-6 w-6 rounded-full border transition-transform hover:scale-105 ${
                        siteThemeColor.toUpperCase() === preset.hex
                          ? 'border-[#111827] ring-2 ring-[#111827]/20'
                          : 'border-black/10'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setSiteThemeColor(DEFAULT_THEME_COLOR)}
                  className="text-xs font-medium text-[#6B7280] hover:text-[#111827]"
                >
                  恢复默认 (#F26BAA)
                </button>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-on hover:bg-brand-hover disabled:opacity-60"
              >
                <FloppyDisk size={16} aria-hidden="true" />
                <span>{saving ? '保存中...' : '保存站点配置'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Tab 2: Keycloak OIDC Config */}
      {tab === 'oidc' && (
        <form
          onSubmit={handleSaveOidc}
          className="max-w-2xl rounded-xl border border-[#E5E7EB] bg-white p-6"
        >
          <div className="space-y-5">
            {/* Copyable Callback URL Box */}
            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4">
              <p className="text-xs font-semibold text-[#111827]">
                Keycloak 回调地址（Valid Redirect URI）
              </p>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                请将此地址复制到 Keycloak Client 设置中的 Valid redirect URIs：
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <code className="flex-1 truncate rounded-md border border-[#E5E7EB] bg-white px-3 py-1.5 font-mono text-xs text-[#111827]">
                  {redirectUri}
                </code>
                <button
                  type="button"
                  onClick={handleCopyRedirect}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6]"
                >
                  {copiedRedirect ? (
                    <>
                      <Check size={14} className="text-[#16A34A]" aria-hidden="true" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" />
                      <span>复制</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-[#E5E7EB] px-4 py-3">
              <div>
                <p className="text-sm font-medium text-[#111827]">启用 Keycloak OIDC 成员登录</p>
                <p className="text-xs text-[#6B7280]">开启后登录页将展示统一身份登录按钮</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={oidcEnabled}
                onClick={() => setOidcEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  oidcEnabled ? 'bg-brand' : 'bg-[#D1D5DB]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    oidcEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div>
              <label htmlFor="oidc-issuer" className="mb-1.5 block text-xs font-medium text-[#374151]">
                Keycloak Issuer URL（Realm 地址）
              </label>
              <div className="flex gap-2">
                <input
                  id="oidc-issuer"
                  type="url"
                  value={issuerUrl}
                  onChange={(e) => setIssuerUrl(e.target.value)}
                  placeholder="https://auth.example.com/realms/studio"
                  className="flex-1 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-brand focus:outline-none"
                />
                <button
                  type="button"
                  disabled={testingOidc}
                  onClick={handleTestOidc}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-medium text-[#374151] hover:bg-[#FAFAFA] disabled:opacity-60"
                >
                  <PlugCharging size={15} aria-hidden="true" />
                  <span>{testingOidc ? '测试中...' : '测试连接'}</span>
                </button>
              </div>
              {testResult && (
                <p className="mt-2 text-xs text-[#15803D]">
                  连接成功：已发现 Issuer ({testResult.issuer})，加载到 {testResult.signing_keys_count} 个 JWKS 验签公钥。
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="oidc-cid" className="mb-1.5 block text-xs font-medium text-[#374151]">
                  Client ID
                </label>
                <input
                  id="oidc-cid"
                  type="text"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="101taskmgr-client"
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] focus:border-brand focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="oidc-label" className="mb-1.5 block text-xs font-medium text-[#374151]">
                  登录按钮文案
                </label>
                <input
                  id="oidc-label"
                  type="text"
                  value={buttonLabel}
                  onChange={(e) => setButtonLabel(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] focus:border-brand focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="oidc-secret" className="mb-1.5 block text-xs font-medium text-[#374151]">
                Client Secret（Public Client + PKCE 可留空）
              </label>
              <input
                id="oidc-secret"
                type="password"
                value={clientSecretInput}
                onChange={(e) => {
                  setClientSecretInput(e.target.value);
                  if (e.target.value) setClearSecret(false);
                }}
                placeholder={
                  hasClientSecret
                    ? `已配置 (${clientSecretMasked})，留空则保持不变`
                    : '输入 Keycloak Client Secret'
                }
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-brand focus:outline-none"
              />
              {hasClientSecret && (
                <label className="mt-2 inline-flex items-center gap-2 text-xs text-[#6B7280]">
                  <input
                    type="checkbox"
                    checked={clearSecret}
                    onChange={(e) => {
                      setClearSecret(e.target.checked);
                      if (e.target.checked) setClientSecretInput('');
                    }}
                    className="rounded border-[#D1D5DB]"
                  />
                  <span>保存时清空已存储的 Client Secret</span>
                </label>
              )}
            </div>

            <div>
              <label htmlFor="oidc-scopes" className="mb-1.5 block text-xs font-medium text-[#374151]">
                Scopes
              </label>
              <input
                id="oidc-scopes"
                type="text"
                value={scopes}
                onChange={(e) => setScopes(e.target.value)}
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 font-mono text-xs text-[#111827] focus:border-brand focus:outline-none"
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-on hover:bg-brand-hover disabled:opacity-60"
              >
                <FloppyDisk size={16} aria-hidden="true" />
                <span>{saving ? '保存中...' : '保存 Keycloak 配置'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Tab 3: Audit Logs */}
      {tab === 'audit' && (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-xl border border-[#E5E7EB] bg-white">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#FAFAFA] font-medium text-[#6B7280]">
                  <th className="px-4 py-3">时间</th>
                  <th className="px-4 py-3">操作人</th>
                  <th className="px-4 py-3">动作</th>
                  <th className="px-4 py-3">目标</th>
                  <th className="px-4 py-3">详情</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {auditLoading && auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#9CA3AF]">
                      正在加载审计日志...
                    </td>
                  </tr>
                ) : auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#9CA3AF]">
                      暂无审计记录
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#FAFAFA]/70">
                      <td className="whitespace-nowrap px-4 py-3 text-[#6B7280] tabular-nums">
                        {formatDateTime(log.created_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-[#111827]">
                        {log.actor.display_name || log.actor.username || log.actor.id}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="rounded bg-[#F3F4F6] px-2 py-0.5 font-mono text-[11px] text-[#374151]">
                          {log.action}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-[#6B7280]">
                        {log.target_type}:{log.target_id}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-[#6B7280]">
                        {log.detail ? JSON.stringify(log.detail) : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {auditHasMore && auditCursor && (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={auditLoading}
                onClick={() => loadAuditLogs(auditCursor)}
                className="rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-xs font-medium text-[#374151] hover:bg-[#FAFAFA]"
              >
                {auditLoading ? '加载中...' : '加载更多日志'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
