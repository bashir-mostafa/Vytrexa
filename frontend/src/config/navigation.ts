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
    title: 'Ministry Governance',
    path: '/ministry-governance',
    description: 'Organization oversight and national service governance.',
    icon: Landmark,
    requiredPermissions: ['ministry.view'],
    ministryOnly: true,
  },
  {
    id: 'patients',
    title: 'Patients & Consent',
    path: '/patients',
    description: 'Unified patient identity, links, consent, and access requests.',
    icon: UsersRound,
    requiredPermissions: ['patients.view'],
    moduleKeys: ['patients'],
  },
  {
    id: 'clinical',
    title: 'Clinical Encounters',
    path: '/clinical',
    description: 'Encounters, diagnoses, prescriptions, and clinical orders.',
    icon: Activity,
    requiredPermissions: ['clinical.view'],
    moduleKeys: ['clinical', 'encounters'],
    facilityTypes: ['hospital', 'clinic'],
  },
  {
    id: 'operations',
    title: 'Operations',
    path: '/operations',
    description: 'Appointments, billing, medication stock, wards, and bed admissions.',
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
    title: 'Diagnostics & Lab',
    path: '/diagnostics',
    description: 'Lab orders, result entry, and result verification.',
    icon: FlaskConical,
    requiredPermissions: ['lab.view'],
    moduleKeys: ['diagnostics', 'laboratory'],
    facilityTypes: ['lab', 'hospital', 'clinic'],
  },
  {
    id: 'pharmacy',
    title: 'Pharmacy',
    path: '/pharmacy',
    description: 'Prescription fulfillment and dispensing records.',
    icon: Pill,
    requiredPermissions: ['pharmacy.view'],
    moduleKeys: ['pharmacy'],
    facilityTypes: ['pharmacy', 'hospital', 'clinic'],
  },
  {
    id: 'staff',
    title: 'Staff & Roles',
    path: '/staff',
    description: 'Staff memberships, roles, and organization permissions.',
    icon: UsersRound,
    requiredPermissions: ['memberships.manage', 'users.view'],
    moduleKeys: ['staff', 'users'],
  },
  {
    id: 'audit',
    title: 'Audit Logs',
    path: '/audit-logs',
    description: 'Review access and operational events for this organization.',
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
