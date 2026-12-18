import { ArrowLeft, CheckCircle, Key, ShieldWarning, WarningCircle } from '@phosphor-icons/react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api, ApiClientError } from '../lib/api';

export function SetupCredentialsPage() {
  const { publicConfig, user, requireCredentialSetup, setAuthSession, logout } = useApp();
  const navigate = useNavigate();

  const isProd = publicConfig.env_mode === 'production';
  const [currentPassword, setCurrentPassword] = useState('');
  const [newUsername, setNewUsername] = useState(
    user?.username && user.username !== 'admin' ? user.username : '',
  );
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState(user?.display_name ?? '系统管理员');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (newPassword !== confirmPassword) {
      setErrorMsg('两次输入的新密码不一致');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.setupAdminCredentials({
        current_password: currentPassword,
        new_username: newUsername.trim(),
        new_password: newPassword,
        display_name: displayName.trim() || undefined,
      });
      setAuthSession(res.user, false);
      navigate('/tasks', { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '修改失败，请检查输入');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAFAFA] px-4 py-12">
      <div className="w-full max-w-[460px] rounded-xl border border-[#E5E7EB] bg-white p-7 shadow-xs">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFF7ED] text-[#F38020]">
                {requireCredentialSetup ? <ShieldWarning size={20} /> : <Key size={20} />}
              </span>
              <h1 className="text-lg font-semibold text-[#111827]">
                {requireCredentialSetup ? '首次登录安全初始化' : '修改管理员账号与密码'}
              </h1>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#6B7280]">
              {requireCredentialSetup
                ? '当前为生产环境（production），首次使用默认账号登录后必须修改管理员登录名与密码，完成后方可进入系统。'
                : '修改完成后，旧的管理员会话将自动失效并使用新凭证重新登录。'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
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
            <label htmlFor="cur-pwd" className="mb-1.5 block text-xs font-medium text-[#374151]">
              当前密码 *
            </label>
            <input
              id="cur-pwd"
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder={requireCredentialSetup ? '默认密码为 admin' : '输入当前密码'}
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#F38020] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="new-user" className="mb-1.5 block text-xs font-medium text-[#374151]">
                新登录账号 *
              </label>
              <input
                id="new-user"
                type="text"
                required
                autoComplete="username"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder={isProd ? '不可为 admin' : '新账号名'}
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#F38020] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="disp-name" className="mb-1.5 block text-xs font-medium text-[#374151]">
                显示名称
              </label>
              <input
                id="disp-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="系统管理员"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#F38020] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="new-pwd" className="mb-1.5 block text-xs font-medium text-[#374151]">
              新密码 * {isProd && <span className="font-normal text-[#9CA3AF]">(至少 8 位，不可为 admin)</span>}
            </label>
            <input
              id="new-pwd"
              type="password"
              required
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="输入新密码"
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#F38020] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="confirm-pwd" className="mb-1.5 block text-xs font-medium text-[#374151]">
              确认新密码 *
            </label>
            <input
              id="confirm-pwd"
              type="password"
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="再次输入新密码"
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#F38020] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#F38020] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#E06D10] disabled:opacity-60"
          >
            <CheckCircle size={18} aria-hidden="true" />
            <span>{submitting ? '保存中...' : '确认修改并进入面板'}</span>
          </button>
        </form>

        <div className="mt-5 flex items-center justify-between border-t border-[#F3F4F6] pt-4 text-xs">
          {!requireCredentialSetup ? (
            <Link
              to="/tasks"
              className="inline-flex items-center gap-1 font-medium text-[#4B5563] hover:text-[#111827]"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>返回面板</span>
            </Link>
          ) : (
            <span className="text-[#9CA3AF]">修改后即刻生效</span>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            className="font-medium text-[#6B7280] hover:text-[#B91C1C]"
          >
            退出登录
          </button>
        </div>
      </div>
    </div>
  );
}
