import { useCallback, useEffect, useState } from 'react'
import { BadgeCheck, Building2, Landmark } from 'lucide-react'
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
import { formatDate } from '../../utils/format'

interface FacilityNode {
  id: number
  name: string
  org_type: string
  parent_id: number | null
  status: string
  enabled_modules: Record<string, boolean>
  children: FacilityNode[]
}

interface ProfessionalLicense {
  id: number
  user_id: number
  user_name: string
  user_email: string
  organization_id: number | null
  organization_name: string | null
  license_number: string
  specialty: string
  status: string
  expires_at: string
  issuing_authority: string
}

interface ProtectedCount {
  value: number | string
  suppressed: boolean
}

interface MinistryStatistics {
  facilities_by_type: Record<string, ProtectedCount>
  encounters: ProtectedCount
  diagnoses_by_icd10_category: Record<string, ProtectedCount>
  lab_orders: ProtectedCount
  admissions: ProtectedCount
}

export function MinistryGovernancePage() {
  const [facilities, setFacilities] = useState<FacilityNode[]>([])
  const [licenses, setLicenses] = useState<ProfessionalLicense[]>([])
  const [statistics, setStatistics] = useState<MinistryStatistics | null>(null)
  const [licenseDates, setLicenseDates] = useState<Record<number, string>>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [success, setSuccess] = useState('')
  const [savingId, setSavingId] = useState<number | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [facilityResponse, licenseResponse, statisticsResponse] = await Promise.all([
        apiClient.get<FacilityNode[]>('/api/ministry/facilities/'),
        apiClient.get<ProfessionalLicense[]>('/api/ministry/licenses/'),
        apiClient.get<MinistryStatistics>('/api/ministry/statistics/'),
      ])
      setFacilities(facilityResponse.data)
      setLicenses(licenseResponse.data)
      setLicenseDates(Object.fromEntries(licenseResponse.data.map((license) => [license.id, license.expires_at])))
      setStatistics(statisticsResponse.data)
    } catch (error) {
      setLoadError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  async function licenseAction(licenseId: number, action: 'verify' | 'suspend') {
    setSavingId(licenseId)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.post(`/api/ministry/licenses/${licenseId}/${action}/`)
      setSuccess(`License ${action === 'verify' ? 'verified' : 'suspended'}.`)
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSavingId(null)
    }
  }

  async function updateExpiry(license: ProfessionalLicense) {
    setSavingId(license.id)
    setActionError('')
    setSuccess('')
    try {
      await apiClient.patch(`/api/ministry/licenses/${license.id}/`, {
        expires_at: licenseDates[license.id],
      })
      setSuccess('Professional license expiry date updated.')
      await loadData()
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Ministry governance"
        title="Facility oversight"
        description="Review facility hierarchy, professional license status, and privacy-protected aggregate service statistics."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800"><Landmark size={15} /> Aggregate access only</span>}
      />
      {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
      {actionError && <ErrorAlert>{actionError}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}
      {loading && <p className="text-sm text-slate-500">Loading governance data…</p>}

      <Panel title="Facility hierarchy" description="Organization structure and enabled modules; no patient-level records are included.">
        {facilities.length === 0 && !loading ? (
          <EmptyState title="No facilities available" description="Authorized organization records will appear here." />
        ) : (
          <div className="space-y-2">
            {facilities.map((facility) => <FacilityTree key={facility.id} facility={facility} depth={0} />)}
          </div>
        )}
      </Panel>

      <Panel title="Professional licenses" description="Verify or suspend a credential, or update its expiry date.">
        {licenses.length === 0 && !loading ? (
          <EmptyState title="No licenses available" description="Professional licenses across facilities will appear here." />
        ) : (
          <div className="space-y-3">
            {licenses.map((license) => (
              <article key={license.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{license.user_name} · {license.specialty}</p>
                    <p className="mt-1 text-xs text-slate-500">{license.user_email} · {license.organization_name ?? 'No organization'} · License {license.license_number}</p>
                    <p className="mt-1 text-xs text-slate-500">Issuing authority: {license.issuing_authority}</p>
                  </div>
                  <StatusBadge value={license.status} />
                </div>
                <div className="mt-4 flex flex-wrap items-end gap-3">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-semibold text-slate-600">Expires</span>
                    <input type="date" value={licenseDates[license.id] ?? ''} onChange={(event) => setLicenseDates({ ...licenseDates, [license.id]: event.target.value })} className="h-10 rounded-lg border border-slate-200 px-3 text-sm" />
                  </label>
                  <PrimaryButton disabled={savingId === license.id || !licenseDates[license.id]} onClick={() => void updateExpiry(license)}>Save expiry</PrimaryButton>
                  {license.status !== 'active' && <PrimaryButton disabled={savingId === license.id} onClick={() => void licenseAction(license.id, 'verify')}><BadgeCheck size={15} />Verify</PrimaryButton>}
                  {license.status !== 'suspended' && <button type="button" disabled={savingId === license.id} onClick={() => void licenseAction(license.id, 'suspend')} className="min-h-10 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Suspend</button>}
                  <span className="text-xs text-slate-500">Current expiry: {formatDate(license.expires_at)}</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>

      {statistics && (
        <Panel title="Aggregated service statistics" description="Non-zero counts below five are suppressed to protect small groups. Individual EHR data is never displayed here.">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <CountCard label="Encounters" count={statistics.encounters} />
            <CountCard label="Lab orders" count={statistics.lab_orders} />
            <CountCard label="Admissions" count={statistics.admissions} />
            {Object.entries(statistics.facilities_by_type).map(([type, count]) => <CountCard key={`facility-${type}`} label={`Facilities · ${type}`} count={count} />)}
          </div>
          <div className="mt-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-800">Diagnoses by ICD-10 category</h3>
            {Object.keys(statistics.diagnoses_by_icd10_category).length === 0 ? (
              <p className="text-sm text-slate-500">No aggregate diagnosis counts are available.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {Object.entries(statistics.diagnoses_by_icd10_category).map(([category, count]) => <CountCard key={category} label={category} count={count} />)}
              </div>
            )}
          </div>
        </Panel>
      )}
      <p className="flex items-center gap-2 text-xs text-slate-500"><Building2 size={14} /> Ministry routes expose facility metadata and aggregate counts only.</p>
    </div>
  )
}

function FacilityTree({ facility, depth }: { facility: FacilityNode; depth: number }) {
  const modules = Object.entries(facility.enabled_modules ?? {}).filter(([, enabled]) => enabled).map(([name]) => name)
  return (
    <div>
      <article style={{ marginInlineStart: `${depth * 1.25}rem` }} className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-semibold text-slate-800">{facility.name}</p><p className="mt-1 text-xs text-slate-500">{facility.org_type} · Facility #{facility.id}{facility.parent_id ? ` · Parent #${facility.parent_id}` : ''}</p></div>
          <StatusBadge value={facility.status} />
        </div>
        <p className="mt-2 text-xs text-slate-500">Enabled modules: {modules.length > 0 ? modules.join(', ') : 'None configured'}</p>
      </article>
      {facility.children.map((child) => <div key={child.id} className="mt-2"><FacilityTree facility={child} depth={depth + 1} /></div>)}
    </div>
  )
}

function CountCard({ label, count }: { label: string; count: ProtectedCount }) {
  return (
    <article className={`rounded-xl border p-4 ${count.suppressed ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className={`mt-2 text-2xl font-bold ${count.suppressed ? 'text-amber-800' : 'text-slate-900'}`}>{count.value}</p>
      {count.suppressed && <p className="mt-1 text-[11px] text-amber-800">Small cell suppressed</p>}
    </article>
  )
}
