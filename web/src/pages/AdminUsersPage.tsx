import {
  CaretUpDown,
  Check,
  MagnifyingGlass,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiClientError } from '../lib/api';
import { formatDateTime, getInitials } from '../lib/format';
import type { ManagedUser, PermissionName } from '../types/api';

export function AdminUsersPage() {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.listUsers({
        role: 'user',
        status: statusFilter === 'all' ? undefined : statusFilter,
        q: q.trim() || undefined,
        limit: 100,
      });
      setUsers(res.data);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '加载用户列表失败');
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadUsers();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  const togglePermission = async (user: ManagedUser, perm: PermissionName) => {
    setSavingId(user.id);
    setErrorMsg('');
    const has = user.permissions.includes(perm);
    const nextPerms: PermissionName[] = has
      ? user.permissions.filter((p) => p !== perm)
      : [...user.permissions, perm];

    try {
      const updated = await api.updateUser(user.id, { permissions: nextPerms });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '更新权限失败');
    } finally {
      setSavingId(null);
    }
  };

  const toggleStatus = async (user: ManagedUser) => {
    setSavingId(user.id);
    setErrorMsg('');
    const nextStatus = user.status === 'active' ? 'disabled' : 'active';
    try {
      const updated = await api.updateUser(user.id, { status: nextStatus });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '更新账号状态失败');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <div className="flex items-center gap-2.5">
          <UsersThree size={24} className="text-[#111827]" aria-hidden="true" />
          <h1 className="text-2xl font-semibold tracking-tight text-[#111827]">用户与权限</h1>
        </div>
        <p className="mt-1 text-sm text-[#6B7280]">
          通过 Keycloak 登录过的成员会自动出现在此列表；可向成员授予全局任务管理或资源发放权限（修改即刻生效）
        </p>
      </div>

      {/* Filter Bar */}
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[220px] flex-1 max-w-md">
          <MagnifyingGlass
            size={16}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
          />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索成员姓名、账号或邮箱..."
            aria-label="搜索成员"
            className="w-full rounded-lg border border-[#E5E7EB] bg-white py-2 pl-9 pr-3 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#F38020] focus:outline-none"
          />
        </div>

        <div className="relative">
          <select
            aria-label="按账号状态筛选"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'disabled')}
            className="appearance-none rounded-lg border border-[#E5E7EB] bg-white py-2 pl-3 pr-8 text-sm font-medium text-[#374151] focus:border-[#F38020] focus:outline-none"
          >
            <option value="all">状态：全部成员</option>
            <option value="active">状态：已启用</option>
            <option value="disabled">状态：已禁用</option>
          </select>
          <CaretUpDown
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280]"
          />
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mb-4 flex items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]"
        >
          <WarningCircle size={16} aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Clean White Bordered Table */}
      <div className="overflow-x-auto rounded-xl border border-[#E5E7EB] bg-white">
        <table className="w-full min-w-[680px] text-left text-sm">
          <thead>
            <tr className="border-b border-[#E5E7EB] bg-[#FAFAFA] text-xs font-medium text-[#6B7280]">
              <th className="px-5 py-3">成员</th>
              <th className="px-4 py-3">任务管理权限</th>
              <th className="px-4 py-3">资源发放权限</th>
              <th className="px-4 py-3">最近登录</th>
              <th className="px-5 py-3 text-right">账号状态</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F3F4F6]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-5 py-10 text-center text-xs text-[#9CA3AF]">
                  正在加载成员列表...
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-5 py-12 text-center text-xs text-[#9CA3AF]">
                  暂无 Keycloak 成员记录（请先配置 Keycloak 并让成员登录后即可在此授权）
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const busy = savingId === u.id;
                const hasTask = u.permissions.includes('task:manage');
                const hasRes = u.permissions.includes('resource:manage');
                return (
                  <tr key={u.id} className="transition-colors hover:bg-[#FAFAFA]/70">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F3F4F6] text-xs font-semibold text-[#374151]">
                          {getInitials(u.display_name || u.username)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[#111827]">{u.display_name}</p>
                          <p className="truncate text-xs text-[#6B7280]">
                            @{u.username}
                            {u.email ? ` · ${u.email}` : ''}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => togglePermission(u, 'task:manage')}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                          hasTask
                            ? 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                            : 'border-[#E5E7EB] bg-white text-[#6B7280] hover:border-[#D1D5DB]'
                        }`}
                      >
                        {hasTask && <Check size={12} weight="bold" aria-hidden="true" />}
                        <span>{hasTask ? '已授权 (全局)' : '未授权'}</span>
                      </button>
                    </td>

                    <td className="px-4 py-3.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => togglePermission(u, 'resource:manage')}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                          hasRes
                            ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'border-[#E5E7EB] bg-white text-[#6B7280] hover:border-[#D1D5DB]'
                        }`}
                      >
                        {hasRes && <Check size={12} weight="bold" aria-hidden="true" />}
                        <span>{hasRes ? '已授权 (全局)' : '未授权'}</span>
                      </button>
                    </td>

                    <td className="px-4 py-3.5 text-xs text-[#6B7280] tabular-nums">
                      {formatDateTime(u.last_login_at)}
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => toggleStatus(u)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                          u.status === 'active'
                            ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#B91C1C]'
                            : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:border-[#BBF7D0] hover:bg-[#F0FDF4] hover:text-[#15803D]'
                        }`}
                      >
                        {u.status === 'active' ? '正常（点击禁用）' : '已禁用（点击启用）'}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
