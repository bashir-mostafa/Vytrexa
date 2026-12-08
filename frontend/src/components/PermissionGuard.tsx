import { LockKeyhole } from 'lucide-react'
import type { ReactNode } from 'react'
import { useAuth } from '../context/AuthContext'

export function AccessDenied() {
  return (
    <section className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-white p-8 shadow-sm">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
        <LockKeyhole size={22} aria-hidden="true" />
      </div>
      <p className="mt-5 text-xs font-semibold uppercase tracking-[0.18em] text-amber-700">403</p>
      <h1 className="mt-2 text-2xl font-semibold text-slate-900">Access denied</h1>
      <p className="mt-2 leading-7 text-slate-600">
        Your account does not have permission to view this area in the active organization.
        Contact your organization administrator if you need access.
      </p>
    </section>
  )
}

export function PermissionGuard({
  requiredPermissions,
  children,
}: {
  requiredPermissions: string[]
  children: ReactNode
}) {
  const { hasPermission } = useAuth()
  return hasPermission(requiredPermissions) ? children : <AccessDenied />
}
