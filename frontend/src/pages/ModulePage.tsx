import { ArrowUpRight, ShieldCheck } from 'lucide-react'
import type { NavigationItem } from '../config/navigation'
import { useAuth } from '../context/AuthContext'

export function ModulePage({ item }: { item: NavigationItem }) {
  const { activeOrganization } = useAuth()
  const Icon = item.icon

  return (
    <div className="mx-auto max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div className="flex items-start gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-md shadow-teal-900/15">
            <Icon size={26} aria-hidden="true" />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">Vytrexa module</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">{item.title}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">{item.description}</p>
          </div>
        </div>
        <span className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
          <ShieldCheck size={14} aria-hidden="true" />
          Permission verified
        </span>
      </div>

      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Active organization</p>
            <h2 className="mt-2 text-lg font-semibold text-slate-900">
              {activeOrganization?.name ?? 'No organization selected'}
            </h2>
          </div>
          <ArrowUpRight className="text-slate-300" size={20} aria-hidden="true" />
        </div>
        <div className="mt-6 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-5 py-8 text-center">
          <p className="font-medium text-slate-800">{item.title} workspace</p>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-500">
            The portal foundation is connected to your authenticated tenant context. Operational screens for this module can now be added here.
          </p>
        </div>
      </section>
    </div>
  )
}
