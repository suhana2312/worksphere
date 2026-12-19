export const ROLES = [
  'platform_admin',
  'org_owner',
  'project_manager',
  'team_member',
  'auditor',
] as const;

export type Role = (typeof ROLES)[number];

export const TASK_STATUSES = [
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'blocked',
  'done',
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const PROJECT_STATUSES = ['planning', 'active', 'at_risk', 'on_hold', 'completed', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Explicit allowed task status transitions enforcing data integrity. */
export const ALLOWED_TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  backlog: ['todo', 'in_progress', 'blocked'],
  todo: ['backlog', 'in_progress', 'blocked', 'in_review'],
  in_progress: ['todo', 'in_review', 'blocked', 'done'],
  in_review: ['in_progress', 'blocked', 'done'],
  blocked: ['todo', 'in_progress', 'in_review'],
  done: ['in_progress', 'in_review'],
};

export type Permission =
  | 'org:read'
  | 'org:manage'
  | 'org:platform_manage'
  | 'member:invite'
  | 'member:read'
  | 'team:manage'
  | 'project:read'
  | 'project:create'
  | 'project:update'
  | 'project:delete'
  | 'task:read'
  | 'task:create'
  | 'task:update'
  | 'task:delete'
  | 'comment:create'
  | 'attachment:create'
  | 'workflow:read'
  | 'workflow:manage'
  | 'job:manage'
  | 'audit:read'
  | 'analytics:read'
  | 'billing:manage'
  | 'ai:use'
  | 'ai:approve_action'
  | 'ai:manage';

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  platform_admin: [
    'org:read',
    'org:manage',
    'org:platform_manage',
    'member:invite',
    'member:read',
    'team:manage',
    'project:read',
    'project:create',
    'project:update',
    'project:delete',
    'task:read',
    'task:create',
    'task:update',
    'task:delete',
    'comment:create',
    'attachment:create',
    'workflow:read',
    'workflow:manage',
    'job:manage',
    'audit:read',
    'analytics:read',
    'billing:manage',
    'ai:use',
    'ai:approve_action',
    'ai:manage',
  ],
  org_owner: [
    'org:read',
    'org:manage',
    'member:invite',
    'member:read',
    'team:manage',
    'project:read',
    'project:create',
    'project:update',
    'project:delete',
    'task:read',
    'task:create',
    'task:update',
    'task:delete',
    'comment:create',
    'attachment:create',
    'workflow:read',
    'workflow:manage',
    'job:manage',
    'audit:read',
    'analytics:read',
    'billing:manage',
    'ai:use',
    'ai:approve_action',
    'ai:manage',
  ],
  project_manager: [
    'org:read',
    'member:invite',
    'member:read',
    'team:manage',
    'project:read',
    'project:create',
    'project:update',
    'task:read',
    'task:create',
    'task:update',
    'task:delete',
    'comment:create',
    'attachment:create',
    'workflow:read',
    'workflow:manage',
    'analytics:read',
    'ai:use',
    'ai:approve_action',
  ],
  team_member: [
    'org:read',
    'member:read',
    'project:read',
    'task:read',
    'task:create',
    'task:update',
    'comment:create',
    'attachment:create',
    'workflow:read',
    'analytics:read',
    'ai:use',
  ],
  auditor: [
    'org:read',
    'member:read',
    'project:read',
    'task:read',
    'workflow:read',
    'audit:read',
    'analytics:read',
    'ai:use',
  ],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export interface ApiMeta {
  requestId: string;
  page?: number;
  limit?: number;
  total?: number;
  totalPages?: number;
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiFailure {
  success: false;
  error: ApiErrorBody;
  meta: { requestId: string };
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  orgId: string;
  orgName: string;
  orgSlug: string;
  role: Role;
}

export interface Citation {
  sourceType: string;
  sourceId: string;
  title: string;
  excerpt: string;
  score: number;
  verifiedRecord: boolean;
}
