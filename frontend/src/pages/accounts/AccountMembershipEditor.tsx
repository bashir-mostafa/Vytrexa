import { Modal, ConfirmationDialog, ErrorAlert, PrimaryButton, SecondaryButton } from '../../components/OperationalUI'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Loader2, ShieldCheck, Trash2, Plus } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'

interface Membership {
  id: number
  organization: number
  organization_name: string
  is_active: boolean
  is_primary: boolean
  department_ids: number[]
  permission_groups: { permission_group: number; permission_group_name: string }[]
}
interface Department {
  id: number
  name: string
  organization_id: number
}
interface Group {
  id: number
  name: string
  organization: number | null
  is_active: boolean
}
interface Organization {
  id: number
  name: string
  org_type?: string
}
type ListResponse<T> = T[] | { results?: T[] }
const asList = <T,>(value: ListResponse<T>): T[] =>
  Array.isArray(value) ? value : Array.isArray(value.results) ? value.results : []

export function AccountMembershipEditor({
  userId,
  userName,
  onClose,
  onSaved,
}: {
  userId: number
  userName: string
  onClose: () => void
  onSaved: () => void
}) {
  const [memberships, setMemberships] = useState<Membership[]>([]),
    [departments, setDepartments] = useState<Department[]>([]),
    [groups, setGroups] = useState<Group[]>([]),
    [organizations, setOrganizations] = useState<Organization[]>([])
  const [organizationId, setOrganizationId] = useState<number | null>(null),
    [selectedId, setSelectedId] = useState<number | null>(null),
    [departmentIds, setDepartmentIds] = useState<number[]>([]),
    [groupIds, setGroupIds] = useState<number[]>([]),
    [isPrimary, setIsPrimary] = useState(false),
    [confirmRemove, setConfirmRemove] = useState(false),
    [isActive, setIsActive] = useState(true),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    Promise.all([
      apiClient.get<ListResponse<Membership>>(`/api/auth/memberships/?user_id=${userId}`),
      apiClient.get<ListResponse<Department>>('/api/core/departments/?include_inactive=true'),
      apiClient.get<ListResponse<Group>>('/api/auth/permission-groups/'),
      apiClient.get<ListResponse<Organization>>('/api/core/organizations/'),
    ])
      .then(([m, d, g, o]) => {
        const ms = asList(m.data)
        setMemberships(ms)
        setDepartments(asList(d.data))
        setGroups(asList(g.data))
        const os = asList(o.data)
        setOrganizations(os)
        if (ms[0]) select(ms[0])
        else if (os[0]) setOrganizationId(os[0].id)
      })
      .catch((e) => setError(getApiErrorMessage(e)))
      .finally(() => setLoading(false))
  }, [userId])
  function select(m: Membership) {
    setSelectedId(m.id)
    setOrganizationId(m.organization)
    setDepartmentIds(m.department_ids ?? [])
    setGroupIds((m.permission_groups ?? []).map((g) => g.permission_group))
    setIsPrimary(m.is_primary)
    setConfirmRemove(false)
    setIsActive(m.is_active)
    setError('')
  }
  const availableDepartments = useMemo(
      () => departments.filter((d) => d.organization_id === organizationId),
      [departments, organizationId],
    ),
    availableGroups = useMemo(
      () =>
        groups.filter(
          (g) =>
            (g.organization === null || g.organization === organizationId) &&
            (g.is_active || groupIds.includes(g.id)),
        ),
      [groups, organizationId, groupIds],
    )
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!organizationId) {
      setError('اختر المنشأة أولًا.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload = {
        user: userId,
        organization: organizationId,
        department_ids: departmentIds,
        permission_group_ids: groupIds,
        is_active: isActive,
        is_primary: isPrimary,
      }
      if (selectedId) await apiClient.patch(`/api/auth/memberships/${selectedId}/`, payload)
      else await apiClient.post('/api/auth/memberships/', payload)
      onSaved()
      onClose()
    } catch (e) {
      setError(getApiErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  async function removeMembership() {
    if (!selectedId) return
    setSaving(true)
    setError('')
    try {
      await apiClient.delete(`/api/auth/memberships/${selectedId}/`)
      onSaved()
      onClose()
    } catch (e) {
      setError(getApiErrorMessage(e))
      setConfirmRemove(false)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Modal
      title={selectedId ? 'تعديل العضوية والصلاحيات' : 'إنشاء عضوية للحساب'}
      onClose={onClose}
      busy={saving}
      closeOnBackdrop={false}
      maxWidth="max-w-3xl"
    >
      <form dir="rtl" onSubmit={save}>
        <p className="text-sm text-slate-500">{userName}</p>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {loading ? (
          <div className="grid place-items-center py-12 text-slate-500">
            <Loader2 className="animate-spin" />
          </div>
        ) : (
          <>
            {!memberships.length && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                لا توجد عضوية سابقة. اختر المنشأة لإنشاء أول عضوية لهذا الحساب.
              </div>
            )}
            {memberships.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2">
                {memberships.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => select(m)}
                    className={`rounded-xl border px-3 py-2 text-sm font-semibold ${selectedId === m.id ? 'border-teal-600 bg-teal-50 text-teal-800' : 'border-slate-200'}`}
                  >
                    {m.organization_name}
                  </button>
                ))}
                <SecondaryButton disabled={saving} onClick={() => {
                  setSelectedId(null)
                  setOrganizationId(null)
                  setDepartmentIds([])
                  setGroupIds([])
                  setIsPrimary(false)
                  setIsActive(true)
                  setConfirmRemove(false)
                  setError('')
                }}><Plus size={16} /> إضافة عضوية</SecondaryButton>
              </div>
            )}
            <label className="mt-5 block text-sm font-bold">
              المنشأة
              <ModernSelect
                required
                disabled={selectedId !== null}
                value={organizationId ?? ''}
                onChange={(e) => {
                  setOrganizationId(Number(e.target.value))
                  setDepartmentIds([])
                  setGroupIds([])
                }}
                className="mt-2 h-11 w-full rounded-xl border bg-white px-3 text-sm"
              >
                <option value="">اختر المنشأة</option>
                {organizations.filter(o => o.org_type !== 'hq' || (selectedId !== null && o.id === organizationId)).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </ModernSelect>
            </label>
            <div className="mt-5 grid gap-5 md:grid-cols-2">
              <fieldset>
                <legend className="mb-2 text-sm font-bold">الأقسام والعيادات</legend>
                <div className="max-h-52 space-y-2 overflow-auto rounded-xl border p-3">
                  {availableDepartments.map((d) => (
                    <Check
                      key={d.id}
                      label={d.name}
                      checked={departmentIds.includes(d.id)}
                      onChange={(v) =>
                        setDepartmentIds((c) => (v ? [...c, d.id] : c.filter((id) => id !== d.id)))
                      }
                    />
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-2 text-sm font-bold">مجموعات الصلاحيات</legend>
                <div className="max-h-52 space-y-2 overflow-auto rounded-xl border p-3">
                  {availableGroups.map((g) => (
                    <Check
                      key={g.id}
                      label={g.is_active ? g.name : `${g.name} (غير نشطة)`}
                      checked={groupIds.includes(g.id)}
                      onChange={(v) => setGroupIds((c) => (v ? [...c, g.id] : c.filter((id) => id !== g.id)))}
                    />
                  ))}
                </div>
              </fieldset>
            </div>
            <label className="mt-4 flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />
              عضوية رئيسية
            </label>
            <label className="mt-4 flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />{' '}
              العضوية نشطة
            </label>
            {confirmRemove && <ConfirmationDialog
              title="إزالة العضوية"
              message={`هل تريد إزالة عضوية ${memberships.find(m => m.id === selectedId)?.organization_name ?? ''} من الحساب؟ سيبقى الحساب موجودًا.`}
              confirmLabel="تأكيد الإزالة"
              disabled={saving}
              onClose={() => setConfirmRemove(false)}
              onConfirm={() => void removeMembership()}
            />}
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              {selectedId && <SecondaryButton disabled={saving} onClick={() => setConfirmRemove(true)}><Trash2 size={16} /> إزالة العضوية</SecondaryButton>}
              <SecondaryButton disabled={saving} onClick={onClose}>
                إلغاء
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={saving || !organizationId}>
                {saving ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}{' '}
                {selectedId ? 'حفظ التعديلات' : 'إنشاء العضوية'}
              </PrimaryButton>
            </div>
          </>
        )}
      </form>
    </Modal>
  )
}
function Check({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <label className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}
