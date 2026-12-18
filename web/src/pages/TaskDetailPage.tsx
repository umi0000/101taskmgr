import {
  ArrowCounterClockwise,
  ArrowLeft,
  Check,
  CheckCircle,
  Copy,
  Cpu,
  PencilSimple,
  Plus,
  Trash,
  Users,
  WarningCircle,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { GrantStatusBadge, TaskStatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { api, ApiClientError } from '../lib/api';
import { formatDate, formatDateTime, getInitials, renderSafeMarkdown } from '../lib/format';
import type { TaskDetail } from '../types/api';

export function TaskDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { canManageTasks, canManageResources } = useApp();

  const [task, setTask] = useState<TaskDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedId, setCopiedId] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const loadTask = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await api.getTask(id);
      setTask(data);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '加载任务详情失败');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadTask();
  }, [loadTask]);

  const renderedHtml = useMemo(
    () => (task ? renderSafeMarkdown(task.description) : ''),
    [task],
  );

  const handleCopyId = async () => {
    if (!task) return;
    try {
      await navigator.clipboard.writeText(task.id);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleToggleCompleted = async () => {
    if (!task) return;
    setActionBusy(true);
    setErrorMsg('');
    try {
      const nextStatus =
        task.status === 'completed'
          ? task.assignees.length > 0
            ? 'assigned'
            : 'recruiting'
          : 'completed';
      await api.updateTask(task.id, { status: nextStatus });
      await loadTask();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '更新状态失败');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!task) return;
    setActionBusy(true);
    setErrorMsg('');
    try {
      await api.deleteTask(task.id);
      navigate('/tasks', { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '删除任务失败');
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-5 w-40 animate-pulse rounded bg-[#F3F4F6]" />
        <div className="h-9 w-80 animate-pulse rounded bg-[#F3F4F6]" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="h-72 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] lg:col-span-8" />
          <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] lg:col-span-4" />
        </div>
      </div>
    );
  }

  if (errorMsg && !task) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7280] hover:text-[#111827]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>返回任务首页</span>
        </button>
        <div className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-5 text-sm text-[#B91C1C]">
          <WarningCircle size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">无法查看该任务</p>
            <p className="mt-1 text-xs">{errorMsg}</p>
          </div>
        </div>
      </div>
    );
  }

  if (!task) return null;

  return (
    <div>
      {/* Breadcrumb */}
      <nav aria-label="面包屑" className="mb-4 flex items-center gap-2 text-xs text-[#6B7280]">
        <Link
          to="/tasks"
          className="inline-flex items-center gap-1 font-medium text-[#4B5563] hover:text-[#111827]"
        >
          <ArrowLeft size={13} aria-hidden="true" />
          <span>任务首页</span>
        </Link>
        <span className="text-[#D1D5DB]">/</span>
        <span className="truncate text-[#111827]">{task.title}</span>
      </nav>

      {/* Header Row */}
      <div className="mb-6 flex flex-col gap-4 border-b border-[#F3F4F6] pb-5 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-[#111827]">{task.title}</h1>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <TaskStatusBadge status={task.status} />
            <button
              type="button"
              onClick={handleCopyId}
              className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-0.5 font-mono text-[11px] text-[#6B7280] transition-colors hover:border-[#D1D5DB] hover:text-[#111827]"
            >
              {copiedId ? (
                <>
                  <Check size={12} className="text-[#16A34A]" aria-hidden="true" />
                  <span>已复制 ID</span>
                </>
              ) : (
                <>
                  <Copy size={12} aria-hidden="true" />
                  <span>{task.id}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {canManageTasks && (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/tasks/${task.id}/edit`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-medium text-[#374151] transition-colors hover:border-[#D1D5DB] hover:bg-[#FAFAFA]"
            >
              <PencilSimple size={15} aria-hidden="true" />
              <span>编辑任务</span>
            </Link>

            <button
              type="button"
              disabled={actionBusy}
              onClick={handleToggleCompleted}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors disabled:opacity-60 ${
                task.status === 'completed'
                  ? 'border border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#FAFAFA]'
                  : 'bg-[#F38020] text-white hover:bg-[#E06D10]'
              }`}
            >
              {task.status === 'completed' ? (
                <>
                  <ArrowCounterClockwise size={15} aria-hidden="true" />
                  <span>重新上架</span>
                </>
              ) : (
                <>
                  <CheckCircle size={15} aria-hidden="true" />
                  <span>标记完成下架</span>
                </>
              )}
            </button>

            {!confirmDelete ? (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-3 py-2 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEF2F2]"
              >
                <Trash size={15} aria-hidden="true" />
                <span>删除</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-xs">
                <span className="font-medium text-[#991B1B]">确认删除？</span>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={handleDelete}
                  className="rounded bg-[#DC2626] px-2 py-0.5 font-medium text-white hover:bg-[#B91C1C]"
                >
                  确认
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded px-1.5 py-0.5 text-[#4B5563] hover:text-[#111827]"
                >
                  取消
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]"
        >
          {errorMsg}
        </div>
      )}

      {/* 7:3 Two-Column Content */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Main Column */}
        <div className="space-y-6 lg:col-span-8">
          {/* Task Description Card */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white">
            <div className="border-b border-[#F3F4F6] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#111827]">任务说明</h2>
            </div>
            <div className="px-5 py-5">
              {renderedHtml ? (
                <div
                  className="task-markdown"
                  dangerouslySetInnerHTML={{ __html: renderedHtml }}
                />
              ) : (
                <p className="text-sm text-[#9CA3AF]">发布者暂未填写详细说明。</p>
              )}
            </div>
          </section>

          {/* Linked Resource Grants Card */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between border-b border-[#F3F4F6] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Cpu size={16} className="text-[#6B7280]" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[#111827]">
                  关联的资源发放 ({task.linked_resource_grants.length})
                </h2>
              </div>
              {canManageResources && (
                <Link
                  to={`/resources/new?task_id=${encodeURIComponent(task.id)}`}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#374151] transition-colors hover:border-[#D1D5DB] hover:bg-[#FAFAFA]"
                >
                  <Plus size={13} aria-hidden="true" />
                  <span>登记关联资源</span>
                </Link>
              )}
            </div>

            <div className="divide-y divide-[#F3F4F6] px-5">
              {task.linked_resource_grants.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#9CA3AF]">
                  暂无关联到此任务的资源发放记录
                </p>
              ) : (
                task.linked_resource_grants.map((grant) => (
                  <div
                    key={grant.id}
                    className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-[#111827]">{grant.title}</span>
                        <GrantStatusBadge status={grant.status} />
                        {grant.spec && (
                          <span className="rounded-full bg-[#F3F4F6] px-2 py-0.5 text-xs text-[#374151]">
                            {grant.spec}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-[#6B7280] tabular-nums">
                        接收人：{grant.recipient.display_name} · 发放于 {formatDate(grant.granted_at)}
                        {grant.expires_at ? ` · 有效期至 ${formatDate(grant.expires_at)}` : ' · 长期有效'}
                      </p>
                    </div>
                    {canManageResources && (
                      <Link
                        to={`/resources/${grant.id}/edit`}
                        className="shrink-0 text-xs font-medium text-[#4B5563] hover:text-[#F38020]"
                      >
                        编辑记录
                      </Link>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        </div>

        {/* Right Sidebar Info Cards */}
        <div className="space-y-6 lg:col-span-4">
          {/* Metadata Card */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white">
            <div className="border-b border-[#F3F4F6] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#111827]">基本信息</h2>
            </div>
            <dl className="divide-y divide-[#F3F4F6] px-5 text-xs">
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#6B7280]">当前状态</dt>
                <dd>
                  <TaskStatusBadge status={task.status} />
                </dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#6B7280]">发布者</dt>
                <dd className="font-medium text-[#111827]">{task.created_by.display_name}</dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#6B7280]">截止时间</dt>
                <dd className="font-medium text-[#111827] tabular-nums">
                  {task.due_at ? formatDateTime(task.due_at) : '长期有效'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#6B7280]">创建时间</dt>
                <dd className="text-[#4B5563] tabular-nums">{formatDateTime(task.created_at)}</dd>
              </div>
              {task.completed_at && (
                <div className="flex items-center justify-between py-3">
                  <dt className="text-[#6B7280]">完成下架时间</dt>
                  <dd className="text-[#15803D] tabular-nums">{formatDateTime(task.completed_at)}</dd>
                </div>
              )}
            </dl>
          </section>

          {/* Assignees Card */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between border-b border-[#F3F4F6] px-5 py-3.5">
              <div className="flex items-center gap-1.5">
                <Users size={15} className="text-[#6B7280]" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[#111827]">
                  参与成员 ({task.assignees.length})
                </h2>
              </div>
              {canManageTasks && (
                <Link
                  to={`/tasks/${task.id}/edit`}
                  className="text-xs font-medium text-[#F38020] hover:text-[#E06D10]"
                >
                  管理指派
                </Link>
              )}
            </div>
            <div className="px-5 py-4">
              {task.assignees.length === 0 ? (
                <p className="text-xs text-[#9CA3AF]">招募中 · 暂未指派参与成员</p>
              ) : (
                <ul className="space-y-2.5">
                  {task.assignees.map((member) => (
                    <li key={member.id} className="flex items-center gap-2.5">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F3F4F6] text-xs font-semibold text-[#374151]">
                        {getInitials(member.display_name || member.username)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-[#111827]">
                          {member.display_name}
                        </p>
                        <p className="truncate text-[11px] text-[#9CA3AF]">@{member.username}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
