import {
  CalendarBlank,
  CaretUpDown,
  Cpu,
  LinkSimple,
  PencilSimple,
  Plus,
  X,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { GrantStatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { api, ApiClientError } from '../lib/api';
import { formatDate } from '../lib/format';
import type { GrantStatus, ManagedUser, ResourceGrantItem } from '../types/api';

type ResourceScope = 'mine' | 'all';

export function ResourcesPage() {
  const { canManageResources } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawScope = searchParams.get('scope') as ResourceScope | null;
  const scope: ResourceScope = canManageResources
    ? rawScope === 'mine'
      ? 'mine'
      : 'all'
    : 'mine';
  const status = (searchParams.get('status') || '') as GrantStatus | '';
  const recipientId = canManageResources ? searchParams.get('recipient_id') || '' : '';

  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [grants, setGrants] = useState<ResourceGrantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!canManageResources) return;
    api
      .listUsers({ limit: 100, role: 'user', status: 'active' })
      .then((res) => setUsers(res.data))
      .catch(() => setUsers([]));
  }, [canManageResources]);

  const updateParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, val] of Object.entries(patch)) {
      if (!val) next.delete(key);
      else next.set(key, val);
    }
    if (next.get('scope') === 'mine') {
      next.delete('recipient_id');
    }
    setSearchParams(next, { replace: true });
  };

  const loadGrants = useCallback(
    async (cursor?: string | null) => {
      const isAppend = Boolean(cursor);
      if (isAppend) setLoadingMore(true);
      else setLoading(true);
      setErrorMsg('');

      try {
        const res = await api.listResourceGrants({
          scope,
          status: status || undefined,
          recipient_id: scope === 'all' && recipientId ? recipientId : undefined,
          limit: 20,
          cursor,
        });
        setGrants((prev) => (isAppend ? [...prev, ...res.data] : res.data));
        setHasMore(Boolean(res.meta?.has_more));
        setNextCursor(res.meta?.next_cursor ?? null);
      } catch (err) {
        setErrorMsg(err instanceof ApiClientError ? err.message : '加载资源发放记录失败');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [scope, status, recipientId],
  );

  useEffect(() => {
    loadGrants(null);
  }, [loadGrants]);

  const hasFilters = Boolean(
    status || recipientId || (canManageResources && scope === 'mine'),
  );

  return (
    <div>
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <Cpu size={24} className="text-[#111827]" aria-hidden="true" />
            <h1 className="text-2xl font-semibold tracking-tight text-[#111827]">资源发放</h1>
          </div>
          <p className="mt-1 text-sm text-[#6B7280]">
            {canManageResources
              ? '管理工作室 AI 额度、算力显卡等资源分发台账，可独立登记或关联任务'
              : '查看已发放给我的 AI 额度、算力显卡等资源登记记录'}
          </p>
        </div>

        {canManageResources && (
          <Link
            to="/resources/new"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#F38020] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#E06D10]"
          >
            <Plus size={16} weight="bold" aria-hidden="true" />
            <span>登记发放</span>
          </Link>
        )}
      </div>

      {/* Filter Bar */}
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        {canManageResources && (
          <div className="relative">
            <select
              aria-label="台账视图"
              value={scope}
              onChange={(e) => updateParam({ scope: e.target.value })}
              className="appearance-none rounded-lg border border-[#E5E7EB] bg-white py-2 pl-3 pr-8 text-sm font-medium text-[#374151] transition-colors hover:border-[#D1D5DB] focus:border-[#F38020] focus:outline-none"
            >
              <option value="all">视图：全局台账</option>
              <option value="mine">视图：我收到的资源</option>
            </select>
            <CaretUpDown
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280]"
            />
          </div>
        )}

        <div className="relative">
          <select
            aria-label="按状态筛选"
            value={status}
            onChange={(e) => updateParam({ status: e.target.value || null })}
            className="appearance-none rounded-lg border border-[#E5E7EB] bg-white py-2 pl-3 pr-8 text-sm font-medium text-[#374151] transition-colors hover:border-[#D1D5DB] focus:border-[#F38020] focus:outline-none"
          >
            <option value="">状态：全部状态</option>
            <option value="active">状态：生效中</option>
            <option value="expired">状态：已到期</option>
            <option value="revoked">状态：已收回</option>
          </select>
          <CaretUpDown
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280]"
          />
        </div>

        {canManageResources && scope === 'all' && (
          <div className="relative">
            <select
              aria-label="按接收人筛选"
              value={recipientId}
              onChange={(e) => updateParam({ recipient_id: e.target.value || null })}
              className="max-w-[200px] appearance-none truncate rounded-lg border border-[#E5E7EB] bg-white py-2 pl-3 pr-8 text-sm font-medium text-[#374151] transition-colors hover:border-[#D1D5DB] focus:border-[#F38020] focus:outline-none"
            >
              <option value="">接收人：全部成员</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  接收人：{u.display_name}
                </option>
              ))}
            </select>
            <CaretUpDown
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280]"
            />
          </div>
        )}

        {hasFilters && (
          <button
            type="button"
            onClick={() => setSearchParams({}, { replace: true })}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2 text-xs font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]"
          >
            <X size={13} aria-hidden="true" />
            <span>重置</span>
          </button>
        )}
      </div>

      {/* Count Line */}
      <div className="mb-4 text-xs text-[#6B7280] tabular-nums">
        {loading ? '正在加载资源记录...' : `当前显示 ${grants.length} 条记录${hasMore ? '+' : ''}`}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
        >
          {errorMsg}
        </div>
      )}

      {/* Resource Cards */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="h-44 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FAFAFA]"
            />
          ))}
        </div>
      ) : grants.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFAFA]/60 px-6 py-16 text-center">
          <Cpu size={36} className="mb-3 text-[#9CA3AF]" aria-hidden="true" />
          <p className="text-sm font-medium text-[#111827]">暂无资源发放记录</p>
          <p className="mt-1 text-xs text-[#6B7280]">
            {canManageResources
              ? '点击右上角「登记发放」记录工作室资源分配情况'
              : '管理员或授权成员为你登记资源后将会展示在这里'}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {grants.map((grant) => (
              <article
                key={grant.id}
                className="flex flex-col rounded-xl border border-[#E5E7EB] bg-white p-5 transition-all duration-150 hover:border-[#D1D5DB] hover:shadow-[0_2px_10px_rgba(0,0,0,0.04)]"
              >
                {/* Top Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] text-[#374151]">
                      <Cpu size={18} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-[15px] font-semibold text-[#111827]">
                        {grant.title}
                      </h2>
                      <p className="mt-0.5 text-xs text-[#6B7280]">
                        接收人：<span className="font-medium text-[#374151]">{grant.recipient.display_name}</span>
                        <span className="mx-1.5 text-[#D1D5DB]">·</span>
                        发放人：{grant.granted_by.display_name}
                      </p>
                    </div>
                  </div>
                  <GrantStatusBadge status={grant.status} />
                </div>

                {/* Spec & Note */}
                <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                  {grant.spec && (
                    <span className="inline-flex items-center rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-xs font-medium text-[#374151]">
                      规格：{grant.spec}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-xs text-[#4B5563] tabular-nums">
                    <CalendarBlank size={12} aria-hidden="true" className="text-[#6B7280]" />
                    <span>发放于 {formatDate(grant.granted_at)}</span>
                  </span>
                </div>

                {grant.note && (
                  <p className="mt-3 line-clamp-2 text-xs leading-5 text-[#4B5563]">{grant.note}</p>
                )}

                {/* Linked Tasks */}
                <div className="mt-4 flex-1 border-t border-[#F3F4F6] pt-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="inline-flex items-center gap-1 text-[#9CA3AF]">
                      <LinkSimple size={13} aria-hidden="true" />
                      <span>关联任务：</span>
                    </span>
                    {grant.tasks.length === 0 ? (
                      <span className="text-[#9CA3AF]">无（独立登记）</span>
                    ) : (
                      grant.tasks.map((t) => (
                        <Link
                          key={t.id}
                          to={`/tasks/${t.id}`}
                          className="max-w-[200px] truncate rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-0.5 text-xs font-medium text-[#374151] transition-colors hover:border-[#F38020] hover:text-[#F38020]"
                        >
                          {t.title}
                        </Link>
                      ))
                    )}
                  </div>
                </div>

                {/* Card Footer */}
                <div className="mt-3 flex items-center justify-between pt-2 text-xs">
                  <span className="text-[#6B7280] tabular-nums">
                    {grant.expires_at ? `有效期至 ${formatDate(grant.expires_at)}` : '长期有效'}
                  </span>
                  {canManageResources && (
                    <Link
                      to={`/resources/${grant.id}/edit`}
                      className="inline-flex items-center gap-1 font-medium text-[#374151] hover:text-[#F38020]"
                    >
                      <PencilSimple size={13} aria-hidden="true" />
                      <span>编辑</span>
                    </Link>
                  )}
                </div>
              </article>
            ))}
          </div>

          {hasMore && nextCursor && (
            <div className="mt-6 flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => loadGrants(nextCursor)}
                className="rounded-lg border border-[#E5E7EB] bg-white px-5 py-2 text-sm font-medium text-[#374151] hover:bg-[#FAFAFA] disabled:opacity-60"
              >
                {loadingMore ? '加载中...' : '加载更多记录'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
