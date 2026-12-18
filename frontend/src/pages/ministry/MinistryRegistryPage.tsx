import { useEffect, useState, type FormEvent } from 'react'
import { Check, Image as ImageIcon, Printer, Search, UserRound, UserRoundPlus } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/ModernSelect'
import { ErrorAlert, Modal, PageHeader, Panel, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { HealthCardPrintDialog } from '../../components/HealthCardPrintDialog'
import { DataTable, type TableSort } from '../../components/DataTable'
import { PatientIdentityDialog } from '../../components/PatientIdentityDialog'
import { TableAction } from '../../components/TableAction'
import type { HealthCardData } from '../../components/HealthIdentityCards'
import { useAuth } from '../../context/AuthContext'

interface Identity {
  id: number
  vytrexa_uid: string | null
  full_name: string
  first_name: string
  father_name: string
  family_name: string
  mother_name: string
  date_of_birth: string
  gender: string
  phone: string
  has_portal_account: boolean
  can_update: boolean
  can_link: boolean
  has_photo: boolean
}
interface Result { count: number; next: string | null; previous: string | null; results: Identity[] }
interface OrganizationOption { id: number; name: string; governorate: string }
interface GovernorateOption { id: number; name: string }
interface FacilityRecord { status: 'linked' | 'pending' | 'unavailable'; local_mrn: string | null }
const empty = { first_name: '', father_name: '', family_name: '', mother_name: '', vytrexa_uid: '', date_of_birth: '', gender: '', phone: '' }
const registryOrderFields: Record<number, string> = { 1: 'full_name', 2: 'vytrexa_uid', 3: 'date_of_birth', 4: 'phone' }
const cardData = (patient: Identity): HealthCardData => ({
  id: patient.id, national_id: patient.vytrexa_uid, full_name: patient.full_name,
  date_of_birth: patient.date_of_birth, gender: patient.gender,
  first_name: patient.first_name, father_name: patient.father_name, family_name: patient.family_name, mother_name: patient.mother_name,
})

function RegistryAvatar({ patient }: { patient: Identity }) {
  const [image, setImage] = useState('')
  useEffect(() => {
    let active = true
    let url = ''
    setImage('')
    if (patient.has_photo) {
      apiClient.get<Blob>(`/api/patients/national-registry/${patient.id}/photo/`, { responseType: 'blob' })
        .then(({ data }) => {
          if (active) { url = URL.createObjectURL(data); setImage(url) }
        }).catch(() => { /* Keep the placeholder if the photo is unavailable. */ })
    }
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [patient.id, patient.has_photo])
  return <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl border border-teal-100 bg-teal-50 text-teal-700">
    {image ? <img src={image} alt="" className="h-full w-full object-cover" /> : <UserRound size={20} />}
  </span>
}

export function MinistryRegistryPage() {
  const { is_superuser, hasPermission } = useAuth()
  const canView = hasPermission('registry.view')
  const canCreate = hasPermission('registry.create')
  const canLink = hasPermission('registry.link')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState<TableSort>({ column: 1, direction: 'asc' })
  const [data, setData] = useState<Result | null>(null)
  const [organizations, setOrganizations] = useState<OrganizationOption[]>([])
  const [governorates, setGovernorates] = useState<GovernorateOption[]>([])
  const [governorateId, setGovernorateId] = useState('')
  const [selected, setSelected] = useState<Record<number, Identity>>({})
  const [printCards, setPrintCards] = useState<HealthCardData[] | null>(null)
  const [identityPatientId, setIdentityPatientId] = useState<number | null>(null)
  const [form, setForm] = useState(empty)
  const [editing, setEditing] = useState<number | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [photo, setPhoto] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState('')
  const [existingPhoto, setExistingPhoto] = useState(false)
  const [removePhoto, setRemovePhoto] = useState(false)
  const [linkPatient, setLinkPatient] = useState<Identity | null>(null)
  const [accountPatient, setAccountPatient] = useState<Identity | null>(null)
  const [accountMode, setAccountMode] = useState<'create' | 'link'>('create')
  const [organizationId, setOrganizationId] = useState('')
  const [facilityRecord, setFacilityRecord] = useState<FacilityRecord | null>(null)
  const [recordLoading, setRecordLoading] = useState(false)
  const [recordRefresh, setRecordRefresh] = useState(0)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let active = true
    let url = ''
    setPhotoPreview('')
    async function load() {
      try {
        const blob = photo ?? (formOpen && editing && existingPhoto && !removePhoto
          ? (await apiClient.get<Blob>(`/api/patients/national-registry/${editing}/photo/`, { responseType: 'blob' })).data
          : null)
        if (blob && active) { url = URL.createObjectURL(blob); setPhotoPreview(url) }
      } catch (failure) { if (active) setError(getApiErrorMessage(failure)) }
    }
    if (formOpen) void load()
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [photo, formOpen, editing, existingPhoto, removePhoto])

  useEffect(() => {
    if (!canCreate) return
    let active = true
    apiClient.get<GovernorateOption[]>('/api/patients/national-registry/governorates/')
      .then(({ data: rows }) => { if (active) setGovernorates(rows) })
      .catch((failure) => { if (active) setError(getApiErrorMessage(failure)) })
    return () => { active = false }
  }, [canCreate])

  useEffect(() => {
    if (!canLink) return
    let active = true
    apiClient.get<OrganizationOption[]>('/api/patients/national-registry/organizations/')
      .then(({ data: options }) => { if (active) setOrganizations(options) })
      .catch((requestError) => { if (active) setError(getApiErrorMessage(requestError)) })
    return () => { active = false }
  }, [canLink])
  useEffect(() => {
    if (!canView) return
    let active = true
    const timer = window.setTimeout(() => {
      apiClient.get<Result>('/api/patients/national-registry/', { params: {
        search: query, page, ordering: `${sort.direction === 'desc' ? '-' : ''}${registryOrderFields[sort.column]}`,
      } })
        .then(({ data: result }) => { if (active) setData(result) })
        .catch((requestError) => { if (active) setError(getApiErrorMessage(requestError)) })
    }, 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [canView, query, page, refresh, sort])

  useEffect(() => {
    let active = true
    setFacilityRecord(null)
    if (!linkPatient || !organizationId) { setRecordLoading(false); return }
    setRecordLoading(true)
    apiClient.get<FacilityRecord>(`/api/patients/national-registry/${linkPatient.id}/link/`, {
      params: { organization_id: organizationId },
    }).then(({ data }) => { if (active) setFacilityRecord(data) })
      .catch((failure) => { if (active) setError(getApiErrorMessage(failure)) })
      .finally(() => { if (active) setRecordLoading(false) })
    return () => { active = false }
  }, [linkPatient, organizationId, recordRefresh])

  function openForm(patient?: Identity) {
    setEditing(patient?.id ?? null)
    setForm(patient ? { first_name: patient.first_name, father_name: patient.father_name, family_name: patient.family_name,
      mother_name: patient.mother_name, vytrexa_uid: patient.vytrexa_uid ?? '', date_of_birth: patient.date_of_birth,
      gender: ['male', 'female'].includes(patient.gender) ? patient.gender : '', phone: patient.phone } : empty)
    setPhoto(null); setExistingPhoto(Boolean(patient?.has_photo)); setRemovePhoto(false)
    setOrganizationId(''); setGovernorateId(''); setError(''); setSuccess(''); setFormOpen(true)
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setSaving(true); setError('')
    try {
      const values = { ...form, ...(!editing && governorateId ? { governorate_id: Number(governorateId) } : {}) }
      const body = photo || removePhoto ? new FormData() : null
      if (body) {
        Object.entries(values).forEach(([key, value]) => body.append(key, String(value)))
        if (photo) body.append('photo', photo)
        if (removePhoto) body.append('remove_photo', 'true')
      }
      const options = body ? { headers: { 'Content-Type': undefined } } : undefined
      if (editing) await apiClient.patch(`/api/patients/national-registry/${editing}/`, body ?? values, options)
      else await apiClient.post('/api/patients/national-registry/', body ?? values, options)
      setFormOpen(false); setSuccess('تم حفظ الهوية.'); setRefresh((n) => n + 1)
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setSaving(false) }
  }
  async function link(event: FormEvent) {
    event.preventDefault()
    if (!linkPatient || saving) return
    setSaving(true); setError('')
    try {
      const { data } = await apiClient.post<{ status: string }>(`/api/patients/national-registry/${linkPatient.id}/link/`, { organization_id: Number(organizationId) })
      setLinkPatient(null); setSuccess(data.status === 'linked' ? 'الهوية مرتبطة بالمنشأة مسبقًا.' : 'أُرسل طلب الربط للمنشأة لتأكيد رقم الملف.'); setRefresh((n) => n + 1)
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setSaving(false) }
  }
  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!accountPatient || saving) return
    const formData = new FormData(event.currentTarget)
    setSaving(true); setError('')
    try {
      const email = String(formData.get('email') ?? '').trim()
      if (accountMode === 'link') {
        await apiClient.post(`/api/patients/national-registry/${accountPatient.id}/account/link/`, { email })
      } else {
        await apiClient.put(`/api/patients/national-registry/${accountPatient.id}/account/`, {
          email, password: String(formData.get('password') ?? ''),
        })
      }
      setAccountPatient(null); setSuccess('تم ربط حساب المريض بالهوية.'); setRefresh((n) => n + 1)
    } catch (requestError) { setError(getApiErrorMessage(requestError)) }
    finally { setSaving(false) }
  }
  function organizationOptions() {
    return organizations.map((org) => <option key={org.id} value={org.id}>{org.name} · {org.governorate}</option>)
  }

  function toggleSelection(patient: Identity) {
    setSelected((previous) => {
      const next = { ...previous }
      if (next[patient.id]) delete next[patient.id]
      else if (Object.keys(next).length < 100) next[patient.id] = patient
      return next
    })
  }

  const selectedPatients = Object.values(selected)
  const pagePatients = data?.results ?? []
  const pageSelected = pagePatients.length > 0 && pagePatients.every((patient) => selected[patient.id])
  function togglePage() {
    const next = { ...selected }
    if (pageSelected) pagePatients.forEach((patient) => { delete next[patient.id] })
    else {
      const additions = pagePatients.filter((patient) => !next[patient.id])
      if (selectedPatients.length + additions.length > 100) { setError('يمكن طباعة ١٠٠ هوية كحد أقصى في الدفعة.'); return }
      additions.forEach((patient) => { next[patient.id] = patient })
    }
    setSelected(next)
  }

  return <div dir="rtl" className="space-y-6">
    <PageHeader eyebrow="بوابة الوزارة" title="الهوية الصحية الوطنية"
      description="إدارة البيانات التعريفية وربطها بملفات المنشآت ضمن نطاق الصلاحيات."
      action={canCreate && <PrimaryButton onClick={() => openForm()}><UserRoundPlus size={16} />تسجيل هوية</PrimaryButton>} />
    {error && !formOpen && !linkPatient && !accountPatient && <ErrorAlert>{error}</ErrorAlert>}
    {success && <SuccessAlert>{success}</SuccessAlert>}
    {canView && <Panel title="البحث في الهويات المصرّح بها">
      <div className="relative"><Search className="absolute right-3 top-3 text-slate-400" size={17} />
        <input aria-label="البحث في الهويات" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); setError('') }}
          placeholder="الاسم أو الرقم الوطني أو الهاتف" className="h-11 w-full rounded-xl border pe-10 ps-3" />
      </div>
      {(pagePatients.length > 0 || selectedPatients.length > 0) && <div className="mt-4 flex flex-wrap items-center gap-3">
        {pagePatients.length > 0 && <SecondaryButton onClick={togglePage}>{pageSelected ? 'إلغاء تحديد الصفحة' : 'تحديد هويات الصفحة'}</SecondaryButton>}
        {selectedPatients.length > 0 && <>
          <span className="text-sm text-slate-600">المحدد {selectedPatients.length}</span>
          <PrimaryButton onClick={() => setPrintCards(selectedPatients.map(cardData))}><Printer size={16} />طباعة المحدد</PrimaryButton>
          <button type="button" className="text-sm text-slate-600" onClick={() => setSelected({})}>مسح التحديد</button>
        </>}
      </div>}
      <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200">
        <DataTable className="w-full min-w-[760px] text-right text-sm" sortableColumns={[1, 2, 3, 4]} sort={sort}
          onSortChange={(next) => { setSort(next); setPage(1) }}>
          <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">تحديد</th><th className="px-4 py-3">بيانات المريض</th>
              <th className="px-4 py-3">الرقم الوطني</th><th className="px-4 py-3">الميلاد</th>
              <th className="px-4 py-3">الهاتف</th><th className="px-4 py-3">الإجراءات</th>
            </tr>
          </thead>
          <tbody>{data?.results.map((patient) => {
            const isSelected = Boolean(selected[patient.id])
            return <tr key={patient.id} aria-selected={isSelected} className={`border-t border-slate-100 transition ${isSelected ? 'bg-teal-50' : 'bg-white hover:bg-slate-50/80'}`}>
              <td className="px-4 py-3">
                <button type="button" aria-label={`تحديد هوية ${patient.full_name}`} aria-pressed={isSelected}
                  disabled={!isSelected && selectedPatients.length >= 100} onClick={() => toggleSelection(patient)}
                  className={`grid h-7 w-7 place-items-center rounded-full border transition ${isSelected ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-300 bg-white hover:border-teal-600'}`}>
                  {isSelected && <Check size={15} />}
                </button>
              </td>
              <td className="px-4 py-3">
                <div className="flex items-center gap-3">
                  <RegistryAvatar patient={patient} />
                  <div className="min-w-0">
                    <p className="font-bold text-slate-800">{patient.full_name}</p>
                    <div className="mt-1 flex items-center gap-2 text-xs">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">{patient.gender === 'male' ? 'ذكر' : patient.gender === 'female' ? 'أنثى' : 'غير محدد'}</span>
                      {patient.has_photo && <span className="inline-flex items-center gap-1 text-teal-700"><ImageIcon size={12} />صورة</span>}
                      {patient.has_portal_account && <span className="text-slate-500">حساب مرتبط</span>}
                    </div>
                  </div>
                </div>
              </td>
              <td className="px-4 py-3"><span dir="ltr" className="inline-block rounded-md bg-slate-100 px-2 py-1 font-mono text-xs font-semibold text-slate-700">{patient.vytrexa_uid || '—'}</span></td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600"><span dir="ltr">{patient.date_of_birth}</span></td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600"><span dir="ltr">{patient.phone || '—'}</span></td>
              <td className="px-4 py-3">
                <div className="flex items-center gap-1.5">
                  <TableAction action="view" label={`عرض بيانات ${patient.full_name}`} onClick={() => setIdentityPatientId(patient.id)} />
                  <TableAction action="print" label={`طباعة هوية ${patient.full_name}`} onClick={() => setPrintCards([cardData(patient)])} />
                  {patient.can_update && <TableAction action="edit" label={`تعديل هوية ${patient.full_name}`} onClick={() => openForm(patient)} />}
                  {patient.can_link && <TableAction action="link" label="ربط بمنشأة"
                    onClick={() => { setLinkPatient(patient); setOrganizationId(''); setError(''); setSuccess('') }} />}
                  {is_superuser && !patient.has_portal_account && <TableAction action="account" label="حساب المريض"
                    onClick={() => { setAccountPatient(patient); setAccountMode('create'); setError(''); setSuccess('') }} />}
                </div>
              </td>
            </tr>
          })}</tbody>
        </DataTable>
      </div>
      {data?.count === 0 && <p className="py-4 text-sm text-slate-500">لا توجد هويات مطابقة.</p>}
      <div className="mt-4 flex items-center justify-between text-sm"><span>{data?.count ?? 0} نتيجة · صفحة {page}</span>
        <div className="flex gap-2"><SecondaryButton disabled={!data?.previous} onClick={() => setPage(page - 1)}>السابق</SecondaryButton>
          <SecondaryButton disabled={!data?.next} onClick={() => setPage(page + 1)}>التالي</SecondaryButton></div>
      </div>
    </Panel>}
    {formOpen && <Modal title={editing ? 'تعديل الهوية الوطنية' : 'تسجيل هوية وطنية'} onClose={() => { if (!saving) setFormOpen(false) }}>
      <form onSubmit={(event) => void save(event)} className="space-y-4">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {editing && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">تعديل الهوية يحدّث بياناتها التعريفية في جميع المنشآت المرتبطة بها.</p>}
        {editing && <p className="text-sm text-slate-600">الاسم المسجل حاليًا · {data?.results.find((item) => item.id === editing)?.full_name}</p>}
        <div className="flex items-center gap-4 rounded-xl border border-teal-100 bg-teal-50/40 p-3">
          <div className="grid h-24 w-20 shrink-0 place-items-center overflow-hidden rounded-lg border border-teal-200 bg-teal-50 text-teal-600">
            {photoPreview ? <img src={photoPreview} alt="صورة المريض" className="h-full w-full object-cover" /> : <UserRound size={32} />}
          </div>
          <div className="min-w-0 space-y-2">
            <label className="block text-sm font-semibold">صورة المريض
              <input type="file" accept="image/jpeg,image/png,image/webp" className="mt-2 block w-full text-xs"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file && (file.size > 5 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) {
                    setError('اختر صورة JPEG أو PNG أو WebP بحجم لا يتجاوز 5 ميغابايت.'); event.target.value = ''; return
                  }
                  setError(''); setPhoto(file ?? null); setRemovePhoto(false)
                }} />
            </label>
            <p className="text-xs text-slate-500">يفضل صورة أمامية واضحة، حتى 5 ميغابايت.</p>
            {(photo || (existingPhoto && !removePhoto)) && <button type="button" className="text-xs font-semibold text-red-700"
              onClick={() => { setPhoto(null); setRemovePhoto(existingPhoto) }}>إزالة الصورة</button>}
          </div>
        </div>
        {([['first_name', 'الاسم الأول', 'text'], ['father_name', 'اسم الأب', 'text'], ['family_name', 'النسبة أو اسم العائلة', 'text'],
          ['mother_name', 'اسم الأم', 'text'], ['vytrexa_uid', 'الرقم الوطني', 'text'], ['date_of_birth', 'تاريخ الميلاد', 'date'], ['phone', 'الهاتف', 'tel']] as const).map(([key, label, type]) =>
          <label key={key} className="block text-sm font-semibold">{label}
            <input required={['first_name', 'father_name', 'family_name', 'date_of_birth'].includes(key)} type={type} value={form[key]}
              onChange={(event) => setForm({ ...form, [key]: event.target.value })} className="mt-1 h-10 w-full rounded-lg border px-3 font-normal" />
          </label>)}
        <label className="block text-sm font-semibold">الجنس
          <ModernSelect required value={form.gender} onChange={(event) => setForm({ ...form, gender: event.target.value })}>
            <option value="">اختر الجنس</option><option value="male">ذكر</option><option value="female">أنثى</option>
          </ModernSelect>
        </label>
        {!editing && <label className="block text-sm font-semibold">محافظة تسجيل الهوية {is_superuser && '(اختياري)'}
          <ModernSelect required={!is_superuser} value={governorateId} onChange={(event) => setGovernorateId(event.target.value)}>
            <option value="">اختر المحافظة</option>{governorates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </ModernSelect>
        </label>}
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving}>حفظ</PrimaryButton>
          <SecondaryButton disabled={saving} onClick={() => setFormOpen(false)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
    {identityPatientId !== null && <PatientIdentityDialog patientId={identityPatientId} source="national" onClose={() => setIdentityPatientId(null)} />}
    {printCards && <HealthCardPrintDialog cards={printCards} onClose={() => setPrintCards(null)} />}
    {linkPatient && <Modal title={`ربط هوية ${linkPatient.full_name}`} onClose={() => { if (!saving) setLinkPatient(null) }}>
      <form onSubmit={(event) => void link(event)} className="space-y-4">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <label className="block text-sm font-semibold">المنشأة
          <ModernSelect required value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}>
            <option value="">اختر المنشأة</option>{organizationOptions()}
          </ModernSelect>
        </label>
        {recordLoading && <p className="text-sm text-slate-500">جارٍ جلب رقم الملف من السجل…</p>}
        {facilityRecord?.status === 'linked' && <p className="rounded-xl bg-teal-50 p-3 text-sm text-teal-900">رقم الملف المسجل لدى المنشأة · {facilityRecord.local_mrn}</p>}
        {facilityRecord?.status === 'pending' && <p className="text-sm text-amber-700">بانتظار تأكيد المنشأة لرقم الملف.</p>}
        {facilityRecord?.status === 'pending' && <button type="button" onClick={() => setRecordRefresh((value) => value + 1)}
          className="text-sm font-semibold text-teal-700">تحديث حالة الربط</button>}
        {facilityRecord?.status === 'unavailable' && <p className="text-sm text-slate-600">لا يوجد ملف مرتبط بعد. أرسل طلبًا للمنشأة لتأكيد رقمها المحلي.</p>}
        <div className="flex gap-2">{facilityRecord?.status === 'unavailable' && <PrimaryButton type="submit" disabled={saving || recordLoading}>إرسال طلب الربط</PrimaryButton>}
          <SecondaryButton disabled={saving} onClick={() => setLinkPatient(null)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
    {accountPatient && <Modal title={`حساب المريض · ${accountPatient.full_name}`} onClose={() => { if (!saving) setAccountPatient(null) }}>
      <form onSubmit={(event) => void saveAccount(event)} className="space-y-4">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <p className="text-sm leading-6 text-slate-600">يمكن للمريض استخدام حسابه المهني الحالي إذا تطابق الرقم الوطني مع الهوية المسجلة.</p>
        <label className="block text-sm font-semibold">طريقة الربط
          <ModernSelect value={accountMode} onChange={(event) => setAccountMode(event.target.value as 'create' | 'link')}>
            <option value="create">إنشاء حساب جديد</option><option value="link">ربط حساب موجود</option>
          </ModernSelect>
        </label>
        <label className="block text-sm font-semibold">البريد الإلكتروني
          <input name="email" type="email" required autoComplete="email" className="mt-1 h-10 w-full rounded-lg border px-3" />
        </label>
        {accountMode === 'create' && <label className="block text-sm font-semibold">كلمة المرور الأولية
          <input name="password" type="password" required autoComplete="new-password" className="mt-1 h-10 w-full rounded-lg border px-3" />
        </label>}
        <div className="flex gap-2"><PrimaryButton type="submit" disabled={saving}>حفظ الربط</PrimaryButton>
          <SecondaryButton disabled={saving} onClick={() => setAccountPatient(null)}>إلغاء</SecondaryButton></div>
      </form>
    </Modal>}
  </div>
}
