import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import axios from 'axios'
import { Check, FlaskConical, Plus } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { AccessGatePrompt } from '../../components/PatientAccessActions'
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
  const { hasPermission } = useAuth()
  const canCreate = hasPermission('lab.create')
  const canVerify = hasPermission('lab.verify')
  const [orders, setOrders] = useState<ClinicalOrder[]>([])
  const [results, setResults] = useState<LabResult[]>([])
  const [form, setForm] = useState<ResultForm>(emptyForm)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [accessPatientId, setAccessPatientId] = useState<number | null>(null)
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [ordersResponse, resultsResponse] = await Promise.all([
        apiClient.get<ClinicalOrder[]>('/api/clinical/orders/'),
        apiClient.get<LabResult[]>('/api/diagnostics/results/'),
      ])
      setOrders(ordersResponse.data.filter(
        (order) => order.order_type === 'lab' && order.deleted_at === null,
      ))
      setResults(resultsResponse.data.filter((result) => result.deleted_at === null))
    } catch (error) {
      setLoadError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [])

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
    (order) => order.status === 'pending' || order.status === 'in_progress',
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
      setSuccess('The result was submitted for verification.')
      await loadData()
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 403) {
        const order = orders.find((item) => item.id === Number(form.clinical_order))
        setAccessPatientId(order?.patient ?? null)
        setActionError('You do not have permission or patient access to submit this result.')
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
      setSuccess('The result was verified.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Diagnostics"
        title="Laboratory results"
        description="Review lab orders, record results, and verify preliminary findings."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><FlaskConical size={15} /> Lab workspace</span>}
      />

      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {accessPatientId !== null && <AccessGatePrompt patientId={accessPatientId} />}

      {canCreate && (
        <Panel title="Submit a lab result" description="New results begin as preliminary and require verification.">
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => void submitResult(event)}>
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Lab order</span>
              <select
                required
                value={form.clinical_order}
                onChange={(event) => setForm({ ...form, clinical_order: event.target.value })}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="">Select an open lab order</option>
                {pendingOrders.map((order) => (
                  <option key={order.id} value={order.id}>#{order.id} · {order.test_name} · Patient #{order.patient}</option>
                ))}
              </select>
            </label>
            <Field label="Result value" required value={form.result_value} onChange={(value) => setForm({ ...form, result_value: value })} />
            <Field label="Unit" value={form.unit} onChange={(value) => setForm({ ...form, unit: value })} />
            <Field label="Reference range" value={form.reference_range} onChange={(value) => setForm({ ...form, reference_range: value })} />
            <label className="flex items-center gap-2 self-end rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              <input type="checkbox" checked={form.is_abnormal} onChange={(event) => setForm({ ...form, is_abnormal: event.target.checked, is_critical: event.target.checked ? form.is_critical : false })} />
              Abnormal
            </label>
            <label className="flex items-center gap-2 self-end rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              <input type="checkbox" checked={form.is_critical} disabled={!form.is_abnormal} onChange={(event) => setForm({ ...form, is_critical: event.target.checked })} />
              Critical
            </label>
            <label className="block sm:col-span-2 lg:col-span-3">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Interpretation</span>
              <textarea rows={2} value={form.interpretation} onChange={(event) => setForm({ ...form, interpretation: event.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            </label>
            <div className="flex items-end">
              <PrimaryButton type="submit" disabled={saving || pendingOrders.length === 0}><Plus size={15} />Submit result</PrimaryButton>
            </div>
          </form>
          {pendingOrders.length === 0 && <p className="mt-3 text-xs text-slate-500">There are no pending lab orders available.</p>}
        </Panel>
      )}

      <Panel title="Lab order register" description="Results and verification state are grouped by the originating order.">
        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">Loading lab records…</p>
        ) : orders.length === 0 ? (
          <EmptyState title="No lab orders" description="Laboratory orders from clinical encounters will appear here." />
        ) : (
          <div className="space-y-3">
            {orders.map((order) => {
              const orderResults = resultByOrder.get(order.id) ?? []
              return (
                <article key={order.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900">{order.test_name}</p>
                      <p className="mt-1 text-xs text-slate-500">Order #{order.id} · Patient #{order.patient} · Encounter #{order.encounter}{order.loinc_code ? ` · LOINC ${order.loinc_code}` : ''}</p>
                    </div>
                    <StatusBadge value={order.status} />
                  </div>
                  {orderResults.length === 0 ? (
                    <p className="mt-3 text-sm text-slate-500">No result recorded.</p>
                  ) : (
                    <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                      {orderResults.map((result) => (
                        <div key={result.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3">
                          <div>
                            <p className="font-semibold text-slate-800">{result.result_value}{result.unit ? ` ${result.unit}` : ''}</p>
                            <p className="mt-1 text-xs text-slate-500">
                              {result.reference_range ? `Reference ${result.reference_range} · ` : ''}{formatDateTime(result.reported_at)}
                            </p>
                            {result.interpretation && <p className="mt-1 text-sm text-slate-600">{result.interpretation}</p>}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {result.is_abnormal && <StatusBadge value="urgent" />}
                            {result.is_critical && <span className="rounded-full bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-800">Critical</span>}
                            <StatusBadge value={result.status} />
                            {canVerify && result.status === 'preliminary' && (
                              <PrimaryButton disabled={saving} onClick={() => void verifyResult(result.id)}><Check size={15} />Verify</PrimaryButton>
                            )}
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
