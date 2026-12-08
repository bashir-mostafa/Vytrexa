import { Building2, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { getApiErrorMessage } from '../api/client'
import { useAuth } from '../context/AuthContext'

const organizationTypeLabels: Record<string, string> = {
  hq: 'Head office',
  hospital: 'Hospital',
  clinic: 'Clinic',
  lab: 'Laboratory',
  pharmacy: 'Pharmacy',
}

export function OrganizationSwitcher() {
  const {
    activeOrganization,
    active_organization_id,
    is_ministry_staff,
    organizations,
    switchOrganization,
  } = useAuth()
  const [isSwitching, setIsSwitching] = useState(false)
  const [error, setError] = useState('')

  async function handleChange(value: string) {
    const organizationId = Number(value)
    if (!Number.isSafeInteger(organizationId) || organizationId === active_organization_id) return

    setError('')
    setIsSwitching(true)
    try {
      await switchOrganization(organizationId)
    } catch (switchError) {
      setError(getApiErrorMessage(switchError))
    } finally {
      setIsSwitching(false)
    }
  }

  const canSwitch = organizations.length > 1 || is_ministry_staff

  return (
    <div className="relative min-w-0">
      <label className="sr-only" htmlFor="active-organization">Active organization</label>
      <div className="relative flex items-center">
        <Building2 className="pointer-events-none absolute start-3 text-teal-700" size={17} aria-hidden="true" />
        <select
          id="active-organization"
          value={active_organization_id ?? ''}
          disabled={!canSwitch || isSwitching || organizations.length === 0}
          onChange={(event) => void handleChange(event.target.value)}
          className="h-11 max-w-[min(70vw,22rem)] appearance-none rounded-xl border border-slate-200 bg-white ps-10 pe-10 text-sm font-semibold text-slate-800 shadow-sm outline-none transition hover:border-teal-300 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500"
          aria-describedby={error ? 'organization-switch-error' : undefined}
        >
          {organizations.length === 0 && (
            <option value="">No organization selected</option>
          )}
          {organizations.map((organization) => (
            <option key={organization.id} value={organization.id}>
              {organization.name} · {organizationTypeLabels[organization.org_type] ?? organization.org_type}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute end-3 text-slate-400" size={16} aria-hidden="true" />
        {isSwitching && (
          <span className="absolute -end-6 h-4 w-4 animate-spin rounded-full border-2 border-teal-700 border-t-transparent" />
        )}
      </div>
      {error && (
        <p id="organization-switch-error" className="absolute start-0 top-full z-30 mt-1 w-72 rounded-lg border border-rose-200 bg-white p-2 text-xs text-rose-700 shadow-lg">
          {error}
        </p>
      )}
      {activeOrganization && (
        <p className="mt-1 truncate ps-1 text-[11px] text-slate-500">
          {organizationTypeLabels[activeOrganization.org_type] ?? activeOrganization.org_type}
          {activeOrganization.is_primary ? ' · Primary facility' : ''}
        </p>
      )}
    </div>
  )
}
