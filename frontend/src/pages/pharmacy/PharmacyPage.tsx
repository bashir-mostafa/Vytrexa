import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Boxes, PackagePlus, Pill } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import {
  EmptyState,
  ErrorAlert,
  PageHeader,
  Panel,
  PrimaryButton,
  StatusBadge,
  SuccessAlert,
} from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import type { Prescription } from '../../types/clinical'
import { formatDate, formatDateTime } from '../../utils/format'

interface MedicationDispense {
  id: number
  prescription: number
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

export function PharmacyPage() {
  const { hasPermission } = useAuth()
  const canDispense = hasPermission('pharmacy.dispense')
  const canManageStock = hasPermission('operations.stock.manage')
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([])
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

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    setStockError('')
    const errors: string[] = []
    const [prescriptionResult, dispenseResult, stockResult] = await Promise.allSettled([
      apiClient.get<Prescription[]>('/api/clinical/prescriptions/'),
      apiClient.get<MedicationDispense[]>('/api/pharmacy/dispenses/'),
      apiClient.get<MedicationStock[]>('/api/operations/medication-stock/'),
    ])
    if (prescriptionResult.status === 'fulfilled') {
      setPrescriptions(prescriptionResult.value.data.filter((item) => item.deleted_at === null))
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
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const eligiblePrescriptions = prescriptions.filter((item) => item.status === 'active')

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
      setSuccess('Medication dispense recorded.')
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
      await apiClient.post('/api/operations/medication-stock/', {
        medication_name: stockForm.medication_name.trim(),
        batch_number: stockForm.batch_number.trim(),
        quantity_available: Number(stockForm.quantity_available),
        unit_price: stockForm.unit_price,
        expiry_date: stockForm.expiry_date,
      })
      setStockForm({ medication_name: '', batch_number: '', quantity_available: '', unit_price: '', expiry_date: '' })
      setSuccess('Medication stock batch added.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const dispenseRows = dispenses.map((dispense) => ({
    ...dispense,
    prescriptionRecord: prescriptions.find((item) => item.id === dispense.prescription),
  }))
  const today = new Date().toISOString().slice(0, 10)
  const soonDate = new Date()
  soonDate.setDate(soonDate.getDate() + 30)
  const expiringCutoff = soonDate.toISOString().slice(0, 10)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Pharmacy"
        title="Dispensing & stock"
        description="Fulfill active prescriptions and review inventory batches, quantities, and expiry dates."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><Pill size={15} /> Pharmacy workspace</span>}
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}

      {canDispense && (
        <Panel title="Dispense medication" description="Only active prescriptions can be fulfilled. The server validates eligible stock and expiry.">
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => void submitDispense(event)}>
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Prescription</span>
              <select required value={dispenseForm.prescription} onChange={(event) => setDispenseForm({ ...dispenseForm, prescription: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
                <option value="">Select an active prescription</option>
                {eligiblePrescriptions.map((item) => <option key={item.id} value={item.id}>#{item.id} · {item.medication_name} · Patient #{item.patient}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Quantity</span>
              <input required min="1" type="number" value={dispenseForm.quantity_dispensed} onChange={(event) => setDispenseForm({ ...dispenseForm, quantity_dispensed: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Batch (optional)</span>
              <input value={dispenseForm.batch_number} onChange={(event) => setDispenseForm({ ...dispenseForm, batch_number: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <label className="block sm:col-span-3">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Notes</span>
              <input value={dispenseForm.notes} onChange={(event) => setDispenseForm({ ...dispenseForm, notes: event.target.value })} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
            </label>
            <div className="flex items-end">
              <PrimaryButton type="submit" disabled={saving || eligiblePrescriptions.length === 0}><PackagePlus size={15} />Record dispense</PrimaryButton>
            </div>
          </form>
          {eligiblePrescriptions.length === 0 && <p className="mt-3 text-xs text-slate-500">No active prescriptions are available for dispensing.</p>}
        </Panel>
      )}

      <Panel title="Medication stock" description="Batches are shown with their current quantity and expiry date.">
        {stockError && <div className="mb-4"><ErrorAlert>{stockError}</ErrorAlert></div>}
        {canManageStock && (
          <form className="mb-5 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(event) => void addStock(event)}>
            <StockField label="Medication" required value={stockForm.medication_name} onChange={(value) => setStockForm({ ...stockForm, medication_name: value })} />
            <StockField label="Batch number" required value={stockForm.batch_number} onChange={(value) => setStockForm({ ...stockForm, batch_number: value })} />
            <StockField label="Quantity" required type="number" min="0" value={stockForm.quantity_available} onChange={(value) => setStockForm({ ...stockForm, quantity_available: value })} />
            <StockField label="Unit price" required type="number" min="0" step="0.01" value={stockForm.unit_price} onChange={(value) => setStockForm({ ...stockForm, unit_price: value })} />
            <StockField label="Expiry date" required type="date" value={stockForm.expiry_date} onChange={(value) => setStockForm({ ...stockForm, expiry_date: value })} />
            <div className="sm:col-span-2 lg:col-span-5"><PrimaryButton type="submit" disabled={saving}><Boxes size={15} />Add batch</PrimaryButton></div>
          </form>
        )}
        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">Loading inventory…</p>
        ) : stock.length === 0 ? (
          <EmptyState title="No stock batches" description="Medication batches added for this organization will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px] text-start">
              <thead><tr className="border-b border-slate-100 text-start text-xs font-bold uppercase text-slate-400"><th className="px-3 py-3">Medication</th><th className="px-3 py-3">Batch</th><th className="px-3 py-3">Available</th><th className="px-3 py-3">Price</th><th className="px-3 py-3">Expires</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {stock.map((item) => (
                  <tr key={item.id}>
                    <td className="px-3 py-3 text-sm font-semibold text-slate-800">{item.medication_name}</td>
                    <td className="px-3 py-3 text-sm text-slate-600">{item.batch_number}</td>
                    <td className="px-3 py-3 text-sm text-slate-600">{item.quantity_available}</td>
                    <td className="px-3 py-3 text-sm text-slate-600">{item.unit_price}</td>
                    <td className="px-3 py-3 text-sm text-slate-600">
                      <span>{formatDate(item.expiry_date)}</span>
                      {item.expiry_date < today && <span className="ms-2 rounded-full bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700">Expired</span>}
                      {item.expiry_date >= today && item.expiry_date <= expiringCutoff && <span className="ms-2 rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800">Expires soon</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!canManageStock && <p className="mt-3 text-xs text-slate-500">Adding stock requires <code>operations.stock.manage</code>.</p>}
      </Panel>

      <Panel title="Recent dispensing">
        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">Loading dispensing records…</p>
        ) : dispenseRows.length === 0 ? (
          <EmptyState title="No dispensing records" description="Completed and partial dispenses will appear here." />
        ) : (
          <div className="space-y-2">
            {dispenseRows.map((item) => (
              <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
                <div>
                  <p className="font-semibold text-slate-800">{item.prescriptionRecord?.medication_name ?? `Prescription #${item.prescription}`}</p>
                  <p className="mt-1 text-xs text-slate-500">Patient #{item.patient} · Quantity {item.quantity_dispensed}{item.batch_number ? ` · Batch ${item.batch_number}` : ''} · {formatDateTime(item.dispensed_at)}</p>
                </div>
                <StatusBadge value={item.status} />
              </article>
            ))}
          </div>
        )}
      </Panel>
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
