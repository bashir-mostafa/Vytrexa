import { ModernSelect } from '../../components/ModernSelect'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import axios from 'axios'
import { Check, FlaskConical, Pencil, Plus, Trash2 } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { AccessGatePrompt } from '../../components/PatientAccessActions'
import {
  ConfirmationDialog,
  EmptyState,
  ErrorAlert,
  Modal,
  PageHeader,
  Panel,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  SuccessAlert,
} from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import type { ClinicalOrder, LabResult } from '../../types/clinical'
import { formatDateTime } from '../../utils/format'

interface ResultForm {
  clinical_order: string
  result_value: string
  unit: string
  reference_range: string
  is_abnormal: boolean
  is_critical: boolean
  interpretation: string
}
type LabWorkOrder = Pick<ClinicalOrder, 'id' | 'patient' | 'encounter' | 'order_type' | 'loinc_code' | 'test_name' | 'priority' | 'status'> & { patient_name: string; results: LabResult[] }
interface WorklistPage { count: number; next: string | null; previous: string | null; results: LabWorkOrder[] }
interface Revision { id: number; reason: string; previous_values: Record<string, unknown>; revised_by_id: number; created_at: string }

const emptyForm: ResultForm = {
  clinical_order: '',
  result_value: '',
  unit: '',
  reference_range: '',
  is_abnormal: false,
  is_critical: false,
  interpretation: '',
}

export function DiagnosticsPage() {
  const { hasPermission, activeOrganization } = useAuth()
  const canCreate = hasPermission('lab.create')
  const canVerify = hasPermission('lab.verify')
  const [orders, setOrders] = useState<LabWorkOrder[]>([])
  const [results, setResults] = useState<LabResult[]>([])
  const [page, setPage] = useState(1)
  const [pageInfo, setPageInfo] = useState<WorklistPage | null>(null)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [form, setForm] = useState<ResultForm>(emptyForm)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [accessPatientId, setAccessPatientId] = useState<number | null>(null)
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [editingResult, setEditingResult] = useState<LabResult | null>(null)
  const [amending, setAmending] = useState(false)
  const [amendReason, setAmendReason] = useState('')
  const [historyResult, setHistoryResult] = useState<LabResult | null>(null)
  const [revisions, setRevisions] = useState<Revision[]>([])
  const [editForm, setEditForm] = useState<Omit<ResultForm, 'clinical_order'>>(emptyForm)
  const [deletingResult, setDeletingResult] = useState<LabResult | null>(null)
  const [verifyingResult, setVerifyingResult] = useState<LabResult | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const { data } = await apiClient.get<WorklistPage>('/api/diagnostics/results/worklist/', {
        params: { page, search: search || undefined, status: statusFilter || undefined },
      })
      setPageInfo(data); setOrders(data.results)
      setResults(data.results.flatMap((order) => order.results))
    } catch (error) {
      setLoadError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [page, search, statusFilter])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const resultByOrder = useMemo(() => {
    const grouped = new Map<number, LabResult[]>()
    for (const result of results) {
      const current = grouped.get(result.clinical_order) ?? []
      current.push(result)
      grouped.set(result.clinical_order, current)
    }
    return grouped
  }, [results])

  const pendingOrders = orders.filter(
    (order) => order.status === 'pending',
  )

  async function submitResult(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setActionError('')
    setAccessPatientId(null)
    setSuccess('')
    try {
      await apiClient.post('/api/diagnostics/results/', {
        ...form,
        clinical_order: Number(form.clinical_order),
      })
      setForm(emptyForm)
      setSuccess('تم إرسال النتيجة للتحقق منها.')
      await loadData()
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 403) {
        const order = orders.find((item) => item.id === Number(form.clinical_order))
        setAccessPatientId(order?.patient ?? null)
        setActionError('ليست لديك صلاحية أو إذن للوصول إلى المريض وإرسال هذه النتيجة.')
      } else {
        setActionError(getApiErrorMessage(error))
      }
    } finally {
      setSaving(false)
    }
  }

  async function verifyResult(resultId: number) {
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post(`/api/diagnostics/results/${resultId}/verify/`)
      setVerifyingResult(null)
      setSuccess('تم التحقق من النتيجة.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  function startEditingResult(result: LabResult, correction = false) {
    setEditingResult(result)
    setAmending(correction); setAmendReason('')
    setEditForm({
      result_value: result.result_value,
      unit: result.unit,
      reference_range: result.reference_range,
      is_abnormal: result.is_abnormal,
      is_critical: result.is_critical,
      interpretation: result.interpretation,
    })
    setActionError('')
  }

  async function showHistory(result: LabResult) {
    setHistoryResult(result); setRevisions([]); setActionError(''); setSaving(true)
    try {
      const { data } = await apiClient.get<Revision[]>(`/api/diagnostics/results/${result.id}/history/`)
      setRevisions(data)
    } catch (error) { setActionError(getApiErrorMessage(error)) }
    finally { setSaving(false) }
  }

  async function saveResultEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingResult) return
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      if (amending) {
        await apiClient.post(`/api/diagnostics/results/${editingResult.id}/amend/`, { ...editForm, reason: amendReason.trim() })
      } else {
        await apiClient.patch(`/api/diagnostics/results/${editingResult.id}/`, editForm)
      }
      setEditingResult(null)
      setSuccess(amending ? 'تم تصحيح النتيجة وحفظ نسختها السابقة.' : 'تم تحديث النتيجة الأولية.')
      await loadData()
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 403) {
        setAccessPatientId(editingResult.patient)
        setActionError('ليست لديك صلاحية أو إذن للوصول إلى المريض وتعديل هذه النتيجة.')
      } else {
        setActionError(getApiErrorMessage(error))
      }
    } finally {
      setSaving(false)
    }
  }

  async function removeResult() {
    if (!deletingResult) return
    setSaving(true)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.delete(`/api/diagnostics/results/${deletingResult.id}/`)
      setDeletingResult(null)
      setSuccess('تم حذف النتيجة الأولية من العرض.')
      await loadData()
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 403) {
        setAccessPatientId(deletingResult.patient)
        setActionError('ليست لديك صلاحية أو إذن للوصول إلى المريض وحذف هذه النتيجة.')
      } else {
        setActionError(getApiErrorMessage(error))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="التشخيص"
        title="نتائج المختبر"
        description="راجع طلبات المختبر، وسجّل النتائج، وتحقق من النتائج الأولية."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><FlaskConical size={15} /> مساحة عمل المختبر</span>}
      />

      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {accessPatientId !== null && <AccessGatePrompt patientId={accessPatientId} />}

      <form className="flex flex-wrap gap-3 rounded-xl border bg-white p-3" onSubmit={(event) => {
        event.preventDefault(); setPage(1); setSearch(searchInput.trim())
      }}>
        <input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="بحث بالمريض أو الفحص" className="min-w-40 flex-1 rounded-xl border px-3" />
        <ModernSelect value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1) }}>
          <option value="">كل الحالات</option><option value="pending">معلّق</option>
          <option value="in_progress">قيد التنفيذ</option><option value="completed">مكتمل</option><option value="cancelled">ملغى</option>
        </ModernSelect>
        <PrimaryButton type="submit">بحث</PrimaryButton>
      </form>

      {canCreate && (
        <Panel title="إرسال نتيجة مختبر" description="تُسجّل النتائج الجديدة كأولية وتتطلب التحقق منها.">
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => void submitResult(event)}>
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">طلب المختبر</span>
              <ModernSelect
                required
                value={form.clinical_order}
                onChange={(event) => setForm({ ...form, clinical_order: event.target.value })}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="">اختر طلب مختبر مفتوحًا</option>
                {pendingOrders.map((order) => (
                  <option key={order.id} value={order.id}>#{order.id} · {order.test_name} · {order.patient_name}</option>
                ))}
              </ModernSelect>
            </label>
            <Field label="قيمة النتيجة" required value={form.result_value} onChange={(value) => setForm({ ...form, result_value: value })} />
            <Field label="الوحدة" value={form.unit} onChange={(value) => setForm({ ...form, unit: value })} />
            <Field label="النطاق المرجعي" value={form.reference_range} onChange={(value) => setForm({ ...form, reference_range: value })} />
            <label className="flex items-center gap-2 self-end rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              <input type="checkbox" checked={form.is_abnormal} onChange={(event) => setForm({ ...form, is_abnormal: event.target.checked, is_critical: event.target.checked ? form.is_critical : false })} />
              غير طبيعية
            </label>
            <label className="flex items-center gap-2 self-end rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              <input type="checkbox" checked={form.is_critical} disabled={!form.is_abnormal} onChange={(event) => setForm({ ...form, is_critical: event.target.checked })} />
              حرجة
            </label>
            <label className="block sm:col-span-2 lg:col-span-3">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">التفسير</span>
              <textarea rows={2} value={form.interpretation} onChange={(event) => setForm({ ...form, interpretation: event.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            </label>
            <div className="flex items-end">
              <PrimaryButton type="submit" disabled={saving || pendingOrders.length === 0}><Plus size={15} />إرسال النتيجة</PrimaryButton>
            </div>
          </form>
          {pendingOrders.length === 0 && <p className="mt-3 text-xs text-slate-500">لا توجد طلبات مختبر معلّقة متاحة.</p>}
        </Panel>
      )}

      <Panel title="سجل طلبات المختبر" description="تُعرض النتائج وحالة التحقق ضمن الطلب الأصلي.">
        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">جارٍ تحميل سجلات المختبر…</p>
        ) : orders.length === 0 ? (
          <EmptyState title="لا توجد طلبات مختبر" description="ستظهر هنا طلبات المختبر المرتبطة بالزيارات السريرية." />
        ) : (
          <div className="space-y-3">
            {orders.map((order) => {
              const orderResults = resultByOrder.get(order.id) ?? []
              return (
                <article key={order.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900">{order.test_name}</p>
                      <p className="mt-1 text-xs text-slate-500">الطلب رقم {order.id} · {order.patient_name} · الزيارة رقم {order.encounter}{order.loinc_code ? ` · LOINC ${order.loinc_code}` : ''}</p>
                    </div>
                    <StatusBadge value={order.status} />
                  </div>
                  {orderResults.length === 0 ? (
                    <p className="mt-3 text-sm text-slate-500">لم تُسجل نتيجة.</p>
                  ) : (
                    <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                      {orderResults.map((result) => (
                        <div key={result.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3">
                          <div>
                            <p className="font-semibold text-slate-800">{result.result_value}{result.unit ? ` ${result.unit}` : ''}</p>
                            <p className="mt-1 text-xs text-slate-500">
                              {result.reference_range ? `النطاق المرجعي ${result.reference_range} · ` : ''}{formatDateTime(result.reported_at)}
                            </p>
                            {result.interpretation && <p className="mt-1 text-sm text-slate-600">{result.interpretation}</p>}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {result.is_abnormal && <StatusBadge value="urgent" />}
                            {result.is_critical && <span className="rounded-full bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-800">حرجة</span>}
                            <StatusBadge value={result.status} />
                            {canVerify && result.organization === activeOrganization?.id && result.status === 'preliminary' && (
                              <>
                                <SecondaryButton disabled={saving} onClick={() => startEditingResult(result)}><Pencil size={14} />تعديل</SecondaryButton>
                                <SecondaryButton disabled={saving} onClick={() => setDeletingResult(result)} className="text-rose-700"><Trash2 size={14} />حذف</SecondaryButton>
                                <PrimaryButton disabled={saving} onClick={() => setVerifyingResult(result)}><Check size={15} />تحقق</PrimaryButton>
                              </>
                            )}
                            {canVerify && result.organization === activeOrganization?.id && result.status !== 'preliminary' &&
                              <>
                                <SecondaryButton disabled={saving} onClick={() => startEditingResult(result, true)}><Pencil size={14} />تصحيح معتمد</SecondaryButton>
                                {result.status === 'amended' && <SecondaryButton disabled={saving} onClick={() => void showHistory(result)}>سجل التصحيحات</SecondaryButton>}
                              </>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </Panel>
      {pageInfo && <div className="flex items-center justify-between">
        <span className="text-sm text-slate-500">صفحة {page} · {pageInfo.count} طلب</span>
        <div className="flex gap-2">
          <SecondaryButton disabled={!pageInfo.previous || loading} onClick={() => setPage((value) => value - 1)}>السابق</SecondaryButton>
          <SecondaryButton disabled={!pageInfo.next || loading} onClick={() => setPage((value) => value + 1)}>التالي</SecondaryButton>
        </div>
      </div>}
      {historyResult && <Modal title="سجل تصحيحات النتيجة" onClose={() => setHistoryResult(null)}>
        {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
        {saving ? <p>جارٍ التحميل…</p> : revisions.length === 0 ? <p>لا توجد تصحيحات محفوظة.</p> :
          <div className="space-y-3">{revisions.map((revision) => <article key={revision.id} className="rounded-xl border p-3">
            <p className="font-semibold">{revision.reason}</p>
            <p className="text-sm">القيمة السابقة {String(revision.previous_values.result_value ?? '')} {String(revision.previous_values.unit ?? '')}</p>
            <p className="text-xs text-slate-500">{formatDateTime(revision.created_at)} · المستخدم #{revision.revised_by_id}</p>
          </article>)}</div>}
      </Modal>}
      {editingResult && (
        <Modal title={amending ? 'تصحيح نتيجة معتمدة' : 'تعديل نتيجة أولية'} onClose={() => setEditingResult(null)}>
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => void saveResultEdit(event)}>
            <Field label="قيمة النتيجة" required value={editForm.result_value} onChange={(value) => setEditForm({ ...editForm, result_value: value })} />
            <Field label="الوحدة" value={editForm.unit} onChange={(value) => setEditForm({ ...editForm, unit: value })} />
            <Field label="النطاق المرجعي" value={editForm.reference_range} onChange={(value) => setEditForm({ ...editForm, reference_range: value })} />
            <label className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              <input type="checkbox" checked={editForm.is_abnormal} onChange={(event) => setEditForm({ ...editForm, is_abnormal: event.target.checked, is_critical: event.target.checked ? editForm.is_critical : false })} />
              غير طبيعية
            </label>
            <label className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              <input type="checkbox" checked={editForm.is_critical} disabled={!editForm.is_abnormal} onChange={(event) => setEditForm({ ...editForm, is_critical: event.target.checked })} />
              حرجة
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">التفسير</span>
              <textarea rows={3} value={editForm.interpretation} onChange={(event) => setEditForm({ ...editForm, interpretation: event.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            </label>
            {amending && <label className="block sm:col-span-2 text-sm font-semibold">سبب التصحيح
              <textarea required value={amendReason} onChange={(event) => setAmendReason(event.target.value)} className="mt-1 w-full rounded-xl border p-3" />
            </label>}
            {actionError && <div className="sm:col-span-2"><ErrorAlert>{actionError}</ErrorAlert></div>}
            <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
              <SecondaryButton disabled={saving} onClick={() => setEditingResult(null)}>إلغاء</SecondaryButton>
              <PrimaryButton type="submit" disabled={saving}>حفظ التعديلات</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
      {deletingResult && (
        <ConfirmationDialog
          message="سيُحذف سجل النتيجة الأولية من العرض، مع الاحتفاظ بأثره في سجل التدقيق. لا يمكن حذف نتيجة تم التحقق منها."
          confirmLabel={saving ? 'جارٍ الحذف…' : 'حذف النتيجة'}
          disabled={saving}
          error={actionError}
          onClose={() => setDeletingResult(null)}
          onConfirm={() => void removeResult()}
        />
      )}
      {verifyingResult && (
        <ConfirmationDialog
          message="سيؤدي التحقق إلى اعتماد النتيجة نهائيًا وتحديث حالة طلب المختبر. ستتطلب أي تغييرات لاحقة مسار التعديل الرسمي."
          confirmLabel={saving ? 'جارٍ التحقق…' : 'اعتماد النتيجة'}
          disabled={saving}
          error={actionError}
          onClose={() => setVerifyingResult(null)}
          onConfirm={() => void verifyResult(verifyingResult.id)}
        />
      )}
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  required = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
      <input required={required} value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" />
    </label>
  )
}
