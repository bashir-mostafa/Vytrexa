import { ArrowUpRight, Building2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useFacilityTypeLabel } from '../hooks/useFacilityTypeLabel'
import { isNavigationItemAvailable, navigationItems } from '../config/navigation'
import { useAuth } from '../context/AuthContext'

export function DashboardPage() {
  const getTypeLabel = useFacilityTypeLabel()
  const auth = useAuth()
  const availableModules = navigationItems.filter((item) =>
    (!auth.is_ministry_staff || item.ministryOnly === true) &&
    isNavigationItemAvailable(item, auth),
  )
  const displayName = auth.user?.full_name?.trim().split(/\s+/)[0] ?? ''

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-5 rounded-3xl bg-gradient-to-br from-[#123b4b] via-[#145365] to-teal-800 p-6 text-white shadow-lg shadow-slate-900/10 sm:flex-row sm:items-end sm:p-9">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold text-teal-200">{auth.is_ministry_staff ? 'مساحة عمل الوزارة' : 'مساحة عمل المنشأة'}</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">مرحبًا{displayName ? `، ${displayName}` : ''}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-teal-100">
            <Building2 size={20} />
          </span>
          <div>
            <p className="max-w-56 truncate text-sm font-semibold">
              {auth.is_ministry_staff ? 'وزارة الصحة' : auth.activeOrganization?.name ?? 'اختر منشأة'}
            </p>
            <p className="mt-0.5 text-xs text-teal-100/70">
              {auth.is_ministry_staff ? 'النطاق الوزاري' : auth.activeOrganization
                ? getTypeLabel(auth.activeOrganization.org_type) : 'لا توجد منشأة نشطة'}
            </p>
          </div>
        </div>
      </section>

      <section>
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">الوصول السريع</h2>
        {availableModules.length > 0 ? (
          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {availableModules.map((item) => {
              const Icon = item.icon
              return (
                <Link key={item.id} to={item.path}
                  className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-teal-200 hover:shadow-md">
                  <div className="flex items-start justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-800 transition group-hover:bg-teal-700 group-hover:text-white">
                      <Icon size={21} aria-hidden="true" />
                    </span>
                    <ArrowUpRight size={18} className="text-slate-300 transition group-hover:text-teal-700" aria-hidden="true" />
                  </div>
                  <h3 className="mt-5 font-semibold text-slate-900">{item.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-slate-500">{item.description}</p>
                </Link>
              )
            })}
          </div>
        ) : <p className="mt-5 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">لا توجد صفحات متاحة حاليًا.</p>}
      </section>
    </div>
  )
}
