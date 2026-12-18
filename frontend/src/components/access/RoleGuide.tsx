import type { AuthState } from '../../types/auth'

export function RoleGuide({ auth }: { auth: Pick<AuthState, 'is_ministry_staff' | 'roles'> }) {
  const role = auth.is_ministry_staff ? 'موظف وزارة' : auth.roles[0] || 'عضو منشأة'
  return <div className="mt-3 rounded-xl border border-teal-100 bg-teal-50 p-3"><p className="text-[11px] font-bold text-teal-900">مساحة العمل الخاصة بك</p><p className="mt-1 text-[11px] leading-5 text-teal-800">الدور الحالي: {role}. تظهر لك الوحدات المناسبة لهذا الدور فقط.</p></div>
}
