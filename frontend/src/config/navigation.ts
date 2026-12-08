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
    id: 'ministry',
    title: 'حوكمة الوزارة',
    path: '/ministry-governance',
    description: 'الإشراف على المنشآت وحوكمة الخدمات على المستوى الوطني.',
    icon: Landmark,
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
]

export function isNavigationItemAvailable(
  item: NavigationItem,
  auth: Pick<AuthState, 'is_ministry_staff' | 'permissions' | 'active_organization_id' | 'organizations'>,
): boolean {
  if (item.ministryOnly && !auth.is_ministry_staff) return false
  if (!auth.active_organization_id) return auth.is_ministry_staff && item.ministryOnly === true
  if (!auth.is_ministry_staff &&
      !item.requiredPermissions.some((permission) => auth.permissions[permission] === true)) {
    return false
  }

  if (auth.is_ministry_staff || !item.moduleKeys?.length) return true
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

  const configuredKeys = item.moduleKeys.filter((key) =>
    Object.prototype.hasOwnProperty.call(organization.enabled_modules, key),
  )
  return configuredKeys.length === 0 ||
    configuredKeys.some((key) => organization.enabled_modules[key] === true)
}
