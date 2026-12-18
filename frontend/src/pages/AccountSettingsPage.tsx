import { KeyRound, UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import axios from 'axios'
import { apiClient, getApiErrorMessage } from '../api/client'
import {
  ErrorAlert,
  PageHeader,
  Panel,
  PrimaryButton,
  SuccessAlert,
} from '../components/OperationalUI'
import { useAuth } from '../context/AuthContext'

interface PasswordForm {
  current_password: string
  new_password: string
  confirm_password: string
}

const emptyPasswordForm: PasswordForm = {
  current_password: '',
  new_password: '',
  confirm_password: '',
}

function passwordErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error) && error.response?.status === 400) {
    const data = error.response.data
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      if ('current_password' in data) return 'كلمة المرور الحالية غير صحيحة.'
      if ('confirm_password' in data) return 'تأكيد كلمة المرور لا يطابق كلمة المرور الجديدة.'
      if ('new_password' in data) return 'كلمة المرور الجديدة لا تستوفي متطلبات الأمان. اختر كلمة مرور أقوى وغير شائعة.'
    }
  }
  return getApiErrorMessage(error)
}

export function AccountSettingsPage() {
  const auth = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState<PasswordForm>(emptyPasswordForm)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSuccess('')

    if (form.new_password.length < 8) {
      setError('يجب أن تتكون كلمة المرور الجديدة من 8 أحرف على الأقل.')
      return
    }
    if (form.new_password !== form.confirm_password) {
      setError('تأكيد كلمة المرور لا يطابق كلمة المرور الجديدة.')
      return
    }
    if (form.current_password === form.new_password) {
      setError('اختر كلمة مرور جديدة تختلف عن كلمة المرور الحالية.')
      return
    }

    setSaving(true)
    try {
      await apiClient.post('/api/auth/change-password/', form)
      setForm(emptyPasswordForm)
      setSuccess('تم تغيير كلمة المرور بنجاح.')
      await auth.refresh()
      if (auth.user?.must_change_password) navigate('/', { replace: true })
    } catch (requestError) {
      setError(passwordErrorMessage(requestError))
    } finally {
      setSaving(false)
    }
  }

  const user = auth.user

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="الحساب"
        title="إعدادات الحساب"
        description="راجع بيانات حسابك وغيّر كلمة المرور بأمان."
        action={<span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"><UserRound size={15} />حساب المستخدم</span>}
      />

      <Panel title="الملف الشخصي" description="بيانات الحساب والمنشأة النشطة للقراءة فقط.">
        {!user ? (
          <ErrorAlert>تعذر تحميل بيانات الحساب. سجّل الدخول مجددًا ثم حاول مرة أخرى.</ErrorAlert>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <ProfileDetail label="الاسم الكامل" value={user.full_name} />
            <ProfileDetail label="البريد الإلكتروني" value={user.email} direction="ltr" />
            <ProfileDetail label="اسم المستخدم" value={user.username} direction="ltr" />
            <ProfileDetail label="المنشأة النشطة" value={auth.activeOrganization?.name ?? 'لا توجد منشأة نشطة'} />
            <ProfileDetail label="المنشأة الافتراضية" value={user.organization_name ?? 'غير محددة'} />
            <ProfileDetail label="الأدوار" value={auth.roles.length ? auth.roles.join('، ') : 'لا توجد أدوار مسندة'} />
            <ProfileDetail label="العضوية النشطة" value={auth.membership_id ? `رقم ${auth.membership_id}` : 'لا توجد عضوية'} />
            <ProfileDetail label="الصلاحيات الفعالة" value={String(Object.values(auth.permissions).filter(Boolean).length)} />
            <ProfileDetail label="نوع الحساب" value={auth.is_ministry_staff ? 'موظف وزارة' : 'حساب منشأة'} />
          </div>
        )}
      </Panel>

      <Panel title="تغيير كلمة المرور" description="أدخل كلمة المرور الحالية ثم اختر كلمة مرور جديدة وأكدها.">
        <form className="max-w-3xl space-y-4" onSubmit={(event) => void changePassword(event)}>
          <div className="grid gap-4 sm:grid-cols-2">
            <PasswordField
              label="كلمة المرور الحالية"
              autoComplete="current-password"
              value={form.current_password}
              onChange={(value) => setForm({ ...form, current_password: value })}
            />
            <PasswordField
              label="كلمة المرور الجديدة"
              autoComplete="new-password"
              value={form.new_password}
              onChange={(value) => setForm({ ...form, new_password: value })}
              minLength={8}
            />
            <PasswordField
              label="تأكيد كلمة المرور الجديدة"
              autoComplete="new-password"
              value={form.confirm_password}
              onChange={(value) => setForm({ ...form, confirm_password: value })}
              minLength={8}
            />
          </div>
          <p className="text-xs leading-5 text-slate-500">استخدم كلمة مرور لا تقل عن 8 أحرف، وتجنب المعلومات الشخصية أو كلمات المرور الشائعة.</p>
          {error && <ErrorAlert>{error}</ErrorAlert>}
          {success && <SuccessAlert>{success}</SuccessAlert>}
          <PrimaryButton type="submit" disabled={saving || !user}>
            <KeyRound size={16} />
            {saving ? 'جارٍ تغيير كلمة المرور…' : 'تغيير كلمة المرور'}
          </PrimaryButton>
        </form>
      </Panel>
    </div>
  )
}

function ProfileDetail({
  label,
  value,
  direction,
}: {
  label: string
  value: string
  direction?: 'ltr'
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p dir={direction} className={`mt-2 break-words text-sm font-semibold text-slate-900 ${direction === 'ltr' ? 'text-start' : ''}`}>{value}</p>
    </div>
  )
}

function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  minLength,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  minLength?: number
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
      <input
        required
        dir="ltr"
        type="password"
        autoComplete={autoComplete}
        minLength={minLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-start text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
      />
    </label>
  )
}
