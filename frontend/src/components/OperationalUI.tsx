import { ArrowLeft, X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { showSuccessToast } from './toastStore'

export function PageHeader({
  eyebrow,
  title,
  description,
  backTo,
  action,
}: {
  eyebrow: string
  title: string
  description?: string
  backTo?: string
  action?: ReactNode
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        {backTo && (
          <Link to={backTo} className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-teal-800">
            <ArrowLeft size={16} aria-hidden="true" />
            رجوع
          </Link>
        )}
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">{eyebrow}</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {description && <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-500">{description}</p>}
      </div>
      {action}
    </div>
  )
}

export function Panel({
  title,
  description,
  action,
  children,
  className = '',
}: {
  title?: string
  description?: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 ${className}`}>
      {(title || action) && (
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h2 className="font-semibold text-slate-900">{title}</h2>}
            {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Modal({
  title,
  onClose,
  children,
  maxWidth = 'max-w-2xl',
}: {
  title: string
  onClose: () => void
  children: ReactNode
  maxWidth?: string
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-3 backdrop-blur-[2px] sm:items-center sm:p-5" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`max-h-[90vh] w-full overflow-y-auto rounded-2xl bg-white shadow-2xl ${maxWidth}`}
      >
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-4 py-4 sm:px-6">
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="إغلاق النافذة">
            <X size={19} />
          </button>
        </header>
        <div className="p-4 sm:p-6">{children}</div>
      </section>
    </div>
  )
}

export function ConfirmationDialog({
  title = 'تأكيد الحذف / الإلغاء',
  message,
  confirmLabel = 'تأكيد',
  disabled = false,
  error,
  onClose,
  onConfirm,
}: {
  title?: string
  message: string
  confirmLabel?: string
  disabled?: boolean
  error?: ReactNode
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Modal title={title} onClose={onClose} maxWidth="max-w-lg">
      <div className="space-y-5">
        <p className="text-sm leading-6 text-slate-600">{message}</p>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryButton disabled={disabled} onClick={onClose}>تراجع</SecondaryButton>
          <button
            type="button"
            disabled={disabled}
            onClick={onConfirm}
            className="inline-flex min-h-10 items-center justify-center rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function PrimaryButton({
  children,
  type = 'button',
  disabled = false,
  onClick,
  className = '',
}: {
  children: ReactNode
  type?: 'button' | 'submit'
  disabled?: boolean
  onClick?: () => void
  className?: string
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  )
}

export function SecondaryButton({
  children,
  type = 'button',
  disabled = false,
  onClick,
  className = '',
}: {
  children: ReactNode
  type?: 'button' | 'submit'
  disabled?: boolean
  onClick?: () => void
  className?: string
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:border-teal-200 hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  )
}

export function ErrorAlert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800">
      {children}
    </div>
  )
}

export function SuccessAlert({ children }: { children: ReactNode }) {
  const previous = useRef<ReactNode>(null)
  useEffect(() => {
    if (!children) {
      previous.current = null
      return
    }
    if (children && previous.current !== children) {
      previous.current = children
      showSuccessToast(children)
    }
  }, [children])
  return null
}

export function LoadingState({ label = 'جارٍ تحميل السجلات الآمنة…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-10 text-sm text-slate-500">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-teal-700 border-t-transparent" />
      {label}
    </div>
  )
}

export function EmptyState({
  title,
  description,
}: {
  title: string
  description: string
}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-5 py-10 text-center">
      <p className="font-semibold text-slate-800">{title}</p>
      <p className="mx-auto mt-1 max-w-lg text-sm leading-6 text-slate-500">{description}</p>
    </div>
  )
}

const statusStyles: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-700',
  in_progress: 'bg-blue-50 text-blue-700',
  preliminary: 'bg-amber-50 text-amber-800',
  pending: 'bg-amber-50 text-amber-800',
  scheduled: 'bg-indigo-50 text-indigo-700',
  completed: 'bg-emerald-50 text-emerald-700',
  final: 'bg-emerald-50 text-emerald-700',
  amended: 'bg-violet-50 text-violet-700',
  approved: 'bg-emerald-50 text-emerald-700',
  dispensed: 'bg-emerald-50 text-emerald-700',
  revoked: 'bg-slate-100 text-slate-600',
  rejected: 'bg-rose-50 text-rose-700',
  cancelled: 'bg-rose-50 text-rose-700',
  expired: 'bg-slate-100 text-slate-500',
  partially_dispensed: 'bg-blue-50 text-blue-700',
  differential: 'bg-violet-50 text-violet-700',
  primary: 'bg-teal-50 text-teal-800',
  secondary: 'bg-slate-100 text-slate-600',
  urgent: 'bg-amber-50 text-amber-800',
  stat: 'bg-rose-50 text-rose-700',
}

const statusLabels: Record<string, string> = {
  active: 'نشط',
  inactive: 'غير نشط',
  in_progress: 'قيد التنفيذ',
  preliminary: 'أولي',
  pending: 'قيد الانتظار',
  scheduled: 'مجدول',
  checked_in: 'تم تسجيل الوصول',
  completed: 'مكتمل',
  final: 'نهائي',
  amended: 'معدّل',
  approved: 'موافق عليه',
  confirmed: 'تم التأكيد',
  dispensed: 'تم الصرف',
  partially_dispensed: 'صُرف جزئيًا',
  revoked: 'ملغي',
  rejected: 'مرفوض',
  cancelled: 'ملغى',
  no_show: 'لم يحضر',
  expired: 'منتهي الصلاحية',
  differential: 'تفريقي',
  primary: 'أساسي',
  secondary: 'ثانوي',
  urgent: 'عاجل',
  stat: 'فوري',
  available: 'متاح',
  occupied: 'مشغول',
  maintenance: 'تحت الصيانة',
  unpaid: 'غير مدفوع',
  partial: 'مدفوع جزئيًا',
  paid: 'مدفوع',
  suspended: 'موقوف',
  draft: 'مسودة',
  verified: 'تم التحقق',
  unverified: 'غير متحقق منه',
  routine: 'اعتيادي',
  normal: 'طبيعي',
  critical: 'حرج',
  lab: 'مختبر',
  laboratory: 'مختبر',
  radiology: 'أشعة',
  procedure: 'إجراء',
  outpatient: 'عيادات خارجية',
  emergency: 'طوارئ',
  inpatient: 'تنويم',
  telehealth: 'رعاية عن بُعد',
  encounter: 'زيارة سريرية',
  pharmacy: 'الصيدلية',
  bed: 'سرير',
  hospital: 'مستشفى',
  clinic: 'عيادة',
  hq: 'المقر الرئيسي',
  AUTH_LOGIN: 'تسجيل دخول',
  READ: 'قراءة',
  CREATE: 'إنشاء',
  UPDATE: 'تحديث',
  DELETE: 'حذف',
  LOGIN: 'تسجيل دخول',
  BTG: 'وصول طارئ',
  AI_SUMMARY: 'ملخص بالذكاء الاصطناعي',
}

export { OrganizationFormModal } from './OrganizationFormModal'
export { PermissionMatrixSelector } from './PermissionMatrixSelector'
export { UserOnboardingModal } from './UserOnboardingModal'

export function getStatusLabel(value: string): string {
  return statusLabels[value] ?? value.replaceAll('_', ' ')
}

export function StatusBadge({ value }: { value: string }) {
  const label = getStatusLabel(value)
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ${statusStyles[value] ?? 'bg-slate-100 text-slate-600'}`}>
      {label}
    </span>
  )
}

