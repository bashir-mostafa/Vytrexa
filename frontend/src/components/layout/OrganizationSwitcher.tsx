import { ModernSelect } from '../forms/ModernSelect'
import { Building2, ChevronDown, Crown } from 'lucide-react'
import { useFacilityTypeLabel } from '../../hooks/useFacilityTypeLabel'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getApiErrorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'

export function OrganizationSwitcher({ compact = false }: { compact?: boolean }) {
  const getTypeLabel = useFacilityTypeLabel()
  const navigate = useNavigate()
  const {
    activeOrganization,
    active_organization_id,
    is_ministry_staff,
    is_patient_portal,
    organizations,
    user,
    switchOrganization,
  } = useAuth()
  const [isSwitching, setIsSwitching] = useState(false)
  const [error, setError] = useState('')

  async function handleChange(value: string) {
    if (value === '' && canReturnToMinistry) {
      if (active_organization_id) await returnToMinistry()
      return
    }
    const organizationId = Number(value)
    if (!Number.isSafeInteger(organizationId) || organizationId === active_organization_id) return

    setError('')
    setIsSwitching(true)
    try {
      await switchOrganization(organizationId)
      navigate('/dashboard')
    } catch (switchError) {
      setError(getApiErrorMessage(switchError))
    } finally {
      setIsSwitching(false)
    }
  }

  async function returnToMinistry() {
    setError(''); setIsSwitching(true)
    try { await switchOrganization(null); navigate('/') }
    catch (switchError) { setError(getApiErrorMessage(switchError)) }
    finally { setIsSwitching(false) }
  }

  // Superusers and ministry staff can see ALL active organizations
  const canReturnToMinistry = is_ministry_staff || user?.is_ministry_staff === true || user?.is_superuser === true
  const isSuperOrMinistry = is_ministry_staff || user?.is_superuser === true
  const activeMemberships = user?.memberships.filter(
    (membership) => membership.is_active,
  ) ?? []
  
  // For superusers/ministry: show all active organizations
  // For regular users: only show organizations they have active membership in
  const switchableOrganizations = user?.is_superuser
    ? organizations.filter((org) => org.organization_is_active !== false)
    : organizations.filter((organization) =>
        activeMemberships.some((membership) => Number(membership.organization) === Number(organization.id)),
      )
  
  const ministryWithoutFacilityMembership = isSuperOrMinistry && activeMemberships.length === 0 && active_organization_id === null
  // Ministry users may need to enter the first organization from the
  // national context (active_organization_id === null), so one option is
  // still actionable.
  const canSwitch = switchableOrganizations.length > 0

  if (is_patient_portal && !active_organization_id && !canSwitch && !is_ministry_staff) {
    return <div className={`flex items-center gap-2 rounded-xl border border-teal-100 bg-teal-50 px-3 text-sm font-semibold text-teal-900 ${compact ? 'h-9' : 'min-h-11'}`}>
      <Building2 size={17} aria-hidden="true" /> بوابة المريض
    </div>
  }

  if (ministryWithoutFacilityMembership && organizations.length === 0) {
    return (
      <div className={`flex items-center gap-2 rounded-xl border border-indigo-100 bg-indigo-50 px-3 text-sm font-semibold text-indigo-900 ${compact ? 'h-9' : 'min-h-11'}`}>
        <Building2 size={17} aria-hidden="true" />
        بوابة الوزارة · لا توجد منشآت متاحة
      </div>
    )
  }

  return (
    <div className="relative w-full min-w-0 max-w-[22rem]">
      <label className="sr-only" htmlFor="active-organization">المنشأة الحالية</label>
      <div className="organization-switcher relative flex items-center">
        <Building2 className="pointer-events-none absolute start-3 text-teal-700" size={17} aria-hidden="true" />
        <ModernSelect
          id="active-organization"
          value={active_organization_id ?? ''}
          disabled={isSwitching || (!canSwitch && !(canReturnToMinistry && active_organization_id))}
          onChange={(event) => void handleChange(event.target.value)}
          className={`w-full min-w-0 appearance-none border border-slate-200 bg-white ps-10 pe-9 font-semibold text-slate-800 outline-none transition hover:border-teal-300 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 ${compact ? 'header-organization-select h-9 rounded-lg text-xs' : 'h-11 rounded-xl text-sm shadow-sm'}`}
          aria-describedby={error ? 'organization-switch-error' : undefined}
        >
          {canReturnToMinistry && <option value="">السياق الوطني للوزارة</option>}
          {!isSuperOrMinistry && switchableOrganizations.length === 0 && (
            <option value="">لم يتم اختيار منشأة</option>
          )}
          {switchableOrganizations.map((organization) => (
            <option key={organization.id} value={organization.id}>
              {organization.name} · {getTypeLabel(organization.org_type)}
              {isSuperOrMinistry && organization.id !== active_organization_id && !activeMemberships.some(m => m.organization === organization.id) && (
                <span className="ml-1"> (إشراف)</span>
              )}
            </option>
          ))}
        </ModernSelect>
        {!compact && isSuperOrMinistry && active_organization_id && (
          <Crown className="pointer-events-none absolute start-8 top-1/2 -translate-y-1/2 text-amber-500" size={14} aria-label="وضع الإشراف" />
        )}
        <ChevronDown className="pointer-events-none absolute end-3 text-slate-400" size={16} aria-hidden="true" />
        {isSwitching && (
          <span className="absolute -end-6 h-4 w-4 animate-spin rounded-full border-2 border-teal-700 border-t-transparent" />
        )}
      </div>
      {!compact && canReturnToMinistry && active_organization_id && (
        <button type="button" disabled={isSwitching} onClick={() => void returnToMinistry()} className="mt-1 text-xs font-semibold text-teal-700 hover:underline disabled:opacity-50">العودة إلى الوزارة</button>
      )}
      {error && (
        <p id="organization-switch-error" className="absolute start-0 top-full z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-rose-200 bg-white p-2 text-xs text-rose-700 shadow-lg">
          {error}
        </p>
      )}
      {!compact && activeOrganization && (
        <p className="mt-1 truncate ps-1 text-[11px] text-slate-500">
          {getTypeLabel(activeOrganization.org_type)}
          {activeOrganization.is_primary ? ' · المنشأة الرئيسية' : ''}
          {isSuperOrMinistry && !activeMemberships.some(m => m.organization === activeOrganization.id) && (
            <span className="ml-1 text-amber-600">(إشراف)</span>
          )}
        </p>
      )}
    </div>
  )
}
