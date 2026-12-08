import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { BedDouble, CalendarDays, CircleDollarSign, Plus, UserRoundCheck } from 'lucide-react'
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
import type { Department } from '../../types/clinical'
import { formatDateTime } from '../../utils/format'

interface Appointment {
  id: number
  department: number
  patient: number
  provider: number | null
  appointment_date: string
  queue_number: number
  status: 'scheduled' | 'checked_in' | 'in_progress' | 'completed' | 'cancelled'
  reason: string
  deleted_at: string | null
}

interface Invoice {
  id: number
  patient: number
  encounter: number | null
  total_amount: string
  status: 'unpaid' | 'partial' | 'paid'
  deleted_at: string | null
}

interface InvoiceItem {
  id: number
  invoice: number
  item_type: 'encounter' | 'lab' | 'pharmacy' | 'bed'
  reference_id: number | null
  description: string
  quantity: number
  unit_price: string
  total_price: string
  deleted_at: string | null
}

interface Payment {
  id: number
  invoice: number
  amount: string
  payment_method: 'cash' | 'card' | 'transfer'
  paid_at: string
  deleted_at: string | null
}

interface Ward {
  id: number
  department: number
  name: string
  floor: string | null
  deleted_at: string | null
}

interface Bed {
  id: number
  ward: number
  bed_number: string
  status: 'available' | 'occupied' | 'maintenance'
  deleted_at: string | null
}

interface BedAdmission {
  id: number
  bed: number
  patient: number
  encounter: number
  admitted_at: string
  discharged_at: string | null
  deleted_at: string | null
}

const appointmentStatuses: Appointment['status'][] = [
  'scheduled',
  'checked_in',
  'in_progress',
  'completed',
  'cancelled',
]

export function OperationsPage() {
  const { hasPermission } = useAuth()
  const [departments, setDepartments] = useState<Department[]>([])
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [invoiceItems, setInvoiceItems] = useState<InvoiceItem[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [wards, setWards] = useState<Ward[]>([])
  const [beds, setBeds] = useState<Bed[]>([])
  const [admissions, setAdmissions] = useState<BedAdmission[]>([])
  const [loading, setLoading] = useState(true)
  const [loadErrors, setLoadErrors] = useState<string[]>([])
  const [queueDate, setQueueDate] = useState(new Date().toISOString().slice(0, 10))
  const [queueDepartment, setQueueDepartment] = useState('')
  const [actionError, setActionError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const [appointmentForm, setAppointmentForm] = useState({
    department: '',
    patient: '',
    provider: '',
    appointment_date: '',
    reason: '',
  })
  const [invoiceForm, setInvoiceForm] = useState({ patient: '', encounter: '' })
  const [itemForm, setItemForm] = useState({
    invoice: '',
    item_type: 'encounter',
    reference_id: '',
    description: '',
    quantity: '1',
    unit_price: '',
  })
  const [paymentForm, setPaymentForm] = useState({ invoice: '', amount: '', payment_method: 'cash' })
  const [wardForm, setWardForm] = useState({ department: '', name: '', floor: '' })
  const [bedForm, setBedForm] = useState({ ward: '', bed_number: '' })
  const [admissionForm, setAdmissionForm] = useState({ bed: '', patient: '', encounter: '' })

  const canViewAppointments = hasPermission('operations.appointments.view')
  const canManageAppointments = hasPermission('operations.appointments.manage')
  const canViewBilling = hasPermission('operations.billing.view')
  const canManageBilling = hasPermission('operations.billing.manage')
  const canViewBeds = hasPermission('operations.beds.view')
  const canManageBeds = hasPermission('operations.beds.manage')

  const loadData = useCallback(async () => {
    setLoading(true)
    const errors: string[] = []

    async function loadList<T>(
      allowed: boolean,
      endpoint: string,
      label: string,
      update: (items: T[]) => void,
      filter: (items: T[]) => T[] = (items) => items,
    ) {
      if (!allowed) {
        update([])
        return
      }
      try {
        const response = await apiClient.get<T[]>(endpoint)
        update(filter(response.data))
      } catch (error) {
        errors.push(`${label}: ${getApiErrorMessage(error)}`)
      }
    }

    await Promise.all([
      loadList(canManageAppointments || canManageBeds, '/api/core/departments/', 'Departments', setDepartments),
      loadList(canViewAppointments, '/api/operations/appointments/', 'Appointments', setAppointments, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBilling, '/api/operations/invoices/', 'Billing', setInvoices, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBilling, '/api/operations/invoice-items/', 'Invoice items', setInvoiceItems, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBilling, '/api/operations/payments/', 'Payments', setPayments, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBeds, '/api/operations/wards/', 'Wards', setWards, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBeds, '/api/operations/beds/', 'Beds', setBeds, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBeds, '/api/operations/bed-admissions/', 'Admissions', setAdmissions, (items) => items.filter((item) => item.deleted_at === null)),
    ])
    setLoadErrors(errors)
    setLoading(false)
  }, [canManageAppointments, canManageBeds, canViewAppointments, canViewBilling, canViewBeds])

  useEffect(() => {
    void loadData()
  }, [loadData])

  async function submit(
    event: FormEvent<HTMLFormElement>,
    request: () => Promise<unknown>,
    message: string,
    reset: () => void,
  ) {
    event.preventDefault()
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await request()
      reset()
      setSuccess(message)
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  function createAppointment(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/appointments/', {
      department: Number(appointmentForm.department),
      patient: Number(appointmentForm.patient),
      provider: appointmentForm.provider ? Number(appointmentForm.provider) : null,
      appointment_date: new Date(appointmentForm.appointment_date).toISOString(),
      reason: appointmentForm.reason.trim(),
    }), 'Appointment added to the daily queue.', () => setAppointmentForm({ department: '', patient: '', provider: '', appointment_date: '', reason: '' }))
  }

  function createInvoice(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/invoices/', {
      patient: Number(invoiceForm.patient),
      encounter: invoiceForm.encounter ? Number(invoiceForm.encounter) : null,
    }), 'Invoice created.', () => setInvoiceForm({ patient: '', encounter: '' }))
  }

  function createInvoiceItem(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/invoice-items/', {
      invoice: Number(itemForm.invoice),
      item_type: itemForm.item_type,
      reference_id: itemForm.reference_id ? Number(itemForm.reference_id) : null,
      description: itemForm.description.trim(),
      quantity: Number(itemForm.quantity),
      unit_price: itemForm.unit_price,
    }), 'Invoice item added and total recalculated.', () => setItemForm({ ...itemForm, description: '', reference_id: '' }))
  }

  function createPayment(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/payments/', {
      invoice: Number(paymentForm.invoice),
      amount: paymentForm.amount,
      payment_method: paymentForm.payment_method,
    }), 'Payment recorded and invoice status updated.', () => setPaymentForm({ ...paymentForm, amount: '' }))
  }

  function createWard(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/wards/', {
      department: Number(wardForm.department),
      name: wardForm.name.trim(),
      floor: wardForm.floor.trim() || null,
    }), 'Ward created.', () => setWardForm({ department: '', name: '', floor: '' }))
  }

  function createBed(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/beds/', {
      ward: Number(bedForm.ward),
      bed_number: bedForm.bed_number.trim(),
    }), 'Bed created.', () => setBedForm({ ward: '', bed_number: '' }))
  }

  function createAdmission(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/bed-admissions/', {
      bed: Number(admissionForm.bed),
      patient: Number(admissionForm.patient),
      encounter: Number(admissionForm.encounter),
    }), 'Patient admitted to the selected bed.', () => setAdmissionForm({ bed: '', patient: '', encounter: '' }))
  }

  async function updateAppointmentStatus(id: number, status: Appointment['status']) {
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.patch(`/api/operations/appointments/${id}/`, { status })
      setSuccess('Appointment status updated.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function dischargeAdmission(id: number) {
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post(`/api/operations/bed-admissions/${id}/discharge/`)
      setSuccess('Admission discharged and bed released.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const activeInvoices = invoices.filter((invoice) => invoice.status !== 'paid')
  const availableBeds = beds.filter((bed) => bed.status === 'available')
  const queuedAppointments = appointments.filter((appointment) =>
    (!queueDate || new Date(appointment.appointment_date).toISOString().slice(0, 10) === queueDate) &&
    (!queueDepartment || appointment.department === Number(queueDepartment)),
  )

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Facility operations"
        title="Appointments, billing & beds"
        description="Manage the department queue, patient invoices and payments, and inpatient bed admissions."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><CalendarDays size={15} /> Daily operations</span>}
      />
      {loadErrors.map((error) => <ErrorAlert key={error}>{error}</ErrorAlert>)}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {loading && <p className="text-sm text-slate-500">Loading organization operations…</p>}

      {canViewAppointments && (
        <Panel title="Appointments queue" description="Queue numbers are assigned per organization, department, and appointment date.">
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            <TextField label="Queue date" type="date" value={queueDate} onChange={setQueueDate} />
            <SelectField label="Department filter" value={queueDepartment} onChange={setQueueDepartment} options={departments.map((item) => [String(item.id), item.name])} />
          </div>
          {canManageAppointments && (
            <form className="mb-5 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(event) => void createAppointment(event)}>
              <SelectField label="Department" required value={appointmentForm.department} onChange={(value) => setAppointmentForm({ ...appointmentForm, department: value })} options={departments.map((item) => [String(item.id), item.name])} />
              <TextField label="Patient ID" required type="number" value={appointmentForm.patient} onChange={(value) => setAppointmentForm({ ...appointmentForm, patient: value })} />
              <TextField label="Provider ID (optional)" type="number" value={appointmentForm.provider} onChange={(value) => setAppointmentForm({ ...appointmentForm, provider: value })} />
              <TextField label="Appointment date" required type="datetime-local" value={appointmentForm.appointment_date} onChange={(value) => setAppointmentForm({ ...appointmentForm, appointment_date: value })} />
              <TextField label="Reason" value={appointmentForm.reason} onChange={(value) => setAppointmentForm({ ...appointmentForm, reason: value })} />
              <div className="sm:col-span-2 lg:col-span-5"><PrimaryButton type="submit" disabled={saving}><Plus size={15} />Add appointment</PrimaryButton></div>
            </form>
          )}
          {queuedAppointments.length === 0 ? (
            <EmptyState title="Queue is empty" description="No appointments match the selected date and department." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-start">
                <thead><tr className="border-b border-slate-100 text-xs font-bold uppercase text-slate-400"><th className="px-3 py-3">Queue</th><th className="px-3 py-3">Patient</th><th className="px-3 py-3">Department</th><th className="px-3 py-3">Date</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Update</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {queuedAppointments.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-3 font-semibold text-slate-800">#{item.queue_number}</td>
                      <td className="px-3 py-3 text-sm text-slate-600">Patient #{item.patient}</td>
                      <td className="px-3 py-3 text-sm text-slate-600">{departments.find((department) => department.id === item.department)?.name ?? `#${item.department}`}</td>
                      <td className="px-3 py-3 text-sm text-slate-600">{formatDateTime(item.appointment_date)}</td>
                      <td className="px-3 py-3"><StatusBadge value={item.status} /></td>
                      <td className="px-3 py-3">
                        {canManageAppointments ? (
                          <select disabled={saving} value={item.status} onChange={(event) => void updateAppointmentStatus(item.id, event.target.value as Appointment['status'])} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs">
                            {appointmentStatuses.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}
                          </select>
                        ) : <span className="text-xs text-slate-400">View only</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {canViewBilling && (
        <Panel title="Billing" description="Invoices recalculate totals and payment status as line items and payments are recorded.">
          {canManageBilling && (
            <div className="grid gap-5 lg:grid-cols-3">
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createInvoice(event)}>
                <h3 className="text-sm font-semibold text-slate-800">Create invoice</h3>
                <TextField label="Patient ID" required type="number" value={invoiceForm.patient} onChange={(value) => setInvoiceForm({ ...invoiceForm, patient: value })} />
                <TextField label="Encounter ID (optional)" type="number" value={invoiceForm.encounter} onChange={(value) => setInvoiceForm({ ...invoiceForm, encounter: value })} />
                <PrimaryButton type="submit" disabled={saving}><CircleDollarSign size={15} />Create invoice</PrimaryButton>
              </form>
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createInvoiceItem(event)}>
                <h3 className="text-sm font-semibold text-slate-800">Add invoice item</h3>
                <SelectField label="Invoice" required value={itemForm.invoice} onChange={(value) => setItemForm({ ...itemForm, invoice: value })} options={invoices.map((item) => [String(item.id), `#${item.id} · ${item.status}`])} />
                <SelectField label="Item type" value={itemForm.item_type} onChange={(value) => setItemForm({ ...itemForm, item_type: value })} options={['encounter', 'lab', 'pharmacy', 'bed'].map((value) => [value, value])} />
                <TextField label="Description" required value={itemForm.description} onChange={(value) => setItemForm({ ...itemForm, description: value })} />
                <div className="grid grid-cols-2 gap-3">
                  <TextField label="Quantity" required min="1" type="number" value={itemForm.quantity} onChange={(value) => setItemForm({ ...itemForm, quantity: value })} />
                  <TextField label="Unit price" required min="0" step="0.01" type="number" value={itemForm.unit_price} onChange={(value) => setItemForm({ ...itemForm, unit_price: value })} />
                </div>
                <TextField label="Reference ID (optional)" type="number" value={itemForm.reference_id} onChange={(value) => setItemForm({ ...itemForm, reference_id: value })} />
                <PrimaryButton type="submit" disabled={saving || invoices.length === 0}><Plus size={15} />Add line item</PrimaryButton>
              </form>
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createPayment(event)}>
                <h3 className="text-sm font-semibold text-slate-800">Record payment</h3>
                <SelectField label="Open invoice" required value={paymentForm.invoice} onChange={(value) => setPaymentForm({ ...paymentForm, invoice: value })} options={activeInvoices.map((item) => [String(item.id), `#${item.id} · ${item.status} · ${item.total_amount}`])} />
                <TextField label="Amount" required min="0.01" step="0.01" type="number" value={paymentForm.amount} onChange={(value) => setPaymentForm({ ...paymentForm, amount: value })} />
                <SelectField label="Method" value={paymentForm.payment_method} onChange={(value) => setPaymentForm({ ...paymentForm, payment_method: value })} options={['cash', 'card', 'transfer'].map((value) => [value, value])} />
                <PrimaryButton type="submit" disabled={saving || activeInvoices.length === 0}><Plus size={15} />Record payment</PrimaryButton>
              </form>
            </div>
          )}
          <div className="mt-5 space-y-3">
            {invoices.length === 0 ? <EmptyState title="No invoices" description="Invoices for this facility will appear here." /> : invoices.map((invoice) => (
              <article key={invoice.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><p className="font-semibold text-slate-900">Invoice #{invoice.id} · Patient #{invoice.patient}</p><p className="mt-1 text-xs text-slate-500">{invoice.encounter ? `Encounter #${invoice.encounter} · ` : ''}{invoiceItems.filter((item) => item.invoice === invoice.id).length} line item(s) · {payments.filter((payment) => payment.invoice === invoice.id).length} payment(s)</p></div>
                  <div className="flex items-center gap-3"><span className="font-semibold text-slate-800">{invoice.total_amount}</span><StatusBadge value={invoice.status} /></div>
                </div>
              </article>
            ))}
          </div>
        </Panel>
      )}

      {canViewBeds && (
        <Panel title="Wards & beds" description="Admitting a patient occupies an available bed; discharging releases it.">
          {canManageBeds && (
            <div className="mb-5 grid gap-4 lg:grid-cols-3">
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createWard(event)}>
                <h3 className="text-sm font-semibold text-slate-800">Create ward</h3>
                <SelectField label="Department" required value={wardForm.department} onChange={(value) => setWardForm({ ...wardForm, department: value })} options={departments.map((item) => [String(item.id), item.name])} />
                <TextField label="Ward name" required value={wardForm.name} onChange={(value) => setWardForm({ ...wardForm, name: value })} />
                <TextField label="Floor (optional)" value={wardForm.floor} onChange={(value) => setWardForm({ ...wardForm, floor: value })} />
                <PrimaryButton type="submit" disabled={saving}><Plus size={15} />Create ward</PrimaryButton>
              </form>
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createBed(event)}>
                <h3 className="text-sm font-semibold text-slate-800">Add bed</h3>
                <SelectField label="Ward" required value={bedForm.ward} onChange={(value) => setBedForm({ ...bedForm, ward: value })} options={wards.map((item) => [String(item.id), item.name])} />
                <TextField label="Bed number" required value={bedForm.bed_number} onChange={(value) => setBedForm({ ...bedForm, bed_number: value })} />
                <PrimaryButton type="submit" disabled={saving || wards.length === 0}><Plus size={15} />Add bed</PrimaryButton>
              </form>
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createAdmission(event)}>
                <h3 className="text-sm font-semibold text-slate-800">Admit patient</h3>
                <SelectField label="Available bed" required value={admissionForm.bed} onChange={(value) => setAdmissionForm({ ...admissionForm, bed: value })} options={availableBeds.map((item) => [String(item.id), `${item.bed_number} · ${wards.find((ward) => ward.id === item.ward)?.name ?? `Ward #${item.ward}`}`])} />
                <TextField label="Patient ID" required type="number" value={admissionForm.patient} onChange={(value) => setAdmissionForm({ ...admissionForm, patient: value })} />
                <TextField label="Encounter ID" required type="number" value={admissionForm.encounter} onChange={(value) => setAdmissionForm({ ...admissionForm, encounter: value })} />
                <PrimaryButton type="submit" disabled={saving || availableBeds.length === 0}><UserRoundCheck size={15} />Admit</PrimaryButton>
              </form>
            </div>
          )}
          {beds.length === 0 ? <EmptyState title="No beds configured" description="Beds and their occupancy status will appear here." /> : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {beds.map((bed) => (
                <article key={bed.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-800"><BedDouble size={18} /></span><div><p className="font-semibold text-slate-900">{bed.bed_number}</p><p className="text-xs text-slate-500">{wards.find((ward) => ward.id === bed.ward)?.name ?? `Ward #${bed.ward}`}</p></div></div>
                    <StatusBadge value={bed.status} />
                  </div>
                </article>
              ))}
            </div>
          )}
          {admissions.filter((item) => !item.discharged_at).length > 0 && (
            <div className="mt-5 space-y-2 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">Current admissions</h3>
              {admissions.filter((item) => !item.discharged_at).map((admission) => (
                <div key={admission.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3">
                  <p className="text-sm text-slate-700">Patient #{admission.patient} · Bed #{admission.bed} · Encounter #{admission.encounter} · {formatDateTime(admission.admitted_at)}</p>
                  {canManageBeds && <PrimaryButton disabled={saving} onClick={() => void dischargeAdmission(admission.id)}>Discharge</PrimaryButton>}
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {!canViewAppointments && !canViewBilling && !canViewBeds && (
        <ErrorAlert>Your account does not have permission to view appointments, billing, or beds.</ErrorAlert>
      )}
    </div>
  )
}

function TextField({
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

function SelectField({
  label,
  value,
  onChange,
  options,
  required = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: [string, string][]
  required?: boolean
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold text-slate-600">{label}</span>
      <select required={required} value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
        <option value="">Select</option>
        {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </select>
    </label>
  )
}
