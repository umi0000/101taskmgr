import {
  ArrowRight,
  CalendarBlank,
  CaretUpDown,
  ClipboardText,
  MagnifyingGlass,
  Plus,
  SquaresFour,
  Users,
  X,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { TaskStatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { api, ApiClientError } from '../lib/api';
import { formatShortDate, renderSafeMarkdown } from '../lib/format';
import type { TaskItem, TaskStatus, UserBrief } from '../types/api';

type TaskScope = 'board' | 'mine' | 'all';

export function TasksPage() {
  const { canManageTasks } = useApp();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawScope = searchParams.get('scope') as TaskScope | null;
  const scope: TaskScope =
    rawScope === 'mine' || (rawScope === 'all' && canManageTasks) ? rawScope : 'board';
  const status = (searchParams.get('status') || '') as TaskStatus | '';
  const createdBy = searchParams.get('created_by') || '';
  const urlQ = searchParams.get('q') || '';

  const [searchInput, setSearchInput] = useState(urlQ);
  const [publishers, setPublishers] = useState<UserBrief[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Keep input synced when sidebar quick search updates URL
  useEffect(() => {
    setSearchInput(urlQ);
  }, [urlQ]);

  useEffect(() => {
    api
      .listTaskPublishers()
      .then(setPublishers)
      .catch(() => setPublishers([]));
  }, []);

  const updateParam = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams);
      for (const [key, val] of Object.entries(patch)) {
        if (!val) next.delete(key);
        else next.set(key, val);
      }
      // Guard: board scope cannot filter completed tasks
      if ((next.get('scope') || 'board') === 'board' && next.get('status') === 'completed') {
        next.delete('status');
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // Debounce search input -> URL q param
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === urlQ) return;
    const timer = window.setTimeout(() => {
      updateParam({ q: trimmed || null });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput, urlQ, updateParam]);

  const loadTasks = useCallback(
    async (cursor?: string | null) => {
      const isAppend = Boolean(cursor);
      if (isAppend) setLoadingMore(true);
      else setLoading(true);
      setErrorMsg('');

      try {
        const res = await api.listTasks({
          scope,
          status: status || undefined,
          created_by: createdBy || undefined,
          q: urlQ || undefined,
          limit: 18,
          cursor,
        });
        setTasks((prev) => (isAppend ? [...prev, ...res.data] : res.data));
        setHasMore(Boolean(res.meta?.has_more));
        setNextCursor(res.meta?.next_cursor ?? null);
      } catch (err) {
        setErrorMsg(err instanceof ApiClientError ? err.message : '加载任务列表失败');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [scope, status, createdBy, urlQ],
  );

  useEffect(() => {
    loadTasks(null);
  }, [loadTasks]);

  const hasActiveFilters = Boolean(status || createdBy || urlQ || scope !== 'board');

  const clearFilters = () => {
    setSearchInput('');
    setSearchParams({}, { replace: true });
  };

  return (
    <div>
      {/* Page Header */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <SquaresFour size={24} className="text-[#111827]" aria-hidden="true" />
            <h1 className="text-2xl font-semibold tracking-tight text-[#111827]">任务首页</h1>
          </div>
          <p className="mt-1 text-sm text-[#6B7280]">
            浏览工作室当前招募与已分配任务，或切换查看本人参与过的历史任务
          </p>
        </div>

        {canManageTasks && (
          <Link
            to="/tasks/new"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-on transition-colors hover:bg-brand-hover"
          >
            <Plus size={16} weight="bold" aria-hidden="true" />
            <span>发布任务</span>
          </Link>
        )}
      </div>

      {/* Single-Row Filter Bar (Cloudflare Models Catalog Style) */}
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[220px] flex-1">
          <MagnifyingGlass
            size={16}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
          />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜索任务标题或说明..."
            aria-label="搜索任务标题或说明"
            className="w-full rounded-lg border border-[#E5E7EB] bg-white py-2 pl-9 pr-8 text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-colors focus:border-brand focus:outline-none"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label="清空搜索词"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#4B5563]"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Scope Filter */}
        <div className="relative">
          <select
            aria-label="视图范围"
            value={scope}
            onChange={(e) => updateParam({ scope: e.target.value })}
            className="appearance-none rounded-lg border border-[#E5E7EB] bg-white py-2 pl-3 pr-8 text-sm font-medium text-[#374151] transition-colors hover:border-[#D1D5DB] focus:border-brand focus:outline-none"
          >
            <option value="board">视图：面板在架</option>
            <option value="mine">视图：我的任务 (含已完成)</option>
            {canManageTasks && <option value="all">视图：全局任务 (含已下架)</option>}
          </select>
          <CaretUpDown
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280]"
          />
        </div>

        {/* Status Filter */}
        <div className="relative">
          <select
            aria-label="按任务状态筛选"
            value={status}
            onChange={(e) => updateParam({ status: e.target.value || null })}
            className="appearance-none rounded-lg border border-[#E5E7EB] bg-white py-2 pl-3 pr-8 text-sm font-medium text-[#374151] transition-colors hover:border-[#D1D5DB] focus:border-brand focus:outline-none"
          >
            <option value="">状态：全部状态</option>
            <option value="recruiting">状态：招募中</option>
            <option value="assigned">状态：已分配</option>
            {scope !== 'board' && <option value="completed">状态：已完成</option>}
          </select>
          <CaretUpDown
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280]"
          />
        </div>

        {/* Publisher Filter */}
        <div className="relative">
          <select
            aria-label="按发布者筛选"
            value={createdBy}
            onChange={(e) => updateParam({ created_by: e.target.value || null })}
            className="max-w-[200px] appearance-none truncate rounded-lg border border-[#E5E7EB] bg-white py-2 pl-3 pr-8 text-sm font-medium text-[#374151] transition-colors hover:border-[#D1D5DB] focus:border-brand focus:outline-none"
          >
            <option value="">发布者：全部发布者</option>
            {publishers.map((p) => (
              <option key={p.id} value={p.id}>
                发布者：{p.display_name}
              </option>
            ))}
          </select>
          <CaretUpDown
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280]"
          />
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2 text-xs font-medium text-[#4B5563] transition-colors hover:bg-[#F3F4F6] hover:text-[#111827]"
          >
            <X size={13} aria-hidden="true" />
            <span>重置</span>
          </button>
        )}
      </div>

      {/* Count Line */}
      <div className="mb-4 flex items-center justify-between text-xs text-[#6B7280]">
        <span className="tabular-nums">
          {loading ? '正在加载任务...' : `当前显示 ${tasks.length} 个任务${hasMore ? '+' : ''}`}
        </span>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
        >
          {errorMsg}
        </div>
      )}

      {/* Task Card Grid (3 columns on xl, 2 on md, 1 on mobile) */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-52 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-5"
            />
          ))}
        </div>
      ) : tasks.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFAFA]/60 px-6 py-16 text-center">
          <ClipboardText size={36} className="mb-3 text-[#9CA3AF]" aria-hidden="true" />
          <p className="text-sm font-medium text-[#111827]">暂无符合条件的任务</p>
          <p className="mt-1 text-xs text-[#6B7280]">
            {hasActiveFilters ? '尝试调整上方筛选条件或关键词' : '当前面板还没有发布任务'}
          </p>
          {canManageTasks && !hasActiveFilters && (
            <Link
              to="/tasks/new"
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-medium text-brand-on hover:bg-brand-hover"
            >
              <Plus size={14} weight="bold" aria-hidden="true" />
              <span>发布第一个任务</span>
            </Link>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {tasks.map((task) => {
              const assigneeNames = task.assignees.map((u) => u.display_name);
              const assigneeSummary =
                assigneeNames.length === 0
                  ? '待指派成员'
                  : assigneeNames.length <= 2
                    ? assigneeNames.join('、')
                    : `${assigneeNames.slice(0, 2).join('、')} 等 ${assigneeNames.length} 人`;

              const renderedDesc = renderSafeMarkdown(task.description);

              return (
                <article
                  key={task.id}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('a, button')) return;
                    navigate(`/tasks/${task.id}`);
                  }}
                  className="group flex cursor-pointer flex-col rounded-xl border border-[#E5E7EB] bg-white p-5 transition-all duration-150 hover:border-[#D1D5DB] hover:shadow-[0_2px_10px_rgba(0,0,0,0.04)]"
                >
                  {/* Card Top: Icon + Title + Publisher */}
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] text-[#374151]">
                      <ClipboardText size={18} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-[15px] font-semibold text-[#111827] transition-colors group-hover:text-brand">
                        <Link to={`/tasks/${task.id}`} className="focus:outline-none">
                          {task.title}
                        </Link>
                      </h2>
                      <p className="mt-0.5 truncate text-xs text-[#6B7280]">
                        发布者：{task.created_by.display_name}
                      </p>
                    </div>
                  </div>

                  {/* Card Markdown Preview */}
                  <div className="mt-3 min-h-[2.75rem] max-h-[4.5rem] overflow-hidden">
                    {renderedDesc ? (
                      <div
                        className="task-markdown-card"
                        dangerouslySetInnerHTML={{ __html: renderedDesc }}
                      />
                    ) : (
                      <p className="text-xs leading-5 text-[#9CA3AF]">暂无任务说明</p>
                    )}
                  </div>

                  {/* Pill Chips Row */}
                  <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                    <TaskStatusBadge status={task.status} />
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-xs text-[#374151] tabular-nums">
                      <CalendarBlank size={12} aria-hidden="true" className="text-[#6B7280]" />
                      <span>{task.due_at ? `截止 ${formatShortDate(task.due_at)}` : '长期有效'}</span>
                    </span>
                  </div>

                  {/* Card Footer */}
                  <div className="mt-4 flex items-center justify-between border-t border-[#F3F4F6] pt-3.5 text-xs">
                    <span className="flex min-w-0 items-center gap-1.5 text-[#4B5563]">
                      <Users size={14} aria-hidden="true" className="shrink-0 text-[#9CA3AF]" />
                      <span className="truncate">{assigneeSummary}</span>
                    </span>
                    <Link
                      to={`/tasks/${task.id}`}
                      className="ml-2 inline-flex shrink-0 items-center gap-1 font-medium text-[#374151] transition-colors group-hover:text-brand"
                    >
                      <span>查看详情</span>
                      <ArrowRight size={13} aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>

          {hasMore && nextCursor && (
            <div className="mt-6 flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => loadTasks(nextCursor)}
                className="rounded-lg border border-[#E5E7EB] bg-white px-5 py-2 text-sm font-medium text-[#374151] transition-colors hover:border-[#D1D5DB] hover:bg-[#FAFAFA] disabled:opacity-60"
              >
                {loadingMore ? '加载中...' : '加载更多任务'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
