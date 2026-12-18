import {
  ArrowLeft,
  Check,
  FloppyDisk,
  MagnifyingGlass,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiClientError } from '../lib/api';
import {
  fromDateTimeLocalValue,
  getInitials,
  renderSafeMarkdown,
  toDateTimeLocalValue,
} from '../lib/format';
import type { ManagedUser, TaskStatus } from '../types/api';

type StatusMode = 'auto' | TaskStatus;

export function TaskFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const navigate = useNavigate();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [mdTab, setMdTab] = useState<'edit' | 'preview'>('edit');
  const [statusMode, setStatusMode] = useState<StatusMode>('auto');
  const [dueAtStr, setDueAtStr] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [loadingInit, setLoadingInit] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [usersRes, taskData] = await Promise.all([
          api.listUsers({ limit: 100, role: 'user', status: 'active' }),
          isEdit && id ? api.getTask(id) : Promise.resolve(null),
        ]);
        if (!active) return;

        setUsers(usersRes.data.filter((u) => u.role === 'user' && u.status === 'active'));

        if (taskData) {
          setTitle(taskData.title);
          setDescription(taskData.description);
          setDueAtStr(toDateTimeLocalValue(taskData.due_at));
          setSelectedIds(taskData.assignees.map((u) => u.id));
          setStatusMode(taskData.status === 'completed' ? 'completed' : 'auto');
        }
      } catch (err) {
        if (active) {
          setErrorMsg(err instanceof ApiClientError ? err.message : '加载表单数据失败');
        }
      } finally {
        if (active) setLoadingInit(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isEdit, id]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.display_name.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.email?.toLowerCase().includes(q) ?? false),
    );
  }, [users, userSearch]);

  const selectedUsers = useMemo(() => {
    const byId = new Map(users.map((u) => [u.id, u]));
    return selectedIds
      .map((uid) => byId.get(uid))
      .filter((u): u is ManagedUser => Boolean(u));
  }, [users, selectedIds]);

  const toggleUser = (uid: string) => {
    setSelectedIds((prev) =>
      prev.includes(uid) ? prev.filter((item) => item !== uid) : [...prev, uid],
    );
  };

  const previewHtml = useMemo(() => renderSafeMarkdown(description), [description]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!title.trim()) {
      setErrorMsg('请填写任务标题');
      return;
    }

    setSubmitting(true);
    try {
      const payload: {
        title: string;
        description: string;
        due_at: number | null;
        assignee_ids: string[];
        status?: TaskStatus;
      } = {
        title: title.trim(),
        description,
        due_at: fromDateTimeLocalValue(dueAtStr),
        assignee_ids: selectedIds,
      };
      if (statusMode !== 'auto') {
        payload.status = statusMode;
      }

      if (isEdit && id) {
        const updated = await api.updateTask(id, payload);
        navigate(`/tasks/${updated.id}`, { replace: true });
      } else {
        const created = await api.createTask(payload);
        navigate(`/tasks/${created.id}`, { replace: true });
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '保存任务失败');
      setSubmitting(false);
    }
  };

  const backHref = isEdit && id ? `/tasks/${id}` : '/tasks';

  if (loadingInit) {
    return (
      <div className="space-y-4">
        <div className="h-5 w-40 animate-pulse rounded bg-[#F3F4F6]" />
        <div className="h-96 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FAFAFA]" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      {/* Breadcrumb */}
      <nav aria-label="面包屑" className="mb-4 flex items-center gap-2 text-xs text-[#6B7280]">
        <Link
          to={backHref}
          className="inline-flex items-center gap-1 font-medium text-[#4B5563] hover:text-[#111827]"
        >
          <ArrowLeft size={13} aria-hidden="true" />
          <span>{isEdit ? '返回任务详情' : '任务首页'}</span>
        </Link>
        <span className="text-[#D1D5DB]">/</span>
        <span className="text-[#111827]">{isEdit ? '编辑任务' : '发布新任务'}</span>
      </nav>

      {/* Page Header */}
      <div className="mb-6 flex flex-col gap-4 border-b border-[#F3F4F6] pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111827]">
            {isEdit ? '编辑任务' : '发布新任务'}
          </h1>
          <p className="mt-1 text-sm text-[#6B7280]">
            未选择指派人时默认进入「招募中」，指派成员后默认进入「已分配」
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Link
            to={backHref}
            className="rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-medium text-[#374151] transition-colors hover:bg-[#FAFAFA]"
          >
            取消
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F38020] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#E06D10] disabled:opacity-60"
          >
            <FloppyDisk size={16} aria-hidden="true" />
            <span>{submitting ? '保存中...' : isEdit ? '保存修改' : '发布任务'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]"
        >
          <WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 2-Column Full Page Form */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Title & Markdown Editor */}
        <section className="rounded-xl border border-[#E5E7EB] bg-white lg:col-span-8">
          <div className="border-b border-[#F3F4F6] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[#111827]">任务内容</h2>
          </div>

          <div className="space-y-5 p-5">
            <div>
              <label htmlFor="task-title" className="mb-1.5 block text-xs font-medium text-[#374151]">
                任务标题 *
              </label>
              <input
                id="task-title"
                type="text"
                required
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：宣传片 3D 场景渲染"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#F38020] focus:outline-none"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="task-desc" className="text-xs font-medium text-[#374151]">
                  任务说明（支持 Markdown）
                </label>
                <div className="inline-flex rounded-md border border-[#E5E7EB] bg-[#FAFAFA] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setMdTab('edit')}
                    className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
                      mdTab === 'edit' ? 'bg-white text-[#111827] shadow-2xs' : 'text-[#6B7280]'
                    }`}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => setMdTab('preview')}
                    className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
                      mdTab === 'preview' ? 'bg-white text-[#111827] shadow-2xs' : 'text-[#6B7280]'
                    }`}
                  >
                    预览
                  </button>
                </div>
              </div>

              {mdTab === 'edit' ? (
                <textarea
                  id="task-desc"
                  rows={14}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="填写任务目标、参考规范、交付要求等..."
                  className="w-full resize-y rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5 font-mono text-sm leading-relaxed text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#F38020] focus:outline-none"
                />
              ) : (
                <div className="min-h-[320px] rounded-lg border border-[#E5E7EB] bg-[#FAFAFA]/50 px-4 py-3">
                  {previewHtml ? (
                    <div
                      className="task-markdown"
                      dangerouslySetInnerHTML={{ __html: previewHtml }}
                    />
                  ) : (
                    <p className="text-xs text-[#9CA3AF]">暂无内容可预览</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Right: Attributes & Assignees */}
        <div className="space-y-6 lg:col-span-4">
          {/* Task Attributes Card */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white">
            <div className="border-b border-[#F3F4F6] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#111827]">任务属性</h2>
            </div>
            <div className="space-y-4 p-5">
              <div>
                <label htmlFor="task-status" className="mb-1.5 block text-xs font-medium text-[#374151]">
                  任务状态
                </label>
                <select
                  id="task-status"
                  value={statusMode}
                  onChange={(e) => setStatusMode(e.target.value as StatusMode)}
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#F38020] focus:outline-none"
                >
                  <option value="auto">
                    自动判定（当前将设为：{selectedIds.length > 0 ? '已分配' : '招募中'}）
                  </option>
                  <option value="recruiting">招募中（手动保持招募）</option>
                  <option value="assigned">已分配</option>
                  <option value="completed">已完成（从任务面板下架）</option>
                </select>
              </div>

              <div>
                <label htmlFor="task-due" className="mb-1.5 block text-xs font-medium text-[#374151]">
                  截止时间（可选）
                </label>
                <input
                  id="task-due"
                  type="datetime-local"
                  value={dueAtStr}
                  onChange={(e) => setDueAtStr(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] tabular-nums focus:border-[#F38020] focus:outline-none"
                />
                {dueAtStr && (
                  <button
                    type="button"
                    onClick={() => setDueAtStr('')}
                    className="mt-1.5 text-xs text-[#6B7280] hover:text-[#111827]"
                  >
                    清空截止时间（改为长期有效）
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Assignees Multi-Select Card */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white">
            <div className="border-b border-[#F3F4F6] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#111827]">
                指派参与人 ({selectedIds.length})
              </h2>
            </div>
            <div className="p-4">
              {/* Selected chips */}
              {selectedUsers.length > 0 ? (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {selectedUsers.map((u) => (
                    <span
                      key={u.id}
                      className="inline-flex items-center gap-1 rounded-full border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 text-xs font-medium text-[#C2410C]"
                    >
                      <span>{u.display_name}</span>
                      <button
                        type="button"
                        onClick={() => toggleUser(u.id)}
                        aria-label={`移除 ${u.display_name}`}
                        className="hover:text-[#7C2D12]"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mb-3 text-xs text-[#9CA3AF]">
                  未勾选成员时，发布后默认自动处于「招募中」状态
                </p>
              )}

              {/* Search box */}
              <div className="relative mb-2.5">
                <MagnifyingGlass
                  size={14}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
                />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="搜索工作室成员..."
                  aria-label="搜索工作室成员"
                  className="w-full rounded-md border border-[#E5E7EB] bg-[#FAFAFA] py-1.5 pl-8 pr-3 text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#F38020] focus:bg-white focus:outline-none"
                />
              </div>

              {/* Scrollable member checklist */}
              <div className="max-h-64 divide-y divide-[#F3F4F6] overflow-y-auto rounded-lg border border-[#E5E7EB]">
                {filteredUsers.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-[#9CA3AF]">
                    {users.length === 0 ? '暂无已通过 Keycloak 登录的成员' : '无匹配成员'}
                  </p>
                ) : (
                  filteredUsers.map((u) => {
                    const checked = selectedIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => toggleUser(u.id)}
                        className={`flex w-full items-center justify-between px-3 py-2 text-left transition-colors ${
                          checked ? 'bg-[#FFF7ED]/70' : 'bg-white hover:bg-[#FAFAFA]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F3F4F6] text-[11px] font-semibold text-[#374151]">
                            {getInitials(u.display_name || u.username)}
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-medium text-[#111827]">
                              {u.display_name}
                            </span>
                            <span className="block truncate text-[11px] text-[#9CA3AF]">
                              @{u.username}
                            </span>
                          </span>
                        </span>
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            checked
                              ? 'border-[#F38020] bg-[#F38020] text-white'
                              : 'border-[#D1D5DB] bg-white'
                          }`}
                        >
                          {checked && <Check size={11} weight="bold" aria-hidden="true" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </form>
  );
}
