import { useEffect, useState } from 'react'
import { useFacilityTypeLabel } from '../hooks/useFacilityTypeLabel'
import { ArrowUpRight, BadgeCheck, BedDouble, Building2, CalendarDays, KeyRound, UsersRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { apiClient } from '../api/client'
import { isNavigationItemAvailable, navigationItems } from '../config/navigation'
import { useAuth } from '../context/AuthContext'
import { permissionLabels, roleLabel } from '../utils/labels'

export function DashboardPage() {
  const getTypeLabel = useFacilityTypeLabel()
  const auth = useAuth()
  const availableModules = navigationItems.filter((item) =>
    isNavigationItemAvailable(item, auth),
  )
  const permissionNames = Object.entries(auth.permissions)
    .filter(([, enabled]) => enabled)
    .map(([permission]) => permission)
  const displayName = auth.user?.full_name?.trim().split(/\s+/)[0] ?? ''
  const [metrics, setMetrics] = useState<Record<string, string | number> | null>(null)

  useEffect(() => {
    if (!auth.activeOrganization) return
    void apiClient.get('/api/core/dashboard/').then((response) => setMetrics(response.data)).catch(() => setMetrics(null))
  }, [auth.activeOrganization])

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-5 rounded-3xl bg-gradient-to-br from-[#123b4b] via-[#145365] to-teal-800 p-6 text-white shadow-lg shadow-slate-900/10 sm:flex-row sm:items-end sm:p-9">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-teal-200">مساحة عمل المنشأة</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">مرحبًا{displayName ? `، ${displayName}` : ''}</h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-teal-50/80">
            مساحة عملك الصحية جاهزة. استخدم محدد المنشأة للتأكد من العمل في المنشأة الصحيحة.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3 backdrop-blur">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-teal-100">
            <Building2 size={20} />
          </span>
          <div>
            <p className="max-w-56 truncate text-sm font-semibold">
              {auth.activeOrganization?.name ?? 'اختر منشأة'}
            </p>
            <p className="mt-0.5 text-xs text-teal-100/70">
              {auth.activeOrganization
                ? getTypeLabel(auth.activeOrganization.org_type)
                : 'لا توجد منشأة نشطة'}
            </p>
          </div>
        </div>
      </section>

      {!auth.activeOrganization && auth.is_ministry_staff && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          اختر منشأة من القائمة أعلاه لفتح مساحة العمل الخاصة بها.
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <SummaryCard
          icon={BadgeCheck}
          label="الدور النشط"
          value={auth.is_ministry_staff ? 'موظف وزارة' : auth.roles[0] ? roleLabel(auth.roles[0]) : 'عضو منشأة'}
          detail={auth.roles.length > 1 ? `وأدوار أخرى: ${auth.roles.length - 1}` : 'سياق المنشأة الحالية'}
        />
        <SummaryCard
          icon={KeyRound}
          label="الصلاحيات"
          value={auth.is_ministry_staff ? 'وصول وزاري كامل' : `${permissionNames.length} ممنوحة`}
          detail={auth.is_ministry_staff ? 'حساب بصلاحيات وزارية موسعة' : 'الصلاحيات الفعلية لهذه العضوية'}
        />
        <SummaryCard
          icon={UsersRound}
          label="عضويات المنشآت"
          value={String(auth.organizations.length)}
          detail={auth.organizations.length > 1 ? 'متاحة عبر محدد المنشأة' : 'المنشأة المعيّنة'}
        />
      </section>

      {metrics && (
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard icon={CalendarDays} label="مواعيد اليوم" value={metrics.appointments_today ?? 0} detail={`قيد المتابعة: ${metrics.appointments_pending ?? 0}`} />
          <MetricCard icon={BedDouble} label="الأسرة المتاحة" value={metrics.beds_available ?? 0} detail={`المشغولة: ${metrics.beds_occupied ?? 0}`} />
          <MetricCard icon={UsersRound} label="الزيارات النشطة" value={metrics.encounters_active ?? 0} detail={`تحاليل بانتظار الاعتماد: ${metrics.lab_pending ?? 0}`} />
          <MetricCard icon={KeyRound} label="إجمالي غير المدفوع" value={String(metrics.unpaid_total ?? 0)} detail={`تنبيهات المخزون: ${metrics.inventory_low ?? 0}`} />
        </section>
      )}

      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">وصول سريع</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">الوحدات المتاحة لك</h2>
          </div>
          <p className="text-sm text-slate-500">
            {availableModules.length} وحدة متاحة لهذا الدور
          </p>
        </div>

        {availableModules.length > 0 ? (
          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {availableModules.map((item) => {
              const Icon = item.icon
              return (
                <Link
                  key={item.id}
                  to={item.path}
                  className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-teal-200 hover:shadow-md"
                >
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
        ) : (
          <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center">
            <p className="font-semibold text-slate-800">لا توجد وحدات متاحة حاليًا</p>
            <p className="mt-1 text-sm text-slate-500">
              اطلب من مسؤول المنشأة منحك الصلاحيات أو تفعيل وحداتها.
            </p>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div>
            <h2 className="font-semibold text-slate-900">نظرة عامة على الوصول</h2>
            <p className="mt-1 text-sm text-slate-500">صلاحياتك الفعلية في المنشأة النشطة.</p>
          </div>
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
            {auth.membership_id ? `العضوية رقم ${auth.membership_id}` : auth.is_ministry_staff ? 'سياق الوزارة' : 'لا توجد عضوية نشطة'}
          </span>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {auth.is_ministry_staff ? (
            <span className="rounded-lg bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800">وصول موظفي الوزارة</span>
          ) : permissionNames.length > 0 ? (
            permissionNames.slice(0, 12).map((permission) => (
              <span key={permission} className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600">
                {permissionLabels[permission] ?? permission}
              </span>
            ))
          ) : (
            <span className="text-sm text-slate-500">لم تُعيّن صلاحيات تفصيلية.</span>
          )}
        </div>
      </section>
    </div>
  )
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  detail,
}: {
  icon: typeof BadgeCheck
  label: string
  value: string
  detail: string
}) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-50 text-teal-700">
          <Icon size={18} aria-hidden="true" />
        </span>
      </div>
      <p className="mt-4 truncate text-xl font-semibold text-slate-900">{value}</p>
      <p className="mt-1 truncate text-xs text-slate-500">{detail}</p>
    </article>
  )
}

function MetricCard({ icon: Icon, label, value, detail }: { icon: typeof BedDouble; label: string; value: string | number; detail: string }) {
  return (
    <article className="rounded-2xl border border-teal-100 bg-teal-50/60 p-5 shadow-sm">
      <div className="flex items-start justify-between">
        <p className="text-sm font-medium text-teal-900">{label}</p>
        <Icon size={18} className="text-teal-700" aria-hidden="true" />
      </div>
      <p className="mt-4 text-2xl font-semibold text-slate-900">{value}</p>
      <p className="mt-1 text-xs text-slate-600">{detail}</p>
    </article>
  )
}
