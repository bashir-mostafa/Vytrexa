import { Ban, CheckCircle2, ContactRound, Eye, FolderOpen, Link2, Pencil, Plus, Power, Printer, Settings2, Trash2, UserPlus, Waypoints } from 'lucide-react'
import { Link } from 'react-router-dom'

const actions = {
  view: { icon: Eye, label: 'عرض البيانات' },
  open: { icon: FolderOpen, label: 'فتح الملف' },
  edit: { icon: Pencil, label: 'تعديل' },
  print: { icon: Printer, label: 'طباعة' },
  link: { icon: Link2, label: 'ربط' },
  account: { icon: ContactRound, label: 'حساب المريض' },
  permissions: { icon: Settings2, label: 'العضوية والصلاحيات' },
  activate: { icon: CheckCircle2, label: 'تفعيل' },
  deactivate: { icon: Power, label: 'إلغاء التفعيل' },
  delete: { icon: Trash2, label: 'حذف' },
  cancel: { icon: Ban, label: 'إلغاء' },
  regions: { icon: Waypoints, label: 'عرض المناطق' },
  add: { icon: Plus, label: 'إضافة جهة تابعة' },
  userAdd: { icon: UserPlus, label: 'إضافة مستخدم للجهة' },
}

export type TableActionKind = keyof typeof actions

export function TableAction({ action, label, onClick, disabled = false, to }: {
  action: TableActionKind
  label?: string
  onClick?: () => void
  disabled?: boolean
  to?: string
}) {
  const { icon: Icon, label: defaultLabel } = actions[action]
  const name = label ?? defaultLabel
  const danger = action === 'delete' || action === 'cancel' || action === 'deactivate'
  const className = `table-action${danger ? ' table-action-danger' : ''}`
  const icon = <Icon size={16} aria-hidden="true" />
  if (to && !disabled) return <Link to={to} title={name} aria-label={name} className={className}>{icon}</Link>
  return <button type="button" title={name} aria-label={name} disabled={disabled} onClick={onClick} className={className}>{icon}</button>
}
