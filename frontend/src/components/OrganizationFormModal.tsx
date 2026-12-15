import { useState, useCallback } from 'react'
import { Modal, PrimaryButton, SecondaryButton, ErrorAlert, SuccessAlert, LoadingState } from './OperationalUI'
import { apiClient, getApiErrorMessage } from '../api/client'
import type { OrganizationInfo } from '../types/auth'
import { facilityTypeLabels, moduleLabels } from '../utils/labels'
import { useAuth } from '../context/AuthContext'

type FacilityType = 'hq' | 'directorate' | 'district' | 'hospital' | 'clinic' | 'lab' | 'pharmacy'

const facilityTypes: { value: FacilityType; label: string }[] = [
  { value: 'directorate', label: 'مديرية صحة' },
  { value: 'district', label: 'منطقة صحية' },
  { value: 'hq', label: 'إدارة عامة' },
  { value: 'hospital', label: 'مستشفى' },
  { value: 'clinic', label: 'عيادة' },
  { value: 'lab', label: 'مختبر' },
  { value: 'pharmacy', label: 'صيدلية' },
]

const facilityModules = [
  'patients',
  'clinical',
  'diagnostics',
  'pharmacy',
  'operations',
  'ministry',
  'ai_assistant',
]
const allowedModulesByType: Record<FacilityType, string[]> = {
  hq: ['ministry', 'professional_licenses'], directorate: ['ministry', 'professional_licenses'], district: ['ministry', 'professional_licenses'],
  hospital: ['patients', 'clinical', 'diagnostics', 'pharmacy', 'operations', 'professional_licenses'], clinic: ['patients', 'clinical', 'diagnostics', 'operations', 'professional_licenses'], lab: ['patients', 'diagnostics', 'professional_licenses'], pharmacy: ['patients', 'pharmacy', 'professional_licenses'],
}

interface OrganizationFormData {
  name: string
  org_type: FacilityType
  parent_id?: string | null
  enabled_modules: Record<string, boolean>
  is_active: boolean
}

export function OrganizationFormModal({
  isOpen,
  onClose,
  activeOrganization,
  organizations,
}: {
  isOpen: boolean
  onClose: () => void
  activeOrganization?: OrganizationInfo
  organizations: OrganizationInfo[]
}) {
  const auth = useAuth()
  const [form, setForm] = useState<OrganizationFormData>({
    name: '',
    org_type: 'clinic',
    parent_id: activeOrganization?.parent_id ? String(activeOrganization.parent_id) : '',
    enabled_modules: Object.fromEntries(
      facilityModules.map((module) => [module, false])
    ),
    is_active: true,
  })

  const [error, setError] = useState<string>('')
  const [success, setSuccess] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null)

  // Handle form submission
  const handleSubmit = useCallback(async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    setSuccess('')
    setLoading(true)

    try {
      const payload = {
        name: form.name.trim(),
        org_type: form.org_type,
        ...(formMode === 'create' || auth.is_ministry_staff
          ? { parent_id: form.parent_id ? Number(form.parent_id) : null }
          : {}),
        enabled_modules: form.enabled_modules,
        is_active: form.is_active,
      }

      if (formMode === 'edit') {
        if (!activeOrganization) throw new Error('لا توجد منشأة نشطة')
        await apiClient.patch(`/api/core/organizations/${activeOrganization.id}/`, payload)
      } else {
        await apiClient.post('/api/core/organizations/', payload)
      }

      setSuccess(formMode === 'edit' ? 'تم تحديث بيانات المنشأة.' : 'تم إنشاء المنشأة الفرعية.')
      setFormMode(null)
      onClose()
    } catch (error: any) {
      setError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [form, formMode, activeOrganization, onClose])

  if (!isOpen) return null
  return (
    <Modal title="إدارة المنشآت" onClose={onClose} maxWidth="max-w-3xl">
      {loading && <LoadingState label="جاري الحفظ…" />}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {success && <SuccessAlert>{success}</SuccessAlert>}

      <form className="space-y-6 p-6" onSubmit={handleSubmit}>
        {/* Name */}
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1.5">
            اسم المنشأة
          </label>
          <input
            required
            maxLength={255}
            value={form.name}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, name: e.target.value }))
            }
            className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"
            placeholder="اسم المنشأة"
          />
        </div>

        {/* Organization Type */}
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1.5">
            نوع المنشأة
          </label>
          <select
            value={form.org_type}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, org_type: e.target.value as FacilityType }))
            }
            className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
          >
            {facilityTypes.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
        </div>

        {/* Parent Organization */}
        {formMode === 'create' && activeOrganization && (
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              المنشأة الأم
            </label>
            <select
              value={form.parent_id ?? ''}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, parent_id: e.target.value }))
              }
              className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"
            >
              <option value="">منشأة رئيسية (لا يوجد والد)</option>
              {organizations.map((org) => (
                <option
                  key={org.id}
                  value={String(org.id)}
                >
                  {org.name} · {facilityTypeLabels[org.org_type] ?? org.org_type}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Enabled Modules */}
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-1.5">
            الوحدات المفعّلة
          </label>
          <p className="text-xs text-slate-500 mb-2">
            حدد الوحدات التي ستتاح للمستخدمين في هذه المنشأة.
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {facilityModules.filter((module) => allowedModulesByType[form.org_type].includes(module)).map((module) => (
              <label key={module} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.enabled_modules[module] === true}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      enabled_modules: {
                        ...prev.enabled_modules,
                        [module]: e.target.checked,
                      },
                    }))
                  }
                  className="mt-0.5 rounded"
                />
                {moduleLabels[module] ?? module}
              </label>
            ))}
          </div>
        </div>

        {/* Active Status */}
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-slate-700">الحالة</legend>
          <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, is_active: e.target.checked }))
            }/> المنشأة نشطة
          </label>
        </fieldset>

        {/* Form actions */}
        <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t border-slate-200">
          <SecondaryButton type="button" onClick={onClose}>
            إلغاء
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={loading}>
            {loading ? 'جارٍ الحفظ…' : formMode === 'edit' ? 'تحديث' : 'إنشاء'}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  )
}
