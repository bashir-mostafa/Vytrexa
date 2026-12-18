import { LockKeyhole } from 'lucide-react'
import type { ReactNode } from 'react'
import { useAuth } from '../../context/AuthContext'

export function AccessDenied() {
  return (
    <section className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-white p-8 shadow-sm">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
        <LockKeyhole size={22} aria-hidden="true" />
      </div>
      <p className="mt-5 text-xs font-semibold uppercase tracking-[0.18em] text-amber-700">403</p>
      <h1 className="mt-2 text-2xl font-semibold text-slate-900">تم رفض الوصول</h1>
      <p className="mt-2 leading-7 text-slate-600">
        لا يملك حسابك صلاحية عرض هذه الصفحة في المنشأة الحالية.
        تواصل مع مسؤول المنشأة إذا كنت بحاجة إلى الوصول.
      </p>
    </section>
  )
}

export function PermissionGuard({
  requiredPermissions,
  denyMinistry = false,
  children,
}: {
  requiredPermissions: string[]
  denyMinistry?: boolean
  children: ReactNode
}) {
  const { hasPermission, is_ministry_staff, is_superuser } = useAuth()
  if (denyMinistry && is_ministry_staff && !is_superuser) return <AccessDenied />
  return hasPermission(requiredPermissions) ? children : <AccessDenied />
}
