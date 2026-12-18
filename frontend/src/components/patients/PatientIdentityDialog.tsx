import { useEffect, useState } from 'react'
import { Hash, Phone, UserRound } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, Modal } from '../OperationalUI'
import { formatDate } from '../../utils/format'

interface IdentityDetails {
  id: number
  full_name: string
  first_name?: string
  father_name?: string
  family_name?: string
  mother_name?: string
  national_id?: string | null
  vytrexa_uid?: string | null
  date_of_birth: string
  gender: string
  phone: string
  has_photo: boolean
}

export function PatientIdentityDialog({ patientId, source, onClose }: {
  patientId: number
  source: 'national' | 'facility'
  onClose: () => void
}) {
  const [patient, setPatient] = useState<IdentityDetails | null>(null)
  const [photo, setPhoto] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let imageUrl = ''
    const identityUrl = source === 'national'
      ? `/api/patients/national-registry/${patientId}/`
      : `/api/patients/master-patients/${patientId}/identity/`
    const photoUrl = source === 'national'
      ? `/api/patients/national-registry/${patientId}/photo/`
      : `/api/patients/master-patients/${patientId}/identity-photo/`
    async function load() {
      try {
        const { data } = await apiClient.get<IdentityDetails>(identityUrl)
        if (!active) return
        setPatient(data)
        if (data.has_photo) {
          try {
            const image = await apiClient.get<Blob>(photoUrl, { responseType: 'blob' })
            if (active) { imageUrl = URL.createObjectURL(image.data); setPhoto(imageUrl) }
          } catch { /* The photo is optional. */ }
        }
      } catch (failure) { if (active) setError(getApiErrorMessage(failure)) }
    }
    void load()
    return () => { active = false; if (imageUrl) URL.revokeObjectURL(imageUrl) }
  }, [patientId, source])

  const fields = patient ? [
    ['الاسم الأول', patient.first_name], ['اسم الأب', patient.father_name],
    ['النسبة أو اسم العائلة', patient.family_name], ['اسم الأم', patient.mother_name],
    ['الجنس', patient.gender === 'male' ? 'ذكر' : patient.gender === 'female' ? 'أنثى' : 'غير محدد'],
    ['تاريخ الميلاد', formatDate(patient.date_of_birth)],
  ] : []
  return <Modal title="البيانات الشخصية للمريض" onClose={onClose} maxWidth="max-w-2xl">
    <div dir="rtl" className="space-y-5">
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {!patient && !error && <p className="text-sm text-slate-500">جارٍ تحميل البيانات…</p>}
      {patient && <>
        <div className="flex items-center gap-4 rounded-2xl border border-teal-100 bg-teal-50/60 p-4">
          <div className="grid h-20 w-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-teal-200 bg-white text-teal-700">
            {photo ? <img src={photo} alt="صورة المريض" className="h-full w-full object-cover" /> : <UserRound size={30} />}
          </div>
          <div><p className="text-xs font-semibold text-teal-700">هوية المريض</p>
            <h3 className="mt-1 text-xl font-bold text-slate-900">{patient.full_name}</h3>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-500">{label}</p><p className="mt-1 font-semibold text-slate-800">{value || 'غير مسجل'}</p>
          </div>)}
          <div className="rounded-xl border border-slate-200 p-3">
            <p className="flex items-center gap-2 text-xs text-slate-500"><Hash size={14} />الرقم الوطني</p>
            <p dir="auto" className="mt-1 font-semibold text-slate-800">{patient.national_id || patient.vytrexa_uid || 'غير مسجل'}</p>
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <p className="flex items-center gap-2 text-xs text-slate-500"><Phone size={14} />الهاتف</p>
            <p dir="auto" className="mt-1 font-semibold text-slate-800">{patient.phone || 'غير مسجل'}</p>
          </div>
        </div>
      </>}
    </div>
  </Modal>
}
