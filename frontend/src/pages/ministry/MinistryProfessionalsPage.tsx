import { ModernSelect } from '../../components/ModernSelect'
import { useEffect, useState } from 'react'
import { Search, Stethoscope } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, PageHeader, Panel, StatusBadge } from '../../components/OperationalUI'
import { UserOnboardingModal } from '../../components/UserOnboardingModal'
import { useAuth } from '../../context/AuthContext'

type Professional = { id: number; user_name: string; user_email: string; organization_name: string | null; department_name: string | null; governorate: string; specialty: string; license_number: string; status: string; expires_at: string; is_valid: boolean }
type PageResult = { count: number; next: string | null; previous: string | null; results: Professional[] }

export function MinistryProfessionalsPage() {
  const auth = useAuth()
  const [query, setQuery] = useState('')
  const [governorate, setGovernorate] = useState('')
  const [kind, setKind] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<PageResult | null>(null)
  const [error, setError] = useState('')
  const [addOpen, setAddOpen] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 250)
    return () => window.clearTimeout(timer)
  }, [query, governorate, kind, page])

  async function load() {
    setError('')
    try {
      const params = new URLSearchParams({ page: String(page), page_size: '10' })
      if (query.trim()) params.set('search', query.trim())
      if (governorate.trim()) params.set('governorate', governorate.trim())
      if (kind) params.set('provider_type', kind)
      const response = await apiClient.get<PageResult>(`/api/ministry/professionals/?${params}`)
      setData(response.data)
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
  }

  return (
    <div dir="rtl" className="space-y-6">
      <PageHeader eyebrow="بوابة الوزارة" title="دليل الكوادر الصحية" description="ابحث عن طبيب أو صيدلي أو فني مختبر بالاسم أو الاختصاص أو المحافظة أو المنشأة." action={auth.is_superuser && <button type="button" onClick={() => setAddOpen(true)} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">إضافة كادر</button>} />
      <UserOnboardingModal isOpen={addOpen} onClose={() => setAddOpen(false)} professionalRole organizations={auth.organizations} />
      <Panel title="البحث عن كادر صحي">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-xs font-semibold">الاسم أو الاختصاص أو رقم الترخيص<div className="relative mt-1"><Search size={16} className="absolute right-3 top-3 text-slate-400" /><input value={query} onChange={event => { setQuery(event.target.value); setPage(1) }} placeholder="مثال: طبيب أطفال" className="h-10 w-full rounded-lg border pe-9 ps-3 text-sm font-normal" /></div></label>
          <label className="text-xs font-semibold">المحافظة<input value={governorate} onChange={event => { setGovernorate(event.target.value); setPage(1) }} placeholder="مثال: الحسكة" className="mt-1 h-10 w-full rounded-lg border px-3 text-sm font-normal" /></label>
          <label className="text-xs font-semibold">نوع الكادر<ModernSelect value={kind} onChange={event => { setKind(event.target.value); setPage(1) }} className="mt-1 h-10 w-full rounded-lg border px-3 text-sm font-normal"><option value="">كل الكوادر</option><option value="طبيب">طبيب</option><option value="صيدلي">صيدلي</option><option value="مختبر">مختبر</option></ModernSelect></label>
        </div>
        {error && <div className="mt-4"><ErrorAlert>{error}</ErrorAlert></div>}
        <div className="mt-5 space-y-3">{data?.results.map(person => <article key={person.id} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div className="flex gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-teal-50 text-teal-700"><Stethoscope size={19} /></span><div><h3 className="font-semibold">{person.user_name}</h3><p className="mt-1 text-sm text-slate-600">{person.specialty}</p><p className="mt-1 text-xs text-slate-500">{person.organization_name ?? 'المنشأة غير محددة'}{person.department_name ? ` · ${person.department_name}` : ''} · {person.governorate || 'المحافظة غير محددة'}</p><p className="mt-1 text-xs text-slate-500">رقم الترخيص: {person.license_number} · ينتهي في {person.expires_at}</p></div></div><StatusBadge value={person.status} /></div></article>)}</div>
        <div className="mt-5 flex items-center justify-between text-sm"><span>{data?.count ?? 0} نتيجة · صفحة {page}</span><div className="flex gap-2"><button disabled={!data?.previous} onClick={() => setPage(page - 1)} className="rounded border px-3 py-1 disabled:opacity-40">السابق</button><button disabled={!data?.next} onClick={() => setPage(page + 1)} className="rounded border px-3 py-1 disabled:opacity-40">التالي</button></div></div>
      </Panel>
    </div>
  )
}
