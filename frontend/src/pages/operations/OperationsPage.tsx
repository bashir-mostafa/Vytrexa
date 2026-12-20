import { LoadingState } from '../../components/OperationalUI'
import { DataTable } from '../../components/tables/DataTable'
import { TableAction } from '../../components/tables/TableAction'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { Link } from 'react-router-dom'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { BedDouble, CalendarDays, CircleDollarSign, Pencil, Plus, Trash2, UserRoundCheck } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import {
  ConfirmationDialog,
  EmptyState,
  ErrorAlert,
  PageHeader,
  Panel,
  Modal,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  SuccessAlert,
  getStatusLabel,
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
  status: 'scheduled' | 'checked_in' | 'in_progress' | 'completed' | 'cancelled' | 'no_show'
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
  'no_show',
]
const nextAppointmentStatuses: Record<Appointment['status'], Appointment['status'][]> = {
  scheduled: ['checked_in', 'cancelled', 'no_show'], checked_in: ['in_progress', 'cancelled'],
  in_progress: ['completed'], completed: [], cancelled: [], no_show: [],
}

type EditableOperation =
  | { kind: 'appointment'; id: number }
  | { kind: 'invoice_item'; id: number }
  | { kind: 'ward'; id: number }
  | { kind: 'bed'; id: number }

function toLocalDateTime(value: string) {
  const date = new Date(value)
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
}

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
  const [editing, setEditing] = useState<EditableOperation | null>(null)
  const [editForm, setEditForm] = useState<Record<string, string>>({})
  const [confirmation, setConfirmation] = useState<{
    message: string
    confirmLabel: string
    action: () => Promise<void>
  } | null>(null)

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
      loadList(canManageAppointments || canManageBeds, '/api/core/departments/', 'الأقسام', setDepartments),
      loadList(canViewAppointments, '/api/operations/appointments/', 'المواعيد', setAppointments, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBilling, '/api/operations/invoices/', 'الفوترة', setInvoices, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBilling, '/api/operations/invoice-items/', 'بنود الفواتير', setInvoiceItems, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBilling, '/api/operations/payments/', 'المدفوعات', setPayments, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBeds, '/api/operations/wards/', 'الأجنحة', setWards, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBeds, '/api/operations/beds/', 'الأسرّة', setBeds, (items) => items.filter((item) => item.deleted_at === null)),
      loadList(canViewBeds, '/api/operations/bed-admissions/', 'حالات الإدخال', setAdmissions, (items) => items.filter((item) => item.deleted_at === null)),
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
    const payload = {
      department: Number(appointmentForm.department),
      patient: Number(appointmentForm.patient),
      provider: appointmentForm.provider ? Number(appointmentForm.provider) : null,
      appointment_date: new Date(appointmentForm.appointment_date).toISOString(),
      reason: appointmentForm.reason.trim(),
    }
    return submit(
      event,
      () => editing?.kind === 'appointment'
        ? apiClient.patch(`/api/operations/appointments/${editing.id}/`, payload)
        : apiClient.post('/api/operations/appointments/', payload),
      editing?.kind === 'appointment' ? 'تم تحديث الموعد.' : 'تمت إضافة الموعد إلى قائمة اليوم.',
      () => {
        setEditing(null)
        setAppointmentForm({ department: '', patient: '', provider: '', appointment_date: '', reason: '' })
      },
    )
  }

  function createInvoice(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/invoices/', {
      patient: Number(invoiceForm.patient),
      encounter: invoiceForm.encounter ? Number(invoiceForm.encounter) : null,
    }), 'تم إنشاء الفاتورة.', () => setInvoiceForm({ patient: '', encounter: '' }))
  }

  function createInvoiceItem(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/invoice-items/', {
      invoice: Number(itemForm.invoice),
      item_type: itemForm.item_type,
      reference_id: itemForm.reference_id ? Number(itemForm.reference_id) : null,
      description: itemForm.description.trim(),
      quantity: Number(itemForm.quantity),
      unit_price: itemForm.unit_price,
    }), 'تمت إضافة بند الفاتورة وإعادة احتساب الإجمالي.', () => setItemForm({ ...itemForm, description: '', reference_id: '' }))
  }

  function createPayment(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/payments/', {
      invoice: Number(paymentForm.invoice),
      amount: paymentForm.amount,
      payment_method: paymentForm.payment_method,
    }), 'تم تسجيل الدفعة وتحديث حالة الفاتورة.', () => setPaymentForm({ ...paymentForm, amount: '' }))
  }

  function createWard(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/wards/', {
      department: Number(wardForm.department),
      name: wardForm.name.trim(),
      floor: wardForm.floor.trim() || null,
    }), 'تم إنشاء الجناح.', () => setWardForm({ department: '', name: '', floor: '' }))
  }

  function createBed(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/beds/', {
      ward: Number(bedForm.ward),
      bed_number: bedForm.bed_number.trim(),
    }), 'تم إنشاء السرير.', () => setBedForm({ ward: '', bed_number: '' }))
  }

  function createAdmission(event: FormEvent<HTMLFormElement>) {
    return submit(event, () => apiClient.post('/api/operations/bed-admissions/', {
      bed: Number(admissionForm.bed),
      patient: Number(admissionForm.patient),
      encounter: Number(admissionForm.encounter),
    }), 'تم إدخال المريض إلى السرير المحدد.', () => setAdmissionForm({ bed: '', patient: '', encounter: '' }))
  }

  async function updateAppointmentStatus(id: number, status: Appointment['status']) {
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.patch(`/api/operations/appointments/${id}/`, { status })
      setConfirmation(null)
      setSuccess('تم تحديث حالة الموعد.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

    function startEditingAppointment(item: Appointment) {
      setEditing({ kind: 'appointment', id: item.id })
      setAppointmentForm({
        department: String(item.department),
        patient: String(item.patient),
        provider: item.provider === null ? '' : String(item.provider),
        appointment_date: toLocalDateTime(item.appointment_date),
        reason: item.reason,
      })
      setActionError('')
    }

    function requestConfirmation(message: string, confirmLabel: string, action: () => Promise<void>) {
      setConfirmation({ message, confirmLabel, action })
    }

    async function removeRecord(endpoint: string, id: number, message: string) {
      setSaving(true)
      setActionError('')
      setSuccess('')
      try {
        await apiClient.delete(`${endpoint}/${id}/`)
        setConfirmation(null)
        setSuccess(message)
        await loadData()
      } catch (error) {
        setActionError(getApiErrorMessage(error))
      } finally {
        setSaving(false)
      }
    }

    function startEditing(item: EditableOperation, values: Record<string, string>) {
      setEditing(item)
      setEditForm(values)
      setActionError('')
    }

    function startEditingInvoiceItem(item: InvoiceItem) {
      startEditing({ kind: 'invoice_item', id: item.id }, {
        item_type: item.item_type,
        reference_id: item.reference_id === null ? '' : String(item.reference_id),
        description: item.description,
        quantity: String(item.quantity),
        unit_price: item.unit_price,
      })
    }

    function startEditingWard(item: Ward) {
      startEditing({ kind: 'ward', id: item.id }, {
        department: String(item.department),
        name: item.name,
        floor: item.floor ?? '',
      })
    }

    function startEditingBed(item: Bed) {
      startEditing({ kind: 'bed', id: item.id }, {
        ward: String(item.ward),
        bed_number: item.bed_number,
        status: item.status,
      })
    }

    async function saveEdit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault()
      if (!editing) return
      const endpoint = editing.kind === 'appointment'
        ? 'appointments'
        : editing.kind === 'invoice_item'
          ? 'invoice-items'
          : editing.kind === 'ward' ? 'wards' : 'beds'
      const payload = editing.kind === 'appointment'
        ? {
            department: Number(editForm.department),
            patient: Number(editForm.patient),
            provider: editForm.provider ? Number(editForm.provider) : null,
            appointment_date: new Date(editForm.appointment_date).toISOString(),
            reason: editForm.reason.trim(),
          }
        : editing.kind === 'invoice_item'
          ? {
              item_type: editForm.item_type,
              reference_id: editForm.reference_id ? Number(editForm.reference_id) : null,
              description: editForm.description.trim(),
              quantity: Number(editForm.quantity),
              unit_price: editForm.unit_price,
            }
          : editing.kind === 'ward'
            ? {
                department: Number(editForm.department),
                name: editForm.name.trim(),
                floor: editForm.floor.trim() || null,
              }
            : {
                ward: Number(editForm.ward),
                bed_number: editForm.bed_number.trim(),
                ...(editForm.status !== 'occupied' ? { status: editForm.status } : {}),
              }
      setSaving(true)
      setActionError('')
      setSuccess('')
      try {
        await apiClient.patch(`/api/operations/${endpoint}/${editing.id}/`, payload)
        setEditing(null)
        setSuccess('تم حفظ التعديلات.')
        await loadData()
      } catch (error) {
        setActionError(getApiErrorMessage(error))
      } finally {
        setSaving(false)
      }
    }

  async function dischargeAdmission(id: number) {
    const summary = window.prompt('أدخل ملخص الخروج السريري')
    if (!summary?.trim()) return
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post(`/api/operations/bed-admissions/${id}/discharge/`, { summary: summary.trim() })
      setSuccess('تم إنهاء الإدخال وإخلاء السرير.')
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
        eyebrow="عمليات المنشأة"
        title="المواعيد والفوترة والأسرّة"
        description="أدر قائمة انتظار الأقسام وفواتير المرضى ومدفوعاتهم وإدخال المرضى إلى الأسرّة."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><CalendarDays size={15} /> العمليات اليومية</span>}
      />
      {loadErrors.map((error) => <ErrorAlert key={error}>{error}</ErrorAlert>)}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {loading && <LoadingState label="جارٍ تحميل عمليات المنشأة…" />}

      {canViewAppointments && (
        <Panel title="قائمة انتظار المواعيد" description="تُخصص أرقام الانتظار لكل منشأة وقسم وتاريخ موعد على حدة."
          action={<Link to="/reception" className="text-sm font-semibold text-teal-700">فتح شاشة الاستقبال</Link>}>
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            <TextField label="تاريخ قائمة الانتظار" type="date" value={queueDate} onChange={setQueueDate} />
            <SelectField label="تصفية حسب القسم" value={queueDepartment} onChange={setQueueDepartment} options={departments.map((item) => [String(item.id), item.name])} />
          </div>
          {canManageAppointments && (
            <form className="mb-5 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(event) => void createAppointment(event)}>
              <h3 className="text-sm font-semibold text-slate-800 sm:col-span-2 lg:col-span-5">{editing?.kind === 'appointment' ? 'تعديل موعد' : 'إضافة موعد'}</h3>
              <SelectField label="القسم" required value={appointmentForm.department} onChange={(value) => setAppointmentForm({ ...appointmentForm, department: value })} options={departments.map((item) => [String(item.id), item.name])} />
              <TextField label="رقم المريض" required type="number" value={appointmentForm.patient} onChange={(value) => setAppointmentForm({ ...appointmentForm, patient: value })} />
              <TextField label="رقم مقدم الرعاية (اختياري)" type="number" value={appointmentForm.provider} onChange={(value) => setAppointmentForm({ ...appointmentForm, provider: value })} />
              <TextField label="تاريخ الموعد" required type="datetime-local" value={appointmentForm.appointment_date} onChange={(value) => setAppointmentForm({ ...appointmentForm, appointment_date: value })} />
              <TextField label="السبب" value={appointmentForm.reason} onChange={(value) => setAppointmentForm({ ...appointmentForm, reason: value })} />
              <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-5"><PrimaryButton type="submit" disabled={saving}><Plus size={15} />{editing?.kind === 'appointment' ? 'حفظ الموعد' : 'إضافة موعد'}</PrimaryButton>{editing?.kind === 'appointment' && <SecondaryButton disabled={saving} onClick={() => { setEditing(null); setAppointmentForm({ department: '', patient: '', provider: '', appointment_date: '', reason: '' }) }}>إلغاء التعديل</SecondaryButton>}</div>
            </form>
          )}
          {queuedAppointments.length === 0 ? (
            <EmptyState title="قائمة الانتظار فارغة" description="لا توجد مواعيد تطابق التاريخ والقسم المحددين." />
          ) : (
            <div className="overflow-x-auto">
              <DataTable sortableColumns={[0, 1, 2, 3, 4]} className="w-full min-w-[760px] text-start">
                <thead><tr className="border-b border-slate-100 text-xs font-bold uppercase text-slate-400"><th className="px-3 py-3">الانتظار</th><th className="px-3 py-3">المريض</th><th className="px-3 py-3">القسم</th><th className="px-3 py-3">التاريخ</th><th className="px-3 py-3">الحالة</th><th className="px-3 py-3">تحديث</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {queuedAppointments.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-3 font-semibold text-slate-800">#{item.queue_number}</td>
                      <td className="px-3 py-3 text-sm text-slate-600">المريض رقم {item.patient}</td>
                      <td className="px-3 py-3 text-sm text-slate-600">{departments.find((department) => department.id === item.department)?.name ?? `#${item.department}`}</td>
                      <td data-sort={item.appointment_date} className="px-3 py-3 text-sm text-slate-600">{formatDateTime(item.appointment_date)}</td>
                      <td className="px-3 py-3"><StatusBadge value={item.status} /></td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {canManageAppointments ? (
                          <div className="flex items-center gap-2">
                            {nextAppointmentStatuses[item.status].length > 0
                              ? <ModernSelect disabled={saving} value={item.status} onChange={(event) => {
                                  const nextStatus = event.target.value as Appointment['status']
                                  if (nextStatus === 'completed') {
                                    requestConfirmation(`سيتم إكمال الموعد رقم ${item.id} وإغلاقه.`, 'تأكيد الإكمال', () => updateAppointmentStatus(item.id, nextStatus))
                                  } else {
                                    void updateAppointmentStatus(item.id, nextStatus)
                                  }
                                }} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs">
                                  {appointmentStatuses.filter((status) => status === item.status || nextAppointmentStatuses[item.status].includes(status)).map((status) => <option key={status} value={status}>{getStatusLabel(status)}</option>)}
                                </ModernSelect>
                              : <StatusBadge value={item.status} />}
                            {item.status === 'scheduled' && <TableAction action="edit" disabled={saving} onClick={() => startEditingAppointment(item)} />}
                            {nextAppointmentStatuses[item.status].includes('cancelled') && <TableAction action="cancel" label="إلغاء الموعد" disabled={saving} onClick={() => requestConfirmation(`هل تريد إلغاء الموعد رقم ${item.id}؟`, 'تأكيد الإلغاء', () => updateAppointmentStatus(item.id, 'cancelled'))} />}
                            {(item.status === 'scheduled' || item.status === 'cancelled') && <TableAction action="delete" label="حذف الموعد" disabled={saving} onClick={() => requestConfirmation(`سيُحذف الموعد رقم ${item.id} من العرض، مع الاحتفاظ بأثره في سجل التدقيق.`, 'حذف الموعد', () => removeRecord('/api/operations/appointments', item.id, 'تم حذف الموعد من العرض.'))} />}
                          </div>
                        ) : <StatusBadge value={item.status} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          )}
        </Panel>
      )}

      {canViewBilling && (
        <Panel title="الفوترة" description="تُعاد معايرة إجمالي الفاتورة وحالة السداد عند إضافة البنود والدفعات.">
          {canManageBilling && (
            <div className="grid gap-5 lg:grid-cols-3">
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createInvoice(event)}>
                <h3 className="text-sm font-semibold text-slate-800">إنشاء فاتورة</h3>
                <TextField label="رقم المريض" required type="number" value={invoiceForm.patient} onChange={(value) => setInvoiceForm({ ...invoiceForm, patient: value })} />
                <TextField label="رقم الزيارة (اختياري)" type="number" value={invoiceForm.encounter} onChange={(value) => setInvoiceForm({ ...invoiceForm, encounter: value })} />
                <PrimaryButton type="submit" disabled={saving}><CircleDollarSign size={15} />إنشاء فاتورة</PrimaryButton>
              </form>
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createInvoiceItem(event)}>
                <h3 className="text-sm font-semibold text-slate-800">إضافة بند إلى الفاتورة</h3>
                <SelectField label="الفاتورة" required value={itemForm.invoice} onChange={(value) => setItemForm({ ...itemForm, invoice: value })} options={invoices.map((item) => [String(item.id), `رقم ${item.id} · ${getStatusLabel(item.status)}`])} />
                <SelectField label="نوع البند" value={itemForm.item_type} onChange={(value) => setItemForm({ ...itemForm, item_type: value })} options={['encounter', 'lab', 'pharmacy', 'bed'].map((value) => [value, getStatusLabel(value)])} />
                <TextField label="الوصف" required value={itemForm.description} onChange={(value) => setItemForm({ ...itemForm, description: value })} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <TextField label="الكمية" required min="1" type="number" value={itemForm.quantity} onChange={(value) => setItemForm({ ...itemForm, quantity: value })} />
                  <TextField label="سعر الوحدة" required min="0" step="0.01" type="number" value={itemForm.unit_price} onChange={(value) => setItemForm({ ...itemForm, unit_price: value })} />
                </div>
                <TextField label="رقم المرجع (اختياري)" type="number" value={itemForm.reference_id} onChange={(value) => setItemForm({ ...itemForm, reference_id: value })} />
                <PrimaryButton type="submit" disabled={saving || invoices.length === 0}><Plus size={15} />إضافة بند</PrimaryButton>
              </form>
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createPayment(event)}>
                <h3 className="text-sm font-semibold text-slate-800">تسجيل دفعة</h3>
                <SelectField label="الفاتورة المفتوحة" required value={paymentForm.invoice} onChange={(value) => setPaymentForm({ ...paymentForm, invoice: value })} options={activeInvoices.map((item) => [String(item.id), `رقم ${item.id} · ${getStatusLabel(item.status)} · ${item.total_amount}`])} />
                <TextField label="المبلغ" required min="0.01" step="0.01" type="number" value={paymentForm.amount} onChange={(value) => setPaymentForm({ ...paymentForm, amount: value })} />
                <SelectField label="طريقة الدفع" value={paymentForm.payment_method} onChange={(value) => setPaymentForm({ ...paymentForm, payment_method: value })} options={[['cash', 'نقدًا'], ['card', 'بطاقة'], ['transfer', 'تحويل']] as [string, string][]} />
                <PrimaryButton type="submit" disabled={saving || activeInvoices.length === 0}><Plus size={15} />تسجيل الدفعة</PrimaryButton>
              </form>
            </div>
          )}
          <div className="mt-5 space-y-3">
            {invoices.length === 0 ? <EmptyState title="لا توجد فواتير" description="ستظهر هنا فواتير هذه المنشأة." /> : invoices.map((invoice) => (
              <article key={invoice.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><p className="font-semibold text-slate-900">الفاتورة رقم {invoice.id} · المريض رقم {invoice.patient}</p><p className="mt-1 text-xs text-slate-500">{invoice.encounter ? `الزيارة رقم ${invoice.encounter} · ` : ''}{invoiceItems.filter((item) => item.invoice === invoice.id).length} بند · {payments.filter((payment) => payment.invoice === invoice.id).length} دفعة</p></div>
                  <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-slate-800">{invoice.total_amount}</span><StatusBadge value={invoice.status} />{canManageBilling && invoice.status === 'unpaid' && <SecondaryButton disabled={saving} onClick={() => requestConfirmation(`سيتم حذف الفاتورة رقم ${invoice.id} لأنها غير مدفوعة. لا يمكن التراجع عن هذا الإجراء.`, 'إلغاء الفاتورة', () => removeRecord('/api/operations/invoices', invoice.id, 'تم إلغاء الفاتورة غير المدفوعة.'))} className="text-rose-700"><Trash2 size={14} />إلغاء الفاتورة</SecondaryButton>}</div>
                </div>
                {invoiceItems.filter((item) => item.invoice === invoice.id).map((item) => (
                  <div key={item.id} className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <p className="text-sm text-slate-700">{item.description} · {item.quantity} × {item.unit_price} = <strong>{item.total_price}</strong></p>
                    {canManageBilling && invoice.status === 'unpaid' && <div className="flex gap-2 whitespace-nowrap"><SecondaryButton disabled={saving} onClick={() => startEditingInvoiceItem(item)}><Pencil size={14} />تعديل</SecondaryButton><SecondaryButton disabled={saving} onClick={() => requestConfirmation(`سيُحذف بند «${item.description}» من الفاتورة رقم ${invoice.id} ويُعاد احتساب الإجمالي.`, 'حذف البند', () => removeRecord('/api/operations/invoice-items', item.id, 'تم حذف بند الفاتورة وإعادة احتساب الإجمالي.'))} className="text-rose-700"><Trash2 size={14} />حذف</SecondaryButton></div>}
                  </div>
                ))}
              </article>
            ))}
          </div>
        </Panel>
      )}

      {canViewBeds && (
        <Panel title="الأجنحة والأسرّة" description="يشغل إدخال المريض سريرًا متاحًا، ويؤدي إنهاء الإدخال إلى إخلائه.">
          {canManageBeds && (
            <div className="mb-5 grid gap-4 lg:grid-cols-3">
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createWard(event)}>
                <h3 className="text-sm font-semibold text-slate-800">إنشاء جناح</h3>
                <SelectField label="القسم" required value={wardForm.department} onChange={(value) => setWardForm({ ...wardForm, department: value })} options={departments.map((item) => [String(item.id), item.name])} />
                <TextField label="اسم الجناح" required value={wardForm.name} onChange={(value) => setWardForm({ ...wardForm, name: value })} />
                <TextField label="الطابق (اختياري)" value={wardForm.floor} onChange={(value) => setWardForm({ ...wardForm, floor: value })} />
                <PrimaryButton type="submit" disabled={saving}><Plus size={15} />إنشاء جناح</PrimaryButton>
              </form>
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createBed(event)}>
                <h3 className="text-sm font-semibold text-slate-800">إضافة سرير</h3>
                <SelectField label="الجناح" required value={bedForm.ward} onChange={(value) => setBedForm({ ...bedForm, ward: value })} options={wards.map((item) => [String(item.id), item.name])} />
                <TextField label="رقم السرير" required value={bedForm.bed_number} onChange={(value) => setBedForm({ ...bedForm, bed_number: value })} />
                <PrimaryButton type="submit" disabled={saving || wards.length === 0}><Plus size={15} />إضافة سرير</PrimaryButton>
              </form>
              <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={(event) => void createAdmission(event)}>
                <h3 className="text-sm font-semibold text-slate-800">إدخال مريض</h3>
                <SelectField label="السرير المتاح" required value={admissionForm.bed} onChange={(value) => setAdmissionForm({ ...admissionForm, bed: value })} options={availableBeds.map((item) => [String(item.id), `${item.bed_number} · ${wards.find((ward) => ward.id === item.ward)?.name ?? `الجناح رقم ${item.ward}`}`])} />
                <TextField label="رقم المريض" required type="number" value={admissionForm.patient} onChange={(value) => setAdmissionForm({ ...admissionForm, patient: value })} />
                <TextField label="رقم الزيارة" required type="number" value={admissionForm.encounter} onChange={(value) => setAdmissionForm({ ...admissionForm, encounter: value })} />
                <PrimaryButton type="submit" disabled={saving || availableBeds.length === 0}><UserRoundCheck size={15} />إدخال</PrimaryButton>
              </form>
            </div>
          )}
          {wards.length > 0 && (
            <div className="mb-5 space-y-2">
              <h3 className="text-sm font-semibold text-slate-800">الأجنحة</h3>
              {wards.map((ward) => (
                <div key={ward.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                  <div><p className="font-semibold text-slate-800">{ward.name}</p><p className="mt-1 text-xs text-slate-500">{ward.floor ? `الطابق ${ward.floor} · ` : ''}{departments.find((department) => department.id === ward.department)?.name ?? `القسم رقم ${ward.department}`}</p></div>
                  {canManageBeds && <div className="flex gap-2 whitespace-nowrap"><SecondaryButton disabled={saving} onClick={() => startEditingWard(ward)}><Pencil size={14} />تعديل</SecondaryButton><SecondaryButton disabled={saving || beds.some((bed) => bed.ward === ward.id)} onClick={() => requestConfirmation(`سيُحذف الجناح «${ward.name}» من العرض. لا يمكن حذفه ما دامت لديه أسرّة نشطة.`, 'حذف الجناح', () => removeRecord('/api/operations/wards', ward.id, 'تم حذف الجناح من العرض.'))} className="text-rose-700"><Trash2 size={14} />حذف</SecondaryButton></div>}
                </div>
              ))}
            </div>
          )}
          {beds.length === 0 ? <EmptyState title="لم يتم إعداد أسرّة" description="ستظهر هنا الأسرّة وحالة إشغالها." /> : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {beds.map((bed) => (
                <article key={bed.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-800"><BedDouble size={18} /></span><div><p className="font-semibold text-slate-900">{bed.bed_number}</p><p className="text-xs text-slate-500">{wards.find((ward) => ward.id === bed.ward)?.name ?? `الجناح رقم ${bed.ward}`}</p></div></div>
                    <StatusBadge value={bed.status} />
                  </div>
                  {canManageBeds && <div className="mt-3 flex flex-wrap gap-2"><SecondaryButton disabled={saving} onClick={() => startEditingBed(bed)}><Pencil size={14} />تعديل</SecondaryButton><SecondaryButton disabled={saving || bed.status === 'occupied' || admissions.some((admission) => admission.bed === bed.id && !admission.discharged_at)} onClick={() => requestConfirmation(`سيُحذف السرير «${bed.bed_number}» من العرض مع الاحتفاظ بسجل الإدخالات التاريخي.`, 'حذف السرير', () => removeRecord('/api/operations/beds', bed.id, 'تم حذف السرير من العرض.'))} className="text-rose-700"><Trash2 size={14} />حذف</SecondaryButton></div>}
                </article>
              ))}
            </div>
          )}
          {admissions.filter((item) => !item.discharged_at).length > 0 && (
            <div className="mt-5 space-y-2 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">حالات الإدخال الحالية</h3>
              {admissions.filter((item) => !item.discharged_at).map((admission) => (
                <div key={admission.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3">
                  <p className="text-sm text-slate-700">المريض رقم {admission.patient} · السرير رقم {admission.bed} · الزيارة رقم {admission.encounter} · {formatDateTime(admission.admitted_at)}</p>
                  {canManageBeds && <PrimaryButton disabled={saving} onClick={() => requestConfirmation(`سيتم إنهاء إدخال المريض رقم ${admission.patient} وإخلاء السرير رقم ${admission.bed}.`, 'تأكيد إنهاء الإدخال', () => dischargeAdmission(admission.id))}>إنهاء الإدخال</PrimaryButton>}
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {!canViewAppointments && !canViewBilling && !canViewBeds && (
        <ErrorAlert>لا يملك حسابك صلاحية عرض المواعيد أو الفوترة أو الأسرّة.</ErrorAlert>
      )}
      {editing && (
        <Modal
          title={editing.kind === 'appointment' ? 'تعديل موعد' : editing.kind === 'invoice_item' ? 'تعديل بند الفاتورة' : editing.kind === 'ward' ? 'تعديل الجناح' : 'تعديل السرير'}
          onClose={() => setEditing(null)}
        >
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => void saveEdit(event)}>
            {editing.kind === 'appointment' && (
              <>
                <SelectField label="القسم" required value={editForm.department ?? ''} onChange={(value) => setEditForm({ ...editForm, department: value })} options={departments.map((item) => [String(item.id), item.name])} />
                <TextField label="رقم المريض" required type="number" value={editForm.patient ?? ''} onChange={(value) => setEditForm({ ...editForm, patient: value })} />
                <TextField label="رقم مقدم الرعاية (اختياري)" type="number" value={editForm.provider ?? ''} onChange={(value) => setEditForm({ ...editForm, provider: value })} />
                <TextField label="تاريخ الموعد" required type="datetime-local" value={editForm.appointment_date ?? ''} onChange={(value) => setEditForm({ ...editForm, appointment_date: value })} />
                <TextField label="السبب" value={editForm.reason ?? ''} onChange={(value) => setEditForm({ ...editForm, reason: value })} />
              </>
            )}
            {editing.kind === 'invoice_item' && (
              <>
                <SelectField label="نوع البند" value={editForm.item_type ?? 'encounter'} onChange={(value) => setEditForm({ ...editForm, item_type: value })} options={['encounter', 'lab', 'pharmacy', 'bed'].map((value) => [value, getStatusLabel(value)])} />
                <TextField label="الوصف" required value={editForm.description ?? ''} onChange={(value) => setEditForm({ ...editForm, description: value })} />
                <TextField label="الكمية" required min="1" type="number" value={editForm.quantity ?? ''} onChange={(value) => setEditForm({ ...editForm, quantity: value })} />
                <TextField label="سعر الوحدة" required min="0" step="0.01" type="number" value={editForm.unit_price ?? ''} onChange={(value) => setEditForm({ ...editForm, unit_price: value })} />
                <TextField label="رقم المرجع (اختياري)" type="number" value={editForm.reference_id ?? ''} onChange={(value) => setEditForm({ ...editForm, reference_id: value })} />
              </>
            )}
            {editing.kind === 'ward' && (
              <>
                <SelectField label="القسم" required value={editForm.department ?? ''} onChange={(value) => setEditForm({ ...editForm, department: value })} options={departments.map((item) => [String(item.id), item.name])} />
                <TextField label="اسم الجناح" required value={editForm.name ?? ''} onChange={(value) => setEditForm({ ...editForm, name: value })} />
                <TextField label="الطابق (اختياري)" value={editForm.floor ?? ''} onChange={(value) => setEditForm({ ...editForm, floor: value })} />
              </>
            )}
            {editing.kind === 'bed' && (
              <>
                <SelectField label="الجناح" required value={editForm.ward ?? ''} onChange={(value) => setEditForm({ ...editForm, ward: value })} options={wards.map((item) => [String(item.id), item.name])} />
                <TextField label="رقم السرير" required value={editForm.bed_number ?? ''} onChange={(value) => setEditForm({ ...editForm, bed_number: value })} />
                <p className="text-xs leading-5 text-slate-500 sm:col-span-2">تتغير حالة إشغال السرير من خلال إجراءات الإدخال وإنهائه فقط.</p>
              </>
            )}
            {actionError && <div className="sm:col-span-2"><ErrorAlert>{actionError}</ErrorAlert></div>}
            <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
              <SecondaryButton disabled={saving} onClick={() => setEditing(null)}>إلغاء</SecondaryButton>
              <PrimaryButton type="submit" disabled={saving}>حفظ التعديلات</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
      {confirmation && (
        <ConfirmationDialog
          message={confirmation.message}
          confirmLabel={confirmation.confirmLabel}
          disabled={saving}
          error={actionError}
          onClose={() => setConfirmation(null)}
          onConfirm={() => void confirmation.action()}
        />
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
      <ModernSelect required={required} value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
        <option value="">اختر</option>
        {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </ModernSelect>
    </label>
  )
}
