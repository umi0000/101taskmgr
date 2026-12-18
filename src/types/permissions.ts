export const PERM = {
  TASK_MANAGE: 1 << 0,     // 1: 全局任务增删查改、指派、改状态、查看已下架任务
  RESOURCE_MANAGE: 1 << 1, // 2: 全局资源分发台账增删查改
} as const;

export type PermissionName = 'task:manage' | 'resource:manage';

export const ALL_PERMISSION_NAMES: readonly PermissionName[] = [
  'task:manage',
  'resource:manage',
] as const;

const NAME_TO_BIT: Record<PermissionName, number> = {
  'task:manage': PERM.TASK_MANAGE,
  'resource:manage': PERM.RESOURCE_MANAGE,
};

export function decodePermissions(bitmask: number, role: 'admin' | 'user'): PermissionName[] {
  if (role === 'admin') {
    return ['task:manage', 'resource:manage'];
  }
  const list: PermissionName[] = [];
  if ((bitmask & PERM.TASK_MANAGE) !== 0) list.push('task:manage');
  if ((bitmask & PERM.RESOURCE_MANAGE) !== 0) list.push('resource:manage');
  return list;
}

export function encodePermissions(names: readonly PermissionName[]): number {
  let mask = 0;
  for (const name of names) {
    mask |= NAME_TO_BIT[name];
  }
  return mask;
}

export function hasPermission(
  role: 'admin' | 'user',
  bitmask: number,
  requiredBit: number,
): boolean {
  if (role === 'admin') return true;
  return (bitmask & requiredBit) === requiredBit;
}
