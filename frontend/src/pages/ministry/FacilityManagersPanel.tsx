import { useCallback, useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { SearchInput } from '../../components/forms/SearchInput'
import { Modal, ConfirmationDialog, ErrorAlert, Panel, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'

interface Manager {
  membership_id: number
  name: string
  email: string
}

interface Candidate {
  id: number
  full_name: string
  email: string
  local: boolean
  workplace: string
}
export function FacilityManagersPanel({
  facilityId,
  facilityName,
  active,
  governorate,
}: {
  facilityId: number
  facilityName: string
  active: boolean
  governorate?: string
}) {
  const { hasGovernoratePermission } = useAuth()
  const canView = hasGovernoratePermission('managers.view', governorate)
  const canAssign = active && hasGovernoratePermission('managers.assign', governorate)
  const canRevoke = hasGovernoratePermission('managers.revoke', governorate)
  const [managers, setManagers] = useState<Manager[]>([])
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [options, setOptions] = useState<{ results: Candidate[]; more: boolean } | null>(null)
  const [selected, setSelected] = useState<Candidate | null>(null)
  const [removing, setRemoving] = useState<Manager | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const url = `/api/ministry/facilities/${facilityId}/managers/`

  const load = useCallback(async () => {
    if (!canView) return
    try {
      setManagers((await apiClient.get<Manager[]>(url)).data)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    }
  }, [canView, url])
  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!open || !canAssign) return
    const controller = new AbortController()
    setOptions(null)
    setError('')
    const timer = setTimeout(async () => {
      try {
        const { data } = await apiClient.get(url, {
          params: { candidates: 1, search, page },
          signal: controller.signal,
        })
        if (!controller.signal.aborted) setOptions(data)
      } catch (e) {
        if (!controller.signal.aborted) setError(getApiErrorMessage(e))
      }
    }, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [url, open, canAssign, search, page])

  async function assign() {
    if (!canAssign || busy || !selected) return
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      await apiClient.post(url, { user_id: selected.id })
      setSelected(null)
      setSuccess('تم تعيين مدير المنشأة.')
      await load()
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }
  async function revoke(manager: Manager) {
    if (!canRevoke || busy) return
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      await apiClient.delete(url, { data: { membership_id: manager.membership_id } })
      setRemoving(null)
      setSuccess('تم سحب دور مدير المنشأة.')
      await load()
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }
  if (!canView && !canAssign) return null
  return (
    <Panel title="مديرو المنشأة" description="تُمنح صلاحيات الإدارة للمنشأة المحددة فقط.">
      <div className="space-y-4" dir="rtl">
        {error && !open && !selected && !removing && <ErrorAlert>{error}</ErrorAlert>}
        {success && <SuccessAlert>{success}</SuccessAlert>}
        {canView &&
          (managers.length ? (
            managers.map((manager) => (
              <div
                key={manager.membership_id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"
              >
                <div>
                  <p className="font-semibold">{manager.name}</p>
                  <p dir="ltr" className="text-sm text-slate-500">
                    {manager.email}
                  </p>
                </div>
                {canRevoke && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError('')
                      setRemoving(manager)
                    }}
                    className="rounded-lg border border-rose-200 px-3 py-2 text-sm text-rose-700 disabled:opacity-50"
                  >
                    سحب الدور
                  </button>
                )}
              </div>
            ))
          ) : (
            <p className="text-sm text-slate-500">لا يوجد مدير معيّن حاليًا.</p>
          ))}
        {canAssign && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setSearch('')
              setPage(1)
              setOptions(null)
              setSuccess('')
              setError('')
              setOpen(true)
            }}
            className="h-10 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white"
          >
            تعيين مدير
          </button>
        )}
        {canAssign && open && (
          <Modal
            title={'اختيار مدير · ' + facilityName}
            onClose={() => {
              setOpen(false)
              setError('')
            }}
          >
            <div className="space-y-3 p-4">
              <SearchInput
                className="w-full"
                placeholder="البحث بالاسم أو البريد أو اسم المستخدم"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                  setOptions(null)
                }}
              />
              <p className="text-xs text-slate-500">
                يظهر موظفو المنشأة أولًا، ثم الحسابات ذات العضويات النشطة ضمن نطاقك.
              </p>
              {error ? (
                <ErrorAlert>{error}</ErrorAlert>
              ) : !options ? (
                <p role="status">جارٍ تحميل الحسابات…</p>
              ) : (
                <>
                  <div className="max-h-[45vh] divide-y overflow-y-auto rounded-xl border">
                    {options.results.map((user) => (
                      <button
                        type="button"
                        key={user.id}
                        className="flex w-full flex-wrap items-center justify-between gap-2 p-3 text-start hover:bg-teal-50"
                        onClick={() => {
                          setOpen(false)
                          setSelected(user)
                        }}
                      >
                        <span>
                          <strong className="block text-sm">{user.full_name}</strong>
                          <bdi dir="ltr" className="text-xs text-slate-500">
                            {user.email}
                          </bdi>
                        </span>
                        <span
                          className={
                            user.local
                              ? 'rounded-lg bg-teal-50 px-2 py-1 text-xs text-teal-800'
                              : 'text-xs text-slate-600'
                          }
                        >
                          {user.local ? 'عضو في هذه المنشأة' : user.workplace}
                        </span>
                      </button>
                    ))}
                    {!options.results.length && <p className="p-5 text-sm">لا توجد حسابات مؤهلة مطابقة.</p>}
                  </div>
                  <div className="flex justify-between text-sm text-teal-800">
                    <button
                      type="button"
                      className="disabled:opacity-40"
                      disabled={page === 1}
                      onClick={() => setPage(page - 1)}
                    >
                      السابق
                    </button>
                    <span>صفحة {page}</span>
                    <button
                      type="button"
                      className="disabled:opacity-40"
                      disabled={!options.more}
                      onClick={() => setPage(page + 1)}
                    >
                      التالي
                    </button>
                  </div>
                </>
              )}
            </div>
          </Modal>
        )}
        {canAssign && selected && (
          <ConfirmationDialog
            title="تأكيد تعيين المدير"
            disabled={busy}
            error={error}
            confirmLabel="تعيين مدير"
            onClose={() => {
              setSelected(null)
              setError('')
              setOpen(true)
            }}
            onConfirm={() => void assign()}
            message={
              <span>
                منح {selected.full_name} (<bdi>{selected.email}</bdi>) صلاحيات مدير في {facilityName}؟{' '}
                {!selected.local && 'سيتم إنشاء عضوية إضافية دون تغيير العضوية الرئيسية.'}
              </span>
            }
          />
        )}
        {removing && (
          <ConfirmationDialog
            title="سحب دور المدير"
            disabled={busy}
            error={error}
            confirmLabel="سحب الدور"
            message={`سحب دور المدير من ${removing.name} في ${facilityName} مع إبقاء العضوية؟`}
            onClose={() => {
              setRemoving(null)
              setError('')
            }}
            onConfirm={() => void revoke(removing)}
          />
        )}
      </div>
    </Panel>
  )
}
