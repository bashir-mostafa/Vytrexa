import {
  Activity,
  CalendarDays,
  FlaskConical,
  Landmark,
  Pill,
  ShieldCheck,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import type { AuthState } from '../types/auth'

export interface NavigationItem {
  id: string
  title: string
  path: string
  description: string
  icon: LucideIcon
  requiredPermissions: string[]
  moduleKeys?: string[]
  ministryOnly?: boolean
  facilityTypes?: string[]
}

export const navigationItems: NavigationItem[] = [
  {
    id: 'ministry-dashboard',
    title: 'لوحة المؤشرات والإحصاءات المجمعة',
    path: '/ministry-dashboard',
    description: 'الإشراف على المنشآت والمؤشرات الوطنية المجمعة.',
    icon: Landmark,
    requiredPermissions: ['ministry.view'],
    ministryOnly: true,
  },
  {
    id: 'ministry-licenses',
    title: 'التراخيص المهنية',
    path: '/ministry-licenses',
    description: 'إدارة والتحقق من التراخيص المهنية.',
    icon: ShieldCheck,
    requiredPermissions: ['ministry.view'],
    ministryOnly: true,
  },
  {
    id: 'ministry-accounts',
    title: 'الصلاحيات وإدارة الحسابات',
    path: '/ministry-accounts',
    description: 'إدارة المستخدمين والعضويات ومجموعات الصلاحيات.',
    icon: UsersRound,
    requiredPermissions: ['ministry.view'],
    ministryOnly: true,
  },
  {
    id: 'ministry-permission-groups',
    title: 'إدارة مجموعات الصلاحيات',
    path: '/ministry-permission-groups',
    description: 'إدارة الأدوار ومجموعات الصلاحيات المركزية.',
    icon: ShieldCheck,
    requiredPermissions: ['ministry.view'],
    ministryOnly: true,
  },
  {
    id: 'ministry-audit',
    title: 'سجل التدقيق الرقابي',
    path: '/ministry-audit',
    description: 'قراءة العمليات الحساسة وسجل الامتثال الرقابي.',
    icon: ShieldCheck,
    requiredPermissions: ['ministry.view'],
    ministryOnly: true,
  },
  {
    id: 'patients',
    title: 'المرضى والموافقات',
    path: '/patients',
    description: 'الهوية الموحدة للمرضى، والربط، والموافقات، وطلبات الوصول.',
    icon: UsersRound,
    requiredPermissions: ['patients.view'],
    moduleKeys: ['patients'],
  },
  {
    id: 'clinical',
    title: 'الزيارات السريرية',
    path: '/clinical',
    description: 'الزيارات والتشخيصات والوصفات والطلبات السريرية.',
    icon: Activity,
    requiredPermissions: ['clinical.view'],
    moduleKeys: ['clinical', 'encounters'],
    facilityTypes: ['hospital', 'clinic'],
  },
  {
    id: 'operations',
    title: 'العمليات',
    path: '/operations',
    description: 'المواعيد والفوترة ومخزون الأدوية والأجنحة وإدخال المرضى إلى الأسرّة.',
    icon: CalendarDays,
    requiredPermissions: [
      'operations.appointments.view',
      'operations.billing.view',
      'operations.beds.view',
      'operations.stock.view',
    ],
    moduleKeys: ['operations'],
    facilityTypes: ['hospital', 'clinic', 'pharmacy'],
  },
  {
    id: 'diagnostics',
    title: 'التشخيص والمختبر',
    path: '/diagnostics',
    description: 'طلبات المختبر وإدخال النتائج والتحقق منها.',
    icon: FlaskConical,
    requiredPermissions: ['lab.view'],
    moduleKeys: ['diagnostics', 'laboratory'],
    facilityTypes: ['lab', 'hospital', 'clinic'],
  },
  {
    id: 'pharmacy',
    title: 'الصيدلية',
    path: '/pharmacy',
    description: 'صرف الوصفات وسجلات تسليم الأدوية.',
    icon: Pill,
    requiredPermissions: ['pharmacy.view'],
    moduleKeys: ['pharmacy'],
    facilityTypes: ['pharmacy', 'hospital', 'clinic'],
  },
  {
    id: 'staff',
    title: 'الموظفون والأدوار',
    path: '/staff',
    description: 'عضويات الموظفين وأدوارهم وصلاحيات المنشأة.',
    icon: UsersRound,
    requiredPermissions: ['memberships.manage', 'users.view'],
    moduleKeys: ['staff', 'users'],
  },
  {
    id: 'audit',
    title: 'سجلات التدقيق',
    path: '/audit-logs',
    description: 'مراجعة أحداث الوصول والعمليات في هذه المنشأة.',
    icon: ShieldCheck,
    requiredPermissions: ['audit.view'],
    moduleKeys: ['audit', 'audit_logs'],
  },
  // Super Admin only: Accounts Management
  {
    id: 'accounts-management-hidden',
    title: 'إدارة الحسابات',
    path: '/accounts-management',
    description: 'إدارة جميع الحسابات والمنشآت والأدوار في النظام.',
    icon: UsersRound,
    requiredPermissions: ['users.view', 'organizations.manage', 'memberships.manage'],
    ministryOnly: false,
    // Show for super admin and ministry staff regardless of active organization
    // This will be handled specially in isNavigationItemAvailable
  },
]

export function isNavigationItemAvailable(
  item: NavigationItem,
  auth: Pick<AuthState, 'is_ministry_staff' | 'permissions' | 'active_organization_id' | 'organizations' | 'is_superuser' | 'user'>,
): boolean {
  if (item.id === 'accounts-management-hidden') return false
  // Super admin can access everything — including Accounts Management and
  // Ministry Governance — regardless of active organization, enabled modules,
  // or membership permissions. ask (task 3) requires `is_superuser` to always
  // see these system pages without being blocked by a missing active org.
  if (auth.is_superuser) return true

  // Regulatory accounts stay inside aggregate ministry/account-management
  // surfaces even after selecting an organization context.
  if (auth.is_ministry_staff) {
    const hasActiveMembership = auth.active_organization_id !== null && auth.user?.memberships?.some(
      (membership) => membership.is_active && Number(membership.organization) === Number(auth.active_organization_id),
    )
    if (hasActiveMembership && (item.id === 'staff' || item.id === 'audit')) return true
    return item.ministryOnly === true
  }

  // Ministry-only items
  if (item.ministryOnly && !auth.is_ministry_staff) return false

  // If no active organization and not ministry staff, return false
  if (!auth.active_organization_id && !auth.is_ministry_staff) return false

  // Ministry staff without active organization can only see ministry-only items
  // and the Accounts Management page (it is organization-agnostic).
  if (!auth.active_organization_id && auth.is_ministry_staff && !auth.is_superuser) return false

  // Check required permissions for non-ministry users
  if (!auth.is_ministry_staff && !auth.is_superuser) {
    if (!item.requiredPermissions.some((permission) => auth.permissions[permission] === true)) {
      return false
    }
  }

  // For ministry staff with active organization
  if (auth.is_ministry_staff && auth.active_organization_id && !auth.is_superuser) {
    const organization = auth.organizations.find(
      (candidate) => candidate.id === auth.active_organization_id,
    )
    if (!organization) return false
    if (
      item.facilityTypes?.length &&
      !item.facilityTypes.includes(organization.org_type)
    ) {
      return false
    }
    const configuredKeys = (item.moduleKeys ?? []).filter((key) =>
      Object.prototype.hasOwnProperty.call(organization.enabled_modules, key),
    )
    return configuredKeys.length === 0 ||
      configuredKeys.some((key) => organization.enabled_modules[key] === true)
  }

  // Default: show the item
  return true
}
