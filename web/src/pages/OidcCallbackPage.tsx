import { ArrowLeft, Cube, WarningCircle } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api, ApiClientError } from '../lib/api';
import { consumePkceSession } from '../lib/pkce';

export function OidcCallbackPage() {
  const { publicConfig, setAuthSession } = useApp();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [statusText, setStatusText] = useState('正在通过 Keycloak 校验身份...');
  const [errorMsg, setErrorMsg] = useState('');
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    (async () => {
      const oauthError = searchParams.get('error');
      if (oauthError) {
        setErrorMsg(
          searchParams.get('error_description') || `Keycloak 认证被拒绝: ${oauthError}`,
        );
        return;
      }

      const code = searchParams.get('code');
      const returnedState = searchParams.get('state');
      const session = consumePkceSession();

      if (!code || !returnedState || !session) {
        setErrorMsg('登录回调参数缺失或会话已过期，请返回登录页重试');
        return;
      }

      if (session.state !== returnedState) {
        setErrorMsg('OIDC state 校验不匹配，请重新发起登录');
        return;
      }

      if (Date.now() - session.created_at > 10 * 60 * 1000) {
        setErrorMsg('登录流程已超时，请重新发起登录');
        return;
      }

      try {
        setStatusText('正在向 Keycloak 换取身份令牌...');
        const form = new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: session.redirect_uri,
          client_id: session.client_id,
          code_verifier: session.code_verifier,
        });

        let tokenRes: Response;
        try {
          tokenRes = await fetch(session.token_endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
            },
            body: form.toString(),
          });
        } catch {
          setErrorMsg(
            '浏览器无法连接 Keycloak Token 端点，请确认 Keycloak 的 Web origins 已放行当前域名',
          );
          return;
        }

        const tokenBody = (await tokenRes.json().catch(() => null)) as {
          id_token?: string;
          error?: string;
          error_description?: string;
        } | null;

        if (!tokenRes.ok || !tokenBody?.id_token) {
          setErrorMsg(
            tokenBody?.error_description ||
              tokenBody?.error ||
              `Keycloak Token 换取失败 (${tokenRes.status})，请确认已关闭 Client authentication (Public Client)`,
          );
          return;
        }

        setStatusText('正在验证令牌签名并建立登录会话...');
        const exchanged = await api.oidcPkceExchange(tokenBody.id_token);
        setAuthSession(exchanged.user, false);

        const target =
          session.redirect_to.startsWith('/') && !session.redirect_to.startsWith('//')
            ? session.redirect_to
            : '/tasks';
        navigate(target, { replace: true });
      } catch (err) {
        setErrorMsg(err instanceof ApiClientError ? err.message : '身份验证失败，请重试');
      }
    })();
  }, [searchParams, navigate, setAuthSession]);

  const siteName = publicConfig.site.site_name || '101taskmgr';

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAFAFA] px-4 py-12">
      <div className="w-full max-w-[420px] rounded-xl border border-[#E5E7EB] bg-white p-7 text-center shadow-xs">
        <div className="mb-4 flex justify-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand text-brand-on">
            <Cube size={24} weight="fill" aria-hidden="true" />
          </span>
        </div>
        <h1 className="text-lg font-semibold text-[#111827]">{siteName}</h1>

        {!errorMsg ? (
          <div className="mt-5 flex flex-col items-center gap-3">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#E5E7EB] border-t-brand" />
            <p className="text-sm text-[#6B7280]">{statusText}</p>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-left text-xs text-[#B91C1C]"
            >
              <WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
            <Link
              to="/login"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-brand-on hover:bg-brand-hover"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              <span>返回登录页重试</span>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
