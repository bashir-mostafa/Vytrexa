import {
  Activity,
  BarChart3,
  Building2,
  BrainCircuit,
  CalendarDays,
  FileBarChart,
  FlaskConical,
  Landmark,
  Layers3,
  Map,
  Network,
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

export interface NavigationGroup {
  id: string
  title: string
  items: NavigationItem[]
}

const groupDefinitions = [
  { id: 'ministry-overview', title: 'المتابعة الوطنية', ids: ['ministry-dashboard', 'ministry-registry'] },
  { id: 'ministry-geography', title: 'الهيكل الإداري', ids: ['ministry-governorates', 'ministry-administrative-units'] },
  { id: 'ministry-facility-management', title: 'إدارة المنشآت', ids: ['ministry-facilities', 'ministry-facility-types', 'ministry-departments'] },
  { id: 'ministry-workforce', title: 'الكوادر والتراخيص', ids: ['ministry-professionals', 'ministry-licenses'] },
  { id: 'ministry-access', title: 'إدارة الحسابات', ids: ['ministry-accounts', 'ministry-scopes'] },
  { id: 'ministry-compliance', title: 'الرقابة والتدقيق', ids: ['ministry-audit'] },
  { id: 'ministry-ai', title: 'الذكاء الاصطناعي', ids: ['ministry-ai-models'] },
  { id: 'care', title: 'المرضى والرعاية', ids: ['patients', 'reception', 'clinical', 'inpatient', 'care-services'] },
  { id: 'diagnosis', title: 'التشخيص والعلاج', ids: ['diagnostics', 'pharmacy'] },
  { id: 'operations', title: 'التشغيل والمالية', ids: ['operations', 'supply', 'billing', 'reports'] },
  { id: 'administration', title: 'إدارة المنشأة', ids: ['staff', 'workforce', 'facility-privacy', 'audit'] },
]

export function groupNavigationItems(items: NavigationItem[]): NavigationGroup[] {
  const groupedIds = new Set(groupDefinitions.flatMap((group) => group.ids))
  const groups = groupDefinitions.map((group) => ({
    id: group.id,
    title: group.title,
    items: group.ids.flatMap((id) => items.filter((item) => item.id === id)),
  })).filter((group) => group.items.length > 0)
  const remaining = items.filter((item) => !groupedIds.has(item.id))
  if (remaining.length) groups.push({ id: 'other', title: 'أقسام أخرى', items: remaining })
  return groups
}

export const navigationItems: NavigationItem[] = [
  { id: 'ministry-departments', title: 'الأقسام الرئيسية', path: '/ministry-departments',
    description: 'إدارة الأقسام الداخلية للمنشآت الصحية.', icon: Layers3,
    requiredPermissions: ['facilities.view'], ministryOnly: true },
  { id: 'ministry-ai-models', title: 'إدارة النماذج', path: '/ministry-ai-models',
    description: 'عرض نماذج Ollama وتفعيلها وإدارة صلاحياتها.', icon: BrainCircuit,
    requiredPermissions: ['ai_models.view'], ministryOnly: true },
  { id: 'care-services', title: 'خدمات الرعاية المتخصصة', path: '/care-services', description: 'الطوارئ والجراحة والأشعة والإحالات.', icon: Activity, requiredPermissions: ['clinical.view'], moduleKeys: ['clinical'] },
  { id: 'supply', title: 'المخزون والمشتريات', path: '/supply', description: 'الموردون والمستودعات وطلبات الشراء والاستلام.', icon: Activity, requiredPermissions: ['supply.view'], moduleKeys: ['operations'] },
  { id: 'workforce', title: 'الموارد البشرية والمناوبات', path: '/workforce', description: 'جدولة الدوام والإجازات وتسليم المناوبات.', icon: UsersRound, requiredPermissions: ['workforce.attend', 'workforce.view'], moduleKeys: ['operations'] },
  { id: 'inpatient', title: 'إدارة التنويم', path: '/inpatient', description: 'القبول ونقل الأسرة والمتابعة والخروج.', icon: Activity, requiredPermissions: ['operations.beds.view'], moduleKeys: ['operations'] },
  { id: 'billing', title: 'الفواتير والتحصيل', path: '/billing', description: 'متابعة الفواتير والمدفوعات وربط الخدمات.', icon: FileBarChart, requiredPermissions: ['operations.billing.view'], moduleKeys: ['operations'] },
  { id: 'reception', title: 'الاستقبال وقائمة الانتظار', path: '/reception', description: 'حجز المواعيد وتسجيل الوصول ومتابعة الخدمة.', icon: CalendarDays, requiredPermissions: ['operations.appointments.view'], moduleKeys: ['operations'] },
  { id: 'facility-privacy', title: 'خصوصية المنشأة والموافقات', path: '/facility-privacy', description: 'متابعة طلبات الوصول والموافقات والطوارئ ضمن المنشأة.', icon: ShieldCheck, requiredPermissions: ['patients.access_requests.view', 'patients.consents.view', 'patients.emergency_access.view', 'audit.view'], moduleKeys: ['patients'] },
  { id: 'ministry-scopes', title: 'نطاقات صلاحيات المحافظات', path: '/ministry-scopes', description: 'توزيع صلاحيات الموظفين حسب المحافظة.', icon: ShieldCheck, requiredPermissions: [], ministryOnly: true },
  { id: 'ministry-administrative-units', title: 'المديريات والمناطق الصحية', path: '/ministry-administrative-units', description: 'إدارة الهيكل الإداري للمحافظات.', icon: Network, requiredPermissions: ['ministry.view'], ministryOnly: true },
  { id: 'ministry-governorates', title: 'إدارة المحافظات', path: '/ministry-governorates', description: 'إدارة سجل المحافظات.', icon: Map, requiredPermissions: ['ministry.view'], ministryOnly: true },
  { id: 'reports', title: 'التقارير والإحصائيات', path: '/reports', description: 'تقارير تشغيلية مجمعة مع إمكانية التصدير.', icon: FileBarChart, requiredPermissions: ['operations.appointments.view'], moduleKeys: ['operations'] },
  {
    id: 'ministry-professionals',
    title: 'دليل الكوادر الصحية',
    path: '/ministry-professionals',
    description: 'البحث عن الأطباء والصيادلة وفنيي المختبر حسب المحافظة والمنشأة.',
    icon: UsersRound,
    requiredPermissions: ['ministry.view'],
    ministryOnly: true,
  },
  {
    id: 'ministry-registry',
    title: 'الهوية الصحية الوطنية',
    path: '/ministry-registry',
    description: 'تسجيل المواطنين والبحث عن هوياتهم الوطنية.',
    icon: UsersRound,
    requiredPermissions: ['ministry.view'],
    ministryOnly: true,
  },
  {
    id: 'ministry-dashboard',
    title: 'لوحة المؤشرات الوطنية',
    path: '/ministry-dashboard',
    description: 'الرسوم والمؤشرات الصحية المجمّعة.',
    icon: BarChart3,
    requiredPermissions: ['statistics.view'],
    ministryOnly: true,
  },
  {
    id: 'ministry-facilities',
    title: 'إدارة المنشآت الصحية',
    path: '/ministry-facilities',
    description: 'إضافة المنشآت وتعديلها وإدارة فروعها.',
    icon: Building2,
    requiredPermissions: ['facilities.view', 'facilities.create', 'facilities.update'],
    ministryOnly: true,
  },
  {
    id: 'ministry-facility-types',
    title: 'أنواع المنشآت الصحية',
    path: '/ministry-facility-types',
    description: 'إدارة أنواع المنشآت ومكوّناتها الافتراضية.',
    icon: Landmark,
    requiredPermissions: ['facility_types.view'],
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
    title: 'إدارة الحسابات',
    path: '/ministry-accounts',
    description: 'إدارة الحسابات والعضويات ومجموعات الصلاحيات.',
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
  if (item.id === 'ministry-permission-groups') return false
  // Super admin can access everything — including Accounts Management and
  // Ministry Governance — regardless of active organization, enabled modules,
  // or membership permissions. ask (task 3) requires `is_superuser` to always
  // see these system pages without being blocked by a missing active org.
  if (auth.is_superuser) return true

  // Regulatory accounts stay inside aggregate ministry/account-management
  // surfaces even after selecting an organization context.
  if (auth.is_ministry_staff) {
    if (!auth.is_superuser) {
      if (item.id === 'ministry-accounts') return auth.permissions['users.view'] === true
      if (item.id === 'ministry-departments') return auth.permissions['facilities.view'] === true
      if (item.id === 'ministry-facility-types') return auth.permissions['facility_types.view'] === true
      if (item.id === 'ministry-governorates' || item.id === 'ministry-administrative-units') return auth.permissions['ministry.view'] === true
      if (item.id === 'ministry-professionals') return auth.permissions['professionals.view'] === true
      if (item.id === 'ministry-licenses') return auth.permissions['licenses.view'] === true || auth.permissions['licenses.create'] === true
      if (item.id === 'ministry-registry') return auth.permissions['registry.view'] === true || auth.permissions['registry.create'] === true
      if (item.id === 'ministry-audit') return auth.permissions['audit.view'] === true
      if (item.id === 'ministry-ai-models') return auth.permissions['ai_models.view'] === true
      if (item.id === 'ministry-facilities') return ['facilities.view', 'facilities.create', 'facilities.update'].some((permission) => auth.permissions[permission] === true)
      return item.id === 'ministry-dashboard' && auth.permissions['statistics.view'] === true
    }
    if (item.id === 'ministry-facility-types') {
      return auth.permissions['facility_types.view'] === true
    }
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
  if (item.id === 'facility-privacy' && !auth.permissions['patients.view']) return false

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
