import { ChevronLeft, House } from 'lucide-react'
import { Link, matchPath, useLocation } from 'react-router-dom'
import { facilitySectionLabels, isFacilitySection } from '../../config/facilitySections'
import { groupNavigationItems, navigationItems } from '../../config/navigation'

interface Crumb { label: string; to?: string }
const groups = groupNavigationItems(navigationItems)
const standalone: Record<string, string> = {
  '/dashboard': 'لوحة المؤشرات',
  '/account-settings': 'إعدادات الحساب',
  '/accounts-management': 'إدارة الحسابات',
  '/patient-portal': 'بوابة المريض',
  '/patient-portal/history': 'سجل الوصول',
  '/patient-portal/notifications': 'تنبيهات الوصول',
  '/ministry-welcome': 'بوابة وزارة الصحة',
}

export function RouteBreadcrumbs() {
  const { pathname, search } = useLocation()
  const path = pathname.replace(/\/$/, '') || '/'
  const facilityDetail = matchPath('/ministry-facilities/:id', path)
    || matchPath('/ministry-governance/facilities/:id', path)
  let crumbs: Crumb[] = []
  if (facilityDetail) {
    crumbs = [
      { label: 'إدارة المنشآت' },
      { label: 'إدارة المنشآت الصحية', to: '/ministry-facilities' },
      { label: 'تفاصيل المنشأة', to: `/ministry-facilities/${facilityDetail.params.id}` },
    ]
    const section = new URLSearchParams(search).get('section')
    crumbs.push({ label: facilitySectionLabels[isFacilitySection(section) ? section : 'overview'] })
  } else {
    const item = [...navigationItems].sort((a, b) => b.path.length - a.path.length)
      .find((entry) => path === entry.path || path.startsWith(entry.path + '/'))
    if (item) {
      const group = groups.find((entry) => entry.items.some((member) => member.id === item.id))
      if (group) crumbs.push({ label: group.title })
      crumbs.push({ label: item.title, to: item.path })
      if (path !== item.path) {
        const detail = item.id === 'patients' ? 'تفاصيل المريض' : item.id === 'clinical' ? 'تفاصيل الزيارة' : 'التفاصيل'
        crumbs.push({ label: detail })
      }
    } else if (standalone[path]) {
      if (path.startsWith('/patient-portal/')) crumbs.push({ label: 'بوابة المريض', to: '/patient-portal' })
      crumbs.push({ label: standalone[path] })
    } else {
      crumbs.push({ label: 'الصفحة الحالية' })
    }
  }

  return <nav aria-label="مسار الصفحة" dir="rtl" className="sticky top-14 z-10 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
    <ol className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2.5 text-xs sm:px-7 lg:px-10">
      <li><Link to="/" className="inline-flex items-center gap-1.5 rounded-md font-semibold text-slate-600 hover:text-teal-700">
        <House size={15} aria-hidden="true" />الرئيسية
      </Link></li>
      {crumbs.map((crumb, index) => {
        const last = index === crumbs.length - 1
        return <li key={`${index}:${crumb.label}`} className="inline-flex items-center gap-2">
          <ChevronLeft size={14} className="text-slate-400" aria-hidden="true" />
          {crumb.to && !last
            ? <Link to={crumb.to} className="rounded-md font-medium text-slate-600 hover:text-teal-700">{crumb.label}</Link>
            : <span aria-current={last ? 'page' : undefined} className={last ? 'rounded-md bg-teal-50 px-2 py-1 font-bold text-teal-800' : 'font-medium text-slate-500'}>{crumb.label}</span>}
        </li>
      })}
    </ol>
  </nav>
}
