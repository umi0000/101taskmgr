import type { GrantStatus, TaskStatus } from '../types/api';

const TASK_STATUS_META: Record<TaskStatus, { label: string; className: string }> = {
  recruiting: {
    label: '招募中',
    className: 'bg-brand-soft text-brand-strong border border-brand-border',
  },
  assigned: {
    label: '已分配',
    className: 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]',
  },
  completed: {
    label: '已完成',
    className: 'bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]',
  },
};

const GRANT_STATUS_META: Record<GrantStatus, { label: string; className: string }> = {
  active: {
    label: '生效中',
    className: 'bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]',
  },
  expired: {
    label: '已到期',
    className: 'bg-[#F3F4F6] text-[#4B5563] border border-[#E5E7EB]',
  },
  revoked: {
    label: '已收回',
    className: 'bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]',
  },
};

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const meta = TASK_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

export function GrantStatusBadge({ status }: { status: GrantStatus }) {
  const meta = GRANT_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}
