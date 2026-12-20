import { Suspense } from 'react'
import { LoadingState } from '../OperationalUI'
import {
  Activity,
  BarChart3,
  Bell,
  BrainCircuit,
  Building2,
  ChevronDown,
  HeartPulse,
  Layers3,
  Map,
  LogOut,
  Menu,
  Network,
  Settings,
  ShieldCheck,
  Stethoscope,
  Wallet,
  UsersRound,
  X,
} from 'lucide-react'
import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  canOpenFacilityPath,
  navigationItems,
  isNavigationItemAvailable,
  groupNavigationItems,
  type NavigationGroup,
} from '../../config/navigation'
import { useAuth } from '../../context/AuthContext'
import { OrganizationSwitcher } from './OrganizationSwitcher'
import { AccessDenied } from '../access/PermissionGuard'
import { RoleGuide } from '../access/RoleGuide'
import { RouteBreadcrumbs } from './RouteBreadcrumbs'
import { roleLabel as translateRoleLabel } from '../../utils/labels'
import { usePatientNotifications } from '../../hooks/usePatientNotifications'

export function AppShell() {
  const auth = useAuth()
  const unreadNotifications = usePatientNotifications(auth.user?.id, auth.is_patient_portal)
  const location = useLocation()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const allowed = auth.is_superuser || auth.is_ministry_staff || canOpenFacilityPath(location.pathname, auth)
  const visibleItems = navigationItems.filter((item) => isNavigationItemAvailable(item, auth))
  const navigationGroups = groupNavigationItems(
    visibleItems.filter((item) => (auth.is_ministry_staff ? item.ministryOnly : !item.ministryOnly)),
  )
  const permissionsCount = Object.values(auth.permissions).filter(Boolean).length
  const homePath = auth.is_ministry_staff
    ? '/'
    : auth.is_patient_portal && !auth.active_organization_id
      ? '/patient-portal'
      : '/dashboard'
  const activeRoleLabel = auth.is_ministry_staff
    ? 'موظف وزارة'
    : auth.roles[0]
      ? translateRoleLabel(auth.roles[0])
      : permissionsCount > 0
        ? 'عضو منشأة'
        : 'وصول محدود'

  const [lastLocation, setLastLocation] = useState(location.pathname)
  if (lastLocation !== location.pathname) {
    setLastLocation(location.pathname)
    if (mobileMenuOpen) setMobileMenuOpen(false)
  }

  return (
    <div className="portal-surface min-h-screen min-w-0">
      {mobileMenuOpen && (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          aria-label="إغلاق القائمة الجانبية"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 start-0 z-40 flex w-[17rem] flex-col border-e border-slate-200 bg-white transition-transform duration-200 lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex h-[4.5rem] items-center justify-between border-b border-slate-100 px-5">
          <NavLink to={homePath} className="flex items-center gap-3" onClick={() => setMobileMenuOpen(false)}>
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm shadow-teal-900/20">
              <HeartPulse size={22} aria-hidden="true" />
            </span>
            <span>
              <span className="block text-lg font-bold tracking-tight text-slate-900">Vytrexa</span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                مساحة الرعاية
              </span>
            </span>
          </NavLink>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden"
            aria-label="إغلاق القائمة"
          >
            <X size={19} />
          </button>
        </div>

        <div className="px-4 pt-6">
          <p className="px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">مساحة العمل</p>
          <NavLink
            to={homePath}
            end
            onClick={() => setMobileMenuOpen(false)}
            className={({ isActive }) =>
              `mt-2 flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold transition ${
                isActive
                  ? 'bg-teal-50 text-teal-800'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`
            }
          >
            <Activity size={18} aria-hidden="true" />
            الرئيسية
          </NavLink>
        </div>

        <nav className="mt-7 flex-1 overflow-y-auto px-4" aria-label="التنقل الرئيسي">
          <p className="px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
            {auth.is_ministry_staff ? 'بوابة الوزارة' : 'أقسام المنشأة'}
          </p>
          <div className="mt-3 space-y-2">
            {navigationGroups.map((group, index) => (
              <SidebarGroup
                key={group.id}
                group={group}
                pathname={location.pathname}
                first={index === 0}
                onNavigate={() => setMobileMenuOpen(false)}
              />
            ))}
            {visibleItems.length === 0 && !auth.is_patient_portal && (
              <p className="px-3 py-4 text-xs leading-5 text-slate-400">
                لا توجد وحدات سريرية مفعّلة لهذا الدور في المنشأة الحالية.
              </p>
            )}
          </div>
          <div className="mt-5 border-t border-slate-100 pt-4">
            {auth.is_patient_portal && (
              <NavLink
                to="/patient-portal"
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-3 py-3 text-[13px] font-medium ${isActive ? 'bg-teal-50 text-teal-800' : 'text-slate-600 hover:bg-slate-50'}`
                }
              >
                <ShieldCheck size={18} aria-hidden="true" /> بوابة المريض والموافقات
              </NavLink>
            )}
            {auth.is_patient_portal && (
              <NavLink
                to="/patient-portal/notifications"
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-3 py-3 text-[13px] font-medium ${isActive ? 'bg-teal-50 text-teal-800' : 'text-slate-600 hover:bg-slate-50'}`
                }
              >
                <Bell size={18} aria-hidden="true" /> تنبيهات الوصول
                {unreadNotifications > 0 && (
                  <span className="ms-auto rounded-full bg-teal-700 px-2 py-0.5 text-xs text-white">
                    {unreadNotifications}
                  </span>
                )}
              </NavLink>
            )}
            <NavLink
              to="/account-settings"
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-3 text-[13px] font-medium transition ${
                  isActive
                    ? 'bg-teal-50 font-semibold text-teal-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`
              }
            >
              <Settings size={18} className="shrink-0" aria-hidden="true" />
              <span>إعدادات الحساب</span>
            </NavLink>
          </div>
        </nav>

        <div className="border-t border-slate-100 px-4 pb-4">
          <RoleGuide auth={auth} />
          <div className="mt-3 flex items-center gap-2 px-2">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="text-xs font-semibold text-slate-700">جلسة آمنة</span>
          </div>
        </div>
      </aside>

      <div className="min-h-screen min-w-0 lg:ps-[17rem]">
        <header className="sticky top-0 z-20 flex h-14 min-w-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-3 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="فتح القائمة الجانبية"
            >
              <Menu size={20} />
            </button>
            <div className="min-w-0 w-full max-w-[16rem]">
              <OrganizationSwitcher compact />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="hidden text-end sm:block">
              <p className="max-w-40 truncate text-sm font-semibold text-slate-800">{auth.user?.full_name}</p>
            </div>
            <div
              title={auth.is_ministry_staff ? 'حساب بوابة الوزارة' : activeRoleLabel}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-50 text-sm font-bold text-teal-800"
              aria-hidden="true"
            >
              {auth.user?.full_name?.slice(0, 1).toUpperCase() ?? 'م'}
            </div>
            <button
              type="button"
              onClick={auth.logout}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
              title="تسجيل الخروج"
              aria-label="تسجيل الخروج"
            >
              <LogOut size={17} />
            </button>
          </div>
        </header>

        {allowed && <RouteBreadcrumbs />}
        <main
          className={`mx-auto w-full min-w-0 px-4 py-7 sm:px-7 sm:py-9 lg:px-10 ${['/ministry-accounts', '/accounts-management', '/ministry-professionals', '/ministry-licenses'].includes(location.pathname) ? 'max-w-none' : 'max-w-[1500px]'}`}
        >
          <Suspense fallback={<LoadingState />}>
            {allowed ? <Outlet /> : <AccessDenied />}
          </Suspense>
        </main>
      </div>
    </div>
  )
}

const groupIcons: Record<string, LucideIcon> = {
  'ministry-overview': BarChart3,
  'ministry-geography': Map,
  'ministry-facility-management': Building2,
  'ministry-workforce': Stethoscope,
  'ministry-access': UsersRound,
  'ministry-compliance': ShieldCheck,
  'ministry-ai': BrainCircuit,
  care: Activity,
  diagnosis: Stethoscope,
  operations: Wallet,
  administration: Layers3,
  other: Network,
}

function SidebarGroup({
  group,
  pathname,
  first,
  onNavigate,
}: {
  group: NavigationGroup
  pathname: string
  first: boolean
  onNavigate: () => void
}) {
  const containsActive = group.items.some(
    (item) => pathname === item.path || pathname.startsWith(item.path + '/'),
  )
  const anyActive = navigationItems.some(
    (item) => pathname === item.path || pathname.startsWith(item.path + '/'),
  )
  const [open, setOpen] = useState(containsActive || (first && !anyActive))
  const Icon = groupIcons[group.id] ?? Network
  const [lastPath, setLastPath] = useState(pathname)
  if (lastPath !== pathname) {
    setLastPath(pathname)
    if (containsActive) setOpen(true)
  }
  const contentId = `sidebar-group-${group.id}`
  return (
    <section
      className={`rounded-xl border ${containsActive ? 'border-teal-100 bg-teal-50/40' : 'border-transparent'}`}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen(!open)}
        className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-start text-sm font-bold hover:bg-slate-100 ${containsActive ? 'text-teal-800' : 'text-slate-600'}`}
      >
        <Icon size={18} className="shrink-0" aria-hidden="true" />
        <span className="flex-1">{group.title}</span>
        <ChevronDown
          size={15}
          className={`transition-transform ${open ? '' : '-rotate-90'}`}
          aria-hidden="true"
        />
      </button>
      <div
        id={contentId}
        hidden={!open}
        className="ms-5 me-2 space-y-0.5 border-s border-slate-200 ps-2 pb-2"
      >
        {group.items.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.id}
              to={item.path}
              onClick={onNavigate}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] transition ${
                  isActive
                    ? 'bg-teal-50 font-semibold text-teal-800'
                    : 'font-medium text-slate-600 hover:bg-white hover:text-slate-900'
                }`
              }
            >
              <Icon size={17} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">{item.title}</span>
            </NavLink>
          )
        })}
      </div>
    </section>
  )
}
