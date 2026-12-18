import {
  ArrowLeft,
  Check,
  FloppyDisk,
  MagnifyingGlass,
  Trash,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { TaskStatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { api, ApiClientError } from '../lib/api';
import {
  fromDateTimeLocalValue,
  getInitials,
  toDateTimeLocalValue,
} from '../lib/format';
import type { GrantStatus, ManagedUser, TaskItem } from '../types/api';

export function ResourceFormPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const { canManageTasks } = useApp();

  const presetTaskId = searchParams.get('task_id') || '';

  const [title, setTitle] = useState('');
  const [spec, setSpec] = useState('');
  const [recipientId, setRecipientId] = useState('');
  const [status, setStatus] = useState<GrantStatus>('active');
  const [grantedAtStr, setGrantedAtStr] = useState(() => toDateTimeLocalValue(Date.now()));
  const [expiresAtStr, setExpiresAtStr] = useState('');
  const [note, setNote] = useState('');
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>(
    presetTaskId ? [presetTaskId] : [],
  );

  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [taskSearch, setTaskSearch] = useState('');
  const [loadingInit, setLoadingInit] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [usersRes, tasksRes, existingGrant] = await Promise.all([
          api.listUsers({ limit: 100, role: 'user', status: 'active' }),
          api.listTasks({ scope: canManageTasks ? 'all' : 'board', limit: 100 }),
          isEdit && id ? api.getResourceGrant(id) : Promise.resolve(null),
        ]);
        if (!active) return;

        setUsers(usersRes.data.filter((u) => u.role === 'user' && u.status === 'active'));
        setTasks(tasksRes.data);

        if (existingGrant) {
          setTitle(existingGrant.title);
          setSpec(existingGrant.spec ?? '');
          setRecipientId(existingGrant.recipient.id);
          setStatus(existingGrant.status);
          setGrantedAtStr(toDateTimeLocalValue(existingGrant.granted_at));
          setExpiresAtStr(toDateTimeLocalValue(existingGrant.expires_at));
          setNote(existingGrant.note ?? '');
          setSelectedTaskIds(existingGrant.tasks.map((t) => t.id));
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
  }, [isEdit, id, canManageTasks]);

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

  const filteredTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    if (!q) return tasks;
    return tasks.filter((t) => t.title.toLowerCase().includes(q));
  }, [tasks, taskSearch]);

  const selectedTasksMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const toggleTask = (taskId: string) => {
    setSelectedTaskIds((prev) =>
      prev.includes(taskId) ? prev.filter((item) => item !== taskId) : [...prev, taskId],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!title.trim()) {
      setErrorMsg('请填写资源名称');
      return;
    }
    if (!recipientId) {
      setErrorMsg('请在右侧选择资源接收人');
      return;
    }

    const grantedAt = fromDateTimeLocalValue(grantedAtStr) ?? Date.now();
    const expiresAt = fromDateTimeLocalValue(expiresAtStr);
    if (expiresAt !== null && expiresAt <= grantedAt) {
      setErrorMsg('到期时间必须晚于发放时间');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        title: title.trim(),
        spec: spec.trim() || null,
        recipient_id: recipientId,
        status,
        granted_at: grantedAt,
        expires_at: expiresAt,
        note: note.trim() || null,
        task_ids: selectedTaskIds,
      };

      if (isEdit && id) {
        await api.updateResourceGrant(id, payload);
      } else {
        await api.createResourceGrant(payload);
      }
      navigate('/resources', { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '保存资源发放记录失败');
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await api.deleteResourceGrant(id);
      navigate('/resources', { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : '删除失败');
      setSubmitting(false);
    }
  };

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
          to="/resources"
          className="inline-flex items-center gap-1 font-medium text-[#4B5563] hover:text-[#111827]"
        >
          <ArrowLeft size={13} aria-hidden="true" />
          <span>资源发放</span>
        </Link>
        <span className="text-[#D1D5DB]">/</span>
        <span className="text-[#111827]">{isEdit ? '编辑分发记录' : '登记资源发放'}</span>
      </nav>

      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 border-b border-[#F3F4F6] pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111827]">
            {isEdit ? '编辑资源发放记录' : '登记资源发放'}
          </h1>
          <p className="mt-1 text-sm text-[#6B7280]">
            仅登记资源分发台账，与任务系统解耦，可选关联 0 个、1 个或多个任务
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            to="/resources"
            className="rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-medium text-[#374151] hover:bg-[#FAFAFA]"
          >
            取消
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F38020] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#E06D10] disabled:opacity-60"
          >
            <FloppyDisk size={16} aria-hidden="true" />
            <span>{submitting ? '保存中...' : isEdit ? '保存修改' : '保存登记'}</span>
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
        {/* Left: Ledger Fields */}
        <section className="rounded-xl border border-[#E5E7EB] bg-white lg:col-span-7">
          <div className="border-b border-[#F3F4F6] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[#111827]">分发台账信息</h2>
          </div>

          <div className="space-y-5 p-5">
            <div>
              <label htmlFor="res-title" className="mb-1.5 block text-xs font-medium text-[#374151]">
                资源名称 *
              </label>
              <input
                id="res-title"
                type="text"
                required
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：A100-80G 显卡节点 2 号使用权 / Claude API 额度"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#F38020] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="res-spec" className="mb-1.5 block text-xs font-medium text-[#374151]">
                规格 / 额度描述（可选）
              </label>
              <input
                id="res-spec"
                type="text"
                maxLength={200}
                value={spec}
                onChange={(e) => setSpec(e.target.value)}
                placeholder="例如：$50 额度、2卡 × 7天、10M Tokens"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#F38020] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="res-granted" className="mb-1.5 block text-xs font-medium text-[#374151]">
                  发放时间
                </label>
                <input
                  id="res-granted"
                  type="datetime-local"
                  value={grantedAtStr}
                  onChange={(e) => setGrantedAtStr(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] tabular-nums focus:border-[#F38020] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="res-expires" className="mb-1.5 block text-xs font-medium text-[#374151]">
                  到期时间（留空表示长期有效）
                </label>
                <input
                  id="res-expires"
                  type="datetime-local"
                  value={expiresAtStr}
                  onChange={(e) => setExpiresAtStr(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111827] tabular-nums focus:border-[#F38020] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#374151]">当前状态</span>
              <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-1">
                {(
                  [
                    { value: 'active', label: '生效中' },
                    { value: 'expired', label: '已到期' },
                    { value: 'revoked', label: '已收回' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setStatus(item.value)}
                    className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                      status === item.value
                        ? 'bg-white text-[#111827] shadow-2xs ring-1 ring-[#E5E7EB]'
                        : 'text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="res-note" className="mb-1.5 block text-xs font-medium text-[#374151]">
                备注说明（可选）
              </label>
              <textarea
                id="res-note"
                rows={4}
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="填写用途说明、归还约定等台账备注..."
                className="w-full resize-y rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#F38020] focus:outline-none"
              />
            </div>

            {isEdit && (
              <div className="border-t border-[#F3F4F6] pt-4">
                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-white px-3 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                  >
                    <Trash size={14} aria-hidden="true" />
                    <span>删除此发放记录</span>
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs">
                    <span className="font-medium text-[#991B1B]">确定永久删除该条台账？</span>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleDelete}
                      className="rounded bg-[#DC2626] px-2.5 py-0.5 font-medium text-white hover:bg-[#B91C1C]"
                    >
                      确认删除
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-1.5 text-[#4B5563] hover:text-[#111827]"
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right: Recipient Picker (Single) + Linked Tasks Picker (Multi) */}
        <div className="space-y-6 lg:col-span-5">
          {/* Recipient Single-Select */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white">
            <div className="border-b border-[#F3F4F6] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#111827]">选择接收人 *（单选）</h2>
            </div>
            <div className="p-4">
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
                  placeholder="搜索接收成员..."
                  aria-label="搜索接收成员"
                  className="w-full rounded-md border border-[#E5E7EB] bg-[#FAFAFA] py-1.5 pl-8 pr-3 text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#F38020] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="max-h-52 divide-y divide-[#F3F4F6] overflow-y-auto rounded-lg border border-[#E5E7EB]">
                {filteredUsers.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-[#9CA3AF]">
                    {users.length === 0 ? '暂无可选成员（成员需先通过 Keycloak 登录）' : '无匹配成员'}
                  </p>
                ) : (
                  filteredUsers.map((u) => {
                    const selected = recipientId === u.id;
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => setRecipientId(u.id)}
                        className={`flex w-full items-center justify-between px-3 py-2 text-left transition-colors ${
                          selected ? 'bg-[#FFF7ED]' : 'bg-white hover:bg-[#FAFAFA]'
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
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            selected ? 'border-[#F38020] bg-[#F38020]' : 'border-[#D1D5DB] bg-white'
                          }`}
                        >
                          {selected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </section>

          {/* Linked Tasks Multi-Select */}
          <section className="rounded-xl border border-[#E5E7EB] bg-white">
            <div className="border-b border-[#F3F4F6] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#111827]">
                关联任务（可选，已选 {selectedTaskIds.length}）
              </h2>
            </div>
            <div className="p-4">
              {selectedTaskIds.length > 0 ? (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {selectedTaskIds.map((tid) => {
                    const t = selectedTasksMap.get(tid);
                    return (
                      <span
                        key={tid}
                        className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-2.5 py-0.5 text-xs font-medium text-[#374151]"
                      >
                        <span className="truncate">{t ? t.title : tid}</span>
                        <button
                          type="button"
                          onClick={() => toggleTask(tid)}
                          aria-label={`取消关联 ${t ? t.title : tid}`}
                          className="shrink-0 hover:text-[#111827]"
                        >
                          <X size={12} />
                        </button>
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p className="mb-3 text-xs text-[#9CA3AF]">
                  可不勾选，作为独立资源分发记录保存
                </p>
              )}

              <div className="relative mb-2.5">
                <MagnifyingGlass
                  size={14}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
                />
                <input
                  type="text"
                  value={taskSearch}
                  onChange={(e) => setTaskSearch(e.target.value)}
                  placeholder="搜索任务标题..."
                  aria-label="搜索任务标题"
                  className="w-full rounded-md border border-[#E5E7EB] bg-[#FAFAFA] py-1.5 pl-8 pr-3 text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#F38020] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="max-h-60 divide-y divide-[#F3F4F6] overflow-y-auto rounded-lg border border-[#E5E7EB]">
                {filteredTasks.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-[#9CA3AF]">暂无可选任务</p>
                ) : (
                  filteredTasks.map((t) => {
                    const checked = selectedTaskIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleTask(t.id)}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                          checked ? 'bg-[#FFF7ED]/70' : 'bg-white hover:bg-[#FAFAFA]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[#111827]">{t.title}</p>
                          <div className="mt-1">
                            <TaskStatusBadge status={t.status} />
                          </div>
                        </div>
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
