import { Cube, Key, ShieldCheck, SignIn, WarningCircle } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api, ApiClientError } from '../lib/api';
import {
  createPkceChallengeS256,
  generateRandomBase64Url,
  savePkceSession,
} from '../lib/pkce';

export function LoginPage() {
  const { publicConfig, user, requireCredentialSetup, loading, setAuthSession } = useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const oidcEnabled = publicConfig.oidc.enabled;
  const isPreview = publicConfig.env_mode === 'preview';
  const [showAdminForm, setShowAdminForm] = useState(!oidcEnabled);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [oidcStarting, setOidcStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!oidcEnabled) {
      setShowAdminForm(true);
    }
  }, [oidcEnabled]);

  useEffect(() => {
    if (loading) return;
    if (user) {
      if (requireCredentialSetup) {
        navigate('/setup-credentials', { replace: true });
      } else {
        navigate('/tasks', { replace: true });
      }
    }
  }, [loading, user, requireCredentialSetup, navigate]);

  const redirectPath = searchParams.get('redirect') || '/tasks';

  const handleOidcLogin = async () => {
    const safeRedirect =
      redirectPath.startsWith('/') && !redirectPath.startsWith('//') ? redirectPath : '/tasks';

    if (publicConfig.oidc.mode !== 'frontend_pkce') {
      window.location.href = `/api/auth/oidc/login?redirect=${encodeURIComponent(safeRedirect)}`;
      return;
    }

    setErrorMsg('');
    setOidcStarting(true);
    try {
      const start = await api.oidcPkceStart();
      const state = generateRandomBase64Url(16);
      const codeVerifier = generateRandomBase64Url(32);
      const codeChallenge = await createPkceChallengeS256(codeVerifier);

      savePkceSession({
        state,
        code_verifier: codeVerifier,
        token_endpoint: start.token_endpoint,
        client_id: start.client_id,
        redirect_uri: start.redirect_uri,
        redirect_to: safeRedirect,
        created_at: Date.now(),
      });

      const authUrl = new URL(start.authorization_endpoint);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('client_id', start.client_id);
      authUrl.searchParams.set('redirect_uri', start.redirect_uri);
      authUrl.searchParams.set('scope', start.scopes || 'openid profile email');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('nonce', start.nonce);
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');

      window.location.href = authUrl.toString();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '发起 Keycloak 登录失败');
      setOidcStarting(false);
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    try {
      const res = await api.adminLogin(username.trim(), password);
      setAuthSession(res.user, res.require_credential_setup);
      if (res.require_credential_setup) {
        navigate('/setup-credentials', { replace: true });
      } else {
        navigate('/tasks', { replace: true });
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '登录失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const siteName = publicConfig.site.site_name || '101taskmgr';
  const siteSubtitle = publicConfig.site.site_subtitle || '工作室任务协作与资源分发台账';

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAFAFA] px-4 py-12">
      <div className="w-full max-w-[420px] rounded-xl border border-[#E5E7EB] bg-white p-7 shadow-xs">
        {/* Brand Header */}
        <div className="mb-6 flex flex-col items-center text-center">
          {publicConfig.site.logo_url ? (
            <img
              src={publicConfig.site.logo_url}
              alt={siteName}
              className="mb-3 h-11 w-11 rounded-lg object-contain"
            />
          ) : (
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-brand text-brand-on">
              <Cube size={24} weight="fill" aria-hidden="true" />
            </div>
          )}
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[#111827]">{siteName}</h1>
            {isPreview && (
              <span className="rounded-full border border-brand-border bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand-strong">
                Preview
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-[#6B7280]">{siteSubtitle}</p>
        </div>

        {/* Keycloak OIDC Member Login */}
        {oidcEnabled && (
          <div className="space-y-4">
            {errorMsg && !showAdminForm && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C]"
              >
                <WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="button"
              disabled={oidcStarting}
              onClick={handleOidcLogin}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-brand-on transition-colors hover:bg-brand-hover disabled:opacity-60"
            >
              <SignIn size={18} aria-hidden="true" />
              <span>{oidcStarting ? '正在跳转 Keycloak...' : publicConfig.oidc.button_label || '使用 Keycloak 登录'}</span>
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-1 border-t border-[#E5E7EB]" />
              <button
                type="button"
                onClick={() => setShowAdminForm((v) => !v)}
                className="px-3 text-xs font-medium text-[#6B7280] hover:text-[#111827]"
              >
                {showAdminForm ? '收起管理员登录' : '管理员账号登录'}
              </button>
              <div className="flex-1 border-t border-[#E5E7EB]" />
            </div>
          </div>
        )}

        {!oidcEnabled && (
          <div className="mb-4 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-2.5 text-xs text-[#4B5563]">
            <div className="flex items-start gap-2">
              <ShieldCheck size={16} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
              <div>
                <p className="font-medium text-[#111827]">管理员初始化入口</p>
                <p className="mt-0.5 text-[#6B7280]">
                  尚未启用 Keycloak 成员登录。请先使用内置管理员账号登录后，在「系统设置」中配置 Keycloak OIDC。
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Admin Password Form */}
        {showAdminForm && (
          <form onSubmit={handleAdminSubmit} className="space-y-4">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C]"
              >
                <WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div>
              <label htmlFor="admin-username" className="mb-1.5 block text-xs font-medium text-[#374151]">
                管理员账号
              </label>
              <input
                id="admin-username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="输入管理员账号"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="admin-password" className="mb-1.5 block text-xs font-medium text-[#374151]">
                密码
              </label>
              <input
                id="admin-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入密码"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-brand focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors ${
                oidcEnabled
                  ? 'border border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#FAFAFA]'
                  : 'bg-brand text-brand-on hover:bg-brand-hover'
              } disabled:opacity-60`}
            >
              <Key size={16} aria-hidden="true" />
              <span>{submitting ? '登录中...' : '管理员登录'}</span>
            </button>

            {isPreview && (
              <p className="text-center text-xs text-[#9CA3AF]">
                Preview 预览模式默认账密：<code className="rounded bg-[#F3F4F6] px-1.5 py-0.5 text-[#374151]">admin / admin</code>
              </p>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
