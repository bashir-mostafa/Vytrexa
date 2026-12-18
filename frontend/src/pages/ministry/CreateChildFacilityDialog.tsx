import { useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { ErrorAlert, Modal, PrimaryButton, SecondaryButton } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'
import { useFacilityTypes } from '../../hooks/useFacilityTypes'

interface Parent { id: number; name: string; org_type: string; governorate?: string }
interface Governorate { id: number; name: string; is_active: boolean }

export function CreateChildFacilityDialog({ parent, onClose, onCreated }: {
  parent: Parent; onClose: () => void; onCreated: () => void
}) {
  const { hasGovernoratePermission } = useAuth()
  const { types, error: typeError } = useFacilityTypes(true)
  const [governorates, setGovernorates] = useState<Governorate[]>([])
  const [name, setName] = useState('')
  const [type, setType] = useState('')
  const [governorate, setGovernorate] = useState(parent.governorate || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const availableTypes = types.filter((item) => item.is_active && item.code !== 'hq'
    && (item.code !== 'directorate' || parent.org_type === 'hq')
    && (item.code !== 'district' || ['directorate', 'district'].includes(parent.org_type)))

  useEffect(() => {
    if (parent.governorate) return
    let active = true
    apiClient.get<Governorate[]>('/api/ministry/governorates/')
      .then(({ data }) => { if (active) setGovernorates(data) })
      .catch((failure) => { if (active) setError(getApiErrorMessage(failure)) })
    return () => { active = false }
  }, [parent.governorate])

  async function save(event: FormEvent) {
    event.preventDefault()
    const selected = availableTypes.find((item) => item.code === type)
    if (!selected || !name.trim() || !governorate || busy) return
    setBusy(true); setError('')
    try {
      await apiClient.post('/api/ministry/facilities/', {
        name: name.trim(), org_type: type, governorate, parent_id: parent.id,
        enabled_modules: selected.default_modules, is_active: true,
      })
      onCreated()
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }
  return <Modal title="إضافة منشأة تابعة" onClose={() => { if (!busy) onClose() }}>
    <form className="space-y-4" onSubmit={(event) => void save(event)}>
      {(error || typeError) && <ErrorAlert>{error || typeError}</ErrorAlert>}
      <p className="rounded-xl bg-teal-50 p-3 text-sm text-teal-900">الجهة الأم {parent.name}</p>
      <label className="block text-sm font-semibold">اسم المنشأة التابعة
        <input required minLength={3} maxLength={255} value={name} onChange={(event) => setName(event.target.value)} className="mt-2 h-11 w-full rounded-xl border px-3" />
      </label>
      <label className="block text-sm font-semibold">نوع المنشأة
        <ModernSelect required value={type} onChange={(event) => setType(event.target.value)} className="mt-2 h-11 w-full rounded-xl border bg-white px-3">
          <option value="">اختر النوع</option>{availableTypes.map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}
        </ModernSelect>
      </label>
      <label className="block text-sm font-semibold">المحافظة
        {parent.governorate ? <input readOnly value={parent.governorate} className="mt-2 h-11 w-full rounded-xl border bg-slate-50 px-3 text-slate-600" />
          : <ModernSelect required value={governorate} onChange={(event) => setGovernorate(event.target.value)} className="mt-2 h-11 w-full rounded-xl border bg-white px-3">
            <option value="">اختر المحافظة</option>{governorates.filter((item) => item.is_active && hasGovernoratePermission('facilities.create', item.name))
              .map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
          </ModernSelect>}
      </label>
      <div className="flex gap-2"><PrimaryButton type="submit" disabled={busy || !type || !governorate}>إنشاء المنشأة التابعة</PrimaryButton>
        <SecondaryButton disabled={busy} onClick={onClose}>إلغاء</SecondaryButton></div>
    </form>
  </Modal>
}
