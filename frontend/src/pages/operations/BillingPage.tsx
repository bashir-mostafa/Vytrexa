import { SearchInput } from '../../components/forms/SearchInput'
import { inputClass as input } from '../../components/forms/formStyles'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { EmptyState, ErrorAlert, PageHeader, Panel, PrimaryButton, SecondaryButton, StatusBadge, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import { InsuranceClaimPanel } from './InsuranceClaimPanel'

interface Invoice { id: number; patient: number; encounter: number | null; total_amount: string; paid_amount: string; balance: string; status: string }
interface Page { count: number; results: Invoice[] }
interface Item { id: number; description: string; quantity: number; total_price: string }
interface Payment { id: number; amount: string; payment_method: string; paid_at: string }
interface Option { id: number; label: string }
const kinds = [['encounter', 'زيارة'], ['lab', 'مختبر'], ['pharmacy', 'صرف صيدلي'], ['bed', 'إقامة سريرية']]

export function BillingPage() {
  const { hasPermission } = useAuth()
  const manage = hasPermission('operations.billing.manage')
  const [rows, setRows] = useState<Invoice[]>([])
  const [count, setCount] = useState(0)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [summary, setSummary] = useState({ total: '0.00', paid: '0.00', outstanding: '0.00' })
  const [selected, setSelected] = useState<Invoice | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [options, setOptions] = useState<Option[]>([])
  const [kind, setKind] = useState('encounter')
  const [reference, setReference] = useState('')
  const [serviceSearch, setServiceSearch] = useState('')
  const [price, setPrice] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('cash')
  const [patient, setPatient] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [list, totals] = await Promise.all([
        apiClient.get<Page>('/api/operations/invoices/workspace/', { params: { page, search, status: filter } }),
        apiClient.get<typeof summary>('/api/operations/invoices/summary/'),
      ])
      setRows(list.data.results); setCount(list.data.count); setSummary(totals.data)
      setSelected((old) => old ? list.data.results.find((row) => row.id === old.id) ?? null : null)
    } catch (e) { setError(getApiErrorMessage(e)) }
  }, [page, search, filter])
  useEffect(() => { void load() }, [load])

  const selectedId = selected?.id
  const loadDetails = useCallback(async () => {
    if (!selectedId) return
    try {
      const [lines, receipts, services] = await Promise.all([
        apiClient.get<Item[]>('/api/operations/invoice-items/', { params: { invoice: selectedId } }),
        apiClient.get<Payment[]>('/api/operations/payments/', { params: { invoice: selectedId } }),
        manage ? apiClient.get<Option[]>(`/api/operations/invoices/${selectedId}/service-options/`, { params: { type: kind, search: serviceSearch } }) : Promise.resolve({ data: [] as Option[] }),
      ])
      setItems(lines.data); setPayments(receipts.data); setOptions(services.data)
    } catch (e) { setError(getApiErrorMessage(e)) }
  }, [selectedId, kind, manage, serviceSearch])
  useEffect(() => { const timer = window.setTimeout(() => void loadDetails(), 250); return () => window.clearTimeout(timer) }, [loadDetails])

  async function submit(event: FormEvent, operation: () => Promise<unknown>, message: string) {
    event.preventDefault(); setBusy(true); setError(''); setSuccess('')
    try {
      await operation(); setSuccess(message); setReference(''); setAmount(''); setPrice(''); setDescription('')
      await load(); await loadDetails()
    } catch (e) { setError(getApiErrorMessage(e)) }
    finally { setBusy(false) }
  }
  return <div className="space-y-5">
    <PageHeader eyebrow="المالية" title="الفواتير والتحصيل" description="متابعة إيرادات المنشأة والرصيد وربط الفواتير بالخدمات المكتملة." />
    {error && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    <div className="grid gap-3 sm:grid-cols-3">
      {([['إجمالي الفواتير', summary.total], ['المحصل', summary.paid], ['المتبقي', summary.outstanding]]).map(([label, value]) =>
        <div key={label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-600">{label}</p><p className="mt-2 text-xl font-bold">{value}</p></div>)}
    </div>
    {manage && <Panel title="إنشاء فاتورة">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => void submit(e, async () => {
        await apiClient.post('/api/operations/invoices/', { patient: Number(patient) }); setPatient('')
      }, 'تم إنشاء الفاتورة.')}>
        <label className="text-sm">رقم المريض<input className={input} type="number" min="1" required value={patient} onChange={(e) => setPatient(e.target.value)} /></label>
        <PrimaryButton type="submit" disabled={busy}>إنشاء</PrimaryButton>
      </form>
    </Panel>}
    <Panel title="سجل الفواتير">
      <form className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); setPage(1); setSearch(String(data.get('search') || '')); setFilter(String(data.get('status') || '')) }}>
        <SearchInput name="search" className="max-w-48 w-full" placeholder="رقم فاتورة أو مريض" />
        <ModernSelect searchable={false} name="status" className={input + ' max-w-40'} defaultValue=""><option value="">كل الحالات</option><option value="unpaid">غير مدفوعة</option><option value="partial">مدفوعة جزئياً</option><option value="paid">مدفوعة</option></ModernSelect>
        <SecondaryButton type="submit">بحث</SecondaryButton>
      </form>
      {rows.length === 0 ? <EmptyState title="لا توجد فواتير" description="ستظهر فواتير المنشأة هنا." /> : rows.map((row) =>
        <article key={row.id} className="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
          <div><p className="font-semibold">فاتورة #{row.id} · مريض #{row.patient}</p><p className="text-xs text-slate-500">الإجمالي {row.total_amount} · المدفوع {row.paid_amount} · المتبقي {row.balance}</p></div>
          <StatusBadge value={row.status} /><SecondaryButton onClick={() => { setSelected(row); setReference(''); setError('') }}>التفاصيل</SecondaryButton>
        </article>)}
      <div className="flex items-center gap-3"><SecondaryButton disabled={page === 1} onClick={() => setPage(page - 1)}>السابق</SecondaryButton><span>صفحة {page}</span><SecondaryButton disabled={page * 25 >= count} onClick={() => setPage(page + 1)}>التالي</SecondaryButton></div>
    </Panel>
    {selected && <Panel title={`تفاصيل الفاتورة #${selected.id}`}>
      {items.map((item) => <p key={item.id} className="text-sm">• {item.description} × {item.quantity} · {item.total_price}</p>)}
      {payments.map((p) => <p key={p.id} className="text-sm text-teal-700">دفعة #{p.id} · {p.amount}</p>)}
      {manage && selected.status === 'unpaid' && <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(e) => void submit(e, () => apiClient.post(`/api/operations/invoices/${selected.id}/add-service/`, {
        item_type: kind, reference_id: Number(reference), description, quantity: Number(quantity), unit_price: price,
      }), 'تمت إضافة الخدمة.')}>
        <ModernSelect value={kind} onChange={(e) => { setKind(e.target.value); setReference('') }} className={input}>{kinds.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</ModernSelect>
        <SearchInput placeholder="البحث برقم الخدمة" inputMode="numeric" value={serviceSearch} onChange={(e) => { setServiceSearch(e.target.value.replace(/\D/g, '')); setReference('') }} />
        <ModernSelect required value={reference} onChange={(e) => setReference(e.target.value)} className={input}><option value="">اختر خدمة مكتملة</option>{options.map((o) => <option key={o.id} value={o.id}>#{o.id} · {o.label}</option>)}</ModernSelect>
        <input required className={input} placeholder="وصف البند" value={description} onChange={(e) => setDescription(e.target.value)} />
        <input required className={input} type="number" min="0" step="0.01" placeholder="سعر الوحدة المعتمد" value={price} onChange={(e) => setPrice(e.target.value)} />
        <input required className={input} type="number" min="1" placeholder="الكمية" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        <PrimaryButton type="submit" disabled={busy}>إضافة الخدمة</PrimaryButton>
      </form>}
      {manage && Number(selected.balance) > 0 && <form className="mt-4 flex flex-wrap gap-3" onSubmit={(e) => void submit(e, () => apiClient.post('/api/operations/payments/', {
        invoice: selected.id, amount, payment_method: method,
      }), 'تم تسجيل الدفعة.')}>
        <input required className={input + ' max-w-44'} type="number" min="0.01" max={selected.balance} step="0.01" placeholder="مبلغ الدفعة" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <ModernSelect className={input + ' max-w-40'} value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">نقداً</option><option value="card">بطاقة</option><option value="transfer">تحويل</option></ModernSelect>
        <PrimaryButton type="submit" disabled={busy}>تسجيل دفعة</PrimaryButton>
      </form>}
      <InsuranceClaimPanel key={selected.id} invoice={selected.id} canManage={manage} onChanged={async () => { await load(); await loadDetails() }} />
    </Panel>}
  </div>
}
