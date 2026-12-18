import { DataTable } from '../../components/DataTable'
import { TablePagination, useTablePageSize } from '../../components/TablePagination'
import { TableAction } from '../../components/TableAction'
import { ModernSelect } from '../../components/ModernSelect'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Boxes, PackagePlus, Pill } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import {
  ConfirmationDialog,
  EmptyState,
  ErrorAlert,
  PageHeader,
  Panel,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  SuccessAlert,
} from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import { formatDate, formatDateTime } from '../../utils/format'

interface MedicationDispense {
  id: number
  prescription: number
  medication_name: string
  patient: number
  quantity_dispensed: number
  batch_number: string | null
  notes: string
  status: 'dispensed' | 'partially_dispensed' | 'cancelled'
  dispensed_at: string
  deleted_at: string | null
}

interface MedicationStock {
  id: number
  medication_name: string
  batch_number: string
  quantity_available: number
  unit_price: string
  expiry_date: string
  deleted_at: string | null
}

interface WorklistPrescription {
  id: number
  patient: number
  medication_name: string
  quantity_prescribed: number | null
  dispensed_quantity: number
  remaining_quantity: number | null
}

interface WorklistPage {
  count: number
  next: string | null
  previous: string | null
  results: WorklistPrescription[]
}

export function PharmacyPage() {
  const { hasPermission } = useAuth()
  const canDispense = hasPermission('pharmacy.dispense')
  const canManageStock = hasPermission('operations.stock.manage')
  const canViewStock = canManageStock || hasPermission('operations.stock.view')
  const [prescriptions, setPrescriptions] = useState<WorklistPrescription[]>([])
  const [worklistPage, setWorklistPage] = useState(1)
  const { pageSize: worklistPageSize, changePageSize: changeWorklistPageSize } = useTablePageSize(() => setWorklistPage(1))
  const [worklistCount, setWorklistCount] = useState(0)
  const [searchInput, setSearchInput] = useState('')
  const [worklistSearch, setWorklistSearch] = useState('')
  const [dispenses, setDispenses] = useState<MedicationDispense[]>([])
  const [stock, setStock] = useState<MedicationStock[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [stockError, setStockError] = useState('')
  const [actionError, setActionError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const [dispenseForm, setDispenseForm] = useState({
    prescription: '',
    quantity_dispensed: '1',
    batch_number: '',
    notes: '',
  })
  const [stockForm, setStockForm] = useState({
    medication_name: '',
    batch_number: '',
    quantity_available: '',
    unit_price: '',
    expiry_date: '',
  })
  const [editingStock, setEditingStock] = useState<MedicationStock | null>(null)
  const [deletingStock, setDeletingStock] = useState<MedicationStock | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    setStockError('')
    const errors: string[] = []
    const [prescriptionResult, dispenseResult, stockResult] = await Promise.allSettled([
      apiClient.get<WorklistPage>('/api/pharmacy/dispenses/worklist/', { params: { page: worklistPage, page_size: worklistPageSize, search: worklistSearch } }),
      apiClient.get<MedicationDispense[]>('/api/pharmacy/dispenses/'),
      canViewStock ? apiClient.get<MedicationStock[]>('/api/pharmacy/stock/') : Promise.resolve({ data: [] as MedicationStock[] }),
    ])
    if (prescriptionResult.status === 'fulfilled') {
      setPrescriptions(prescriptionResult.value.data.results)
      setWorklistCount(prescriptionResult.value.data.count)
    } else {
      errors.push(getApiErrorMessage(prescriptionResult.reason))
    }
    if (dispenseResult.status === 'fulfilled') {
      setDispenses(dispenseResult.value.data.filter((item) => item.deleted_at === null))
    } else {
      errors.push(getApiErrorMessage(dispenseResult.reason))
    }
    if (stockResult.status === 'fulfilled') {
      setStock(stockResult.value.data.filter((item) => item.deleted_at === null))
    } else {
      setStockError(getApiErrorMessage(stockResult.reason))
    }
    setLoadError(errors.join(' '))
    setLoading(false)
  }, [worklistPage, worklistPageSize, worklistSearch, canViewStock])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const eligiblePrescriptions = prescriptions.filter((item) => (item.remaining_quantity ?? 0) > 0)

  async function submitDispense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post('/api/pharmacy/dispenses/', {
        prescription: Number(dispenseForm.prescription),
        quantity_dispensed: Number(dispenseForm.quantity_dispensed),
        batch_number: dispenseForm.batch_number.trim() || null,
        notes: dispenseForm.notes.trim(),
      })
      setDispenseForm({ prescription: '', quantity_dispensed: '1', batch_number: '', notes: '' })
      setSuccess('تم تسجيل صرف الدواء.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function addStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      const payload = {
        medication_name: stockForm.medication_name.trim(),
        batch_number: stockForm.batch_number.trim(),
        quantity_available: Number(stockForm.quantity_available),
        unit_price: stockForm.unit_price,
        expiry_date: stockForm.expiry_date,
      }
      if (editingStock) {
        await apiClient.patch(`/api/pharmacy/stock/${editingStock.id}/`, payload)
        setEditingStock(null)
        setSuccess('تم تحديث دفعة المخزون.')
      } else {
        await apiClient.post('/api/pharmacy/stock/', payload)
        setSuccess('تمت إضافة دفعة إلى مخزون الأدوية.')
      }
      setStockForm({ medication_name: '', batch_number: '', quantity_available: '', unit_price: '', expiry_date: '' })
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  function startEditingStock(item: MedicationStock) {
    setEditingStock(item)
    setStockForm({
      medication_name: item.medication_name,
      batch_number: item.batch_number,
      quantity_available: String(item.quantity_available),
      unit_price: item.unit_price,
      expiry_date: item.expiry_date,
    })
    setActionError('')
  }

  async function removeStock() {
    if (!deletingStock) return
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.delete(`/api/pharmacy/stock/${deletingStock.id}/`)
      setDeletingStock(null)
      setSuccess('تم حذف دفعة المخزون من العرض.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const dispenseRows = dispenses
  const today = new Date().toISOString().slice(0, 10)
  const soonDate = new Date()
  soonDate.setDate(soonDate.getDate() + 30)
  const expiringCutoff = soonDate.toISOString().slice(0, 10)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="الصيدلية"
        title="صرف الأدوية والمخزون"
        description="اصرف الوصفات النشطة وراجع دفعات المخزون وكمياتها وتواريخ صلاحيتها."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><Pill size={15} /> مساحة عمل الصيدلية</span>}
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}

      {canDispense && (
        <Panel title="صرف دواء" description="يمكن صرف الوصفات النشطة فقط. يتحقق الخادم من المخزون المتاح وتاريخ الصلاحية.">
          <form className="mb-4 flex flex-wrap items-center gap-2" onSubmit={(event) => {
            event.preventDefault(); setWorklistPage(1); setWorklistSearch(searchInput.trim())
            setDispenseForm({ ...dispenseForm, prescription: '' })
          }}>
            <input aria-label="البحث عن دواء" placeholder="البحث باسم الدواء" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} className="h-10 rounded-xl border border-slate-200 px-3 text-sm" />
            <SecondaryButton type="submit">بحث</SecondaryButton>
          </form>
          <TablePagination page={worklistPage} total={worklistCount} pageSize={worklistPageSize} disabled={loading}
            onPageChange={(page) => { setWorklistPage(page); setDispenseForm((form) => ({ ...form, prescription: '' })) }}
            onPageSizeChange={(size) => { changeWorklistPageSize(size); setDispenseForm((form) => ({ ...form, prescription: '' })) }} />
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => void submitDispense(event)}>
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">الوصفة الطبية</span>
              <ModernSelect required value={dispenseForm.prescription} onChange={(event) => setDispenseForm({ ...dispenseForm, prescription: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                <option value="">اختر وصفة طبية نشطة</option>
                {eligiblePrescriptions.map((item) => <option key={item.id} value={item.id}>#{item.id} · {item.medication_name} · مريض #{item.patient} · المتبقي {item.remaining_quantity}</option>)}
              </ModernSelect>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">الكمية</span>
              <input required min="1" type="number" value={dispenseForm.quantity_dispensed} onChange={(event) => setDispenseForm({ ...dispenseForm, quantity_dispensed: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">رقم التشغيلة (اختياري)</span>
              <input value={dispenseForm.batch_number} onChange={(event) => setDispenseForm({ ...dispenseForm, batch_number: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <label className="block sm:col-span-3">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">ملاحظات</span>
              <input value={dispenseForm.notes} onChange={(event) => setDispenseForm({ ...dispenseForm, notes: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <div className="flex items-end">
              <PrimaryButton type="submit" disabled={saving || eligiblePrescriptions.length === 0}><PackagePlus size={15} />تسجيل الصرف</PrimaryButton>
            </div>
          </form>
          {eligiblePrescriptions.length === 0 && <p className="mt-3 text-xs text-slate-500">لا توجد وصفات نشطة متاحة للصرف.</p>}
        </Panel>
      )}

      {canViewStock && <Panel title="مخزون الأدوية" description="تُعرض الدفعات مع كمياتها الحالية وتواريخ صلاحيتها.">
        {stockError && <div className="mb-4"><ErrorAlert>{stockError}</ErrorAlert></div>}
        {canManageStock && (
          <form className="mb-5 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(event) => void addStock(event)}>
            <StockField label="الدواء" required value={stockForm.medication_name} onChange={(value) => setStockForm({ ...stockForm, medication_name: value })} />
            <StockField label="رقم التشغيلة" required value={stockForm.batch_number} onChange={(value) => setStockForm({ ...stockForm, batch_number: value })} />
            <StockField label="الكمية" required type="number" min="0" value={stockForm.quantity_available} onChange={(value) => setStockForm({ ...stockForm, quantity_available: value })} />
            <StockField label="سعر الوحدة" required type="number" min="0" step="0.01" value={stockForm.unit_price} onChange={(value) => setStockForm({ ...stockForm, unit_price: value })} />
            <StockField label="تاريخ الصلاحية" required type="date" value={stockForm.expiry_date} onChange={(value) => setStockForm({ ...stockForm, expiry_date: value })} />
            <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-5"><PrimaryButton type="submit" disabled={saving}><Boxes size={15} />{editingStock ? 'حفظ الدفعة' : 'إضافة دفعة'}</PrimaryButton>{editingStock && <SecondaryButton disabled={saving} onClick={() => { setEditingStock(null); setStockForm({ medication_name: '', batch_number: '', quantity_available: '', unit_price: '', expiry_date: '' }) }}>إلغاء التعديل</SecondaryButton>}</div>
          </form>
        )}
        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">جارٍ تحميل المخزون…</p>
        ) : stock.length === 0 ? (
          <EmptyState title="لا توجد دفعات مخزون" description="ستظهر هنا دفعات الأدوية المضافة لهذه المنشأة." />
        ) : (
          <div className="overflow-x-auto">
            <DataTable sortableColumns={[0, 1, 2, 3, 4]} className="w-full min-w-[760px] text-start">
            <thead><tr className="border-b border-slate-100 text-start text-xs font-bold uppercase text-slate-400"><th className="px-3 py-3">الدواء</th><th className="px-3 py-3">التشغيلة</th><th className="px-3 py-3">المتاح</th><th className="px-3 py-3">السعر</th><th className="px-3 py-3">تاريخ الصلاحية</th><th className="px-3 py-3">الإجراءات</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {stock.map((item) => (
                  <tr key={item.id}>
                    <td className="px-3 py-3 text-sm font-semibold text-slate-800">{item.medication_name}</td>
                    <td className="px-3 py-3 text-sm text-slate-600">{item.batch_number}</td>
                    <td className="px-3 py-3 text-sm text-slate-600">{item.quantity_available}</td>
                    <td className="px-3 py-3 text-sm text-slate-600">{item.unit_price}</td>
                    <td data-sort={item.expiry_date} className="px-3 py-3 text-sm text-slate-600">
                      <span>{formatDate(item.expiry_date)}</span>
                      {item.expiry_date < today && <span className="ms-2 rounded-full bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700">منتهية الصلاحية</span>}
                      {item.expiry_date >= today && item.expiry_date <= expiringCutoff && <span className="ms-2 rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800">توشك على الانتهاء</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {canManageStock && <div className="flex gap-2"><TableAction action="edit" disabled={saving} onClick={() => startEditingStock(item)} /><TableAction action="delete" disabled={saving} onClick={() => setDeletingStock(item)} /></div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
        )}
        {!canManageStock && <p className="mt-3 text-xs text-slate-500">تتطلب إضافة المخزون صلاحية <code>operations.stock.manage</code>.</p>}
      </Panel>}

      <Panel title="عمليات الصرف الأخيرة">
        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">جارٍ تحميل سجلات الصرف…</p>
        ) : dispenseRows.length === 0 ? (
          <EmptyState title="لا توجد سجلات صرف" description="ستظهر هنا عمليات الصرف الكاملة والجزئية." />
        ) : (
          <div className="space-y-2">
            {dispenseRows.map((item) => (
              <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
                <div>
                  <p className="font-semibold text-slate-800">{item.medication_name || `وصفة رقم ${item.prescription}`}</p>
                  <p className="mt-1 text-xs text-slate-500">المريض رقم {item.patient} · الكمية {item.quantity_dispensed}{item.batch_number ? ` · التشغيلة ${item.batch_number}` : ''} · {formatDateTime(item.dispensed_at)}</p>
                </div>
                <StatusBadge value={item.status} />
              </article>
            ))}
          </div>
        )}
      </Panel>
      {deletingStock && (
        <ConfirmationDialog
          message="سيُحذف سجل الدفعة من العرض مع الاحتفاظ به في السجل التاريخي. تأكد من صحة رقم التشغيلة قبل المتابعة."
          confirmLabel={saving ? 'جارٍ الحذف…' : 'حذف الدفعة'}
          disabled={saving}
          error={actionError}
          onClose={() => setDeletingStock(null)}
          onConfirm={() => void removeStock()}
        />
      )}
    </div>
  )
}

function StockField({
  label,
  value,
  onChange,
  type = 'text',
  required = false,
  min,
  step,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
  required?: boolean
  min?: string
  step?: string
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold text-slate-600">{label}</span>
      <input type={type} required={required} min={min} step={step} value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm" />
    </label>
  )
}
