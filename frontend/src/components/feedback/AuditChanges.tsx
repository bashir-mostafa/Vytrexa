import { getStatusLabel } from '../OperationalUI'

const fieldLabels: Record<string, string> = {
  name: 'الاسم', full_name: 'الاسم الكامل', email: 'البريد الإلكتروني', phone: 'الهاتف',
  status: 'الحالة', is_active: 'نشط', is_primary: 'العضوية الرئيسية',
  organization: 'المنشأة', organization_id: 'معرّف المنشأة', department: 'القسم',
  department_id: 'معرّف القسم', org_type: 'نوع المنشأة', governorate: 'المحافظة',
  reason: 'السبب', operation: 'العملية', action: 'الإجراء', model: 'النموذج',
  patient_id: 'معرّف المريض', encounter_id: 'معرّف الزيارة', license_number: 'رقم الترخيص',
  fields_updated: 'الحقول المحدّثة', change: 'التغيير',
  default_department: 'القسم الافتراضي', deleted_at: 'تاريخ الحذف', national_id: 'الرقم الوطني',
}
const sensitive = /password|token|secret|credential|authorization/i
const beforeKeys = ['before', 'old_values', 'previous_values', 'old']
const afterKeys = ['after', 'new_values', 'current_values', 'new']

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fieldLabel(key: string) {
  return fieldLabels[key] ?? key.replaceAll('_', ' ')
}

function valueLabel(value: unknown, key: string): string {
  if (sensitive.test(key)) return 'محجوب'
  if (value === undefined) return 'غير مسجّل'
  if (value === null || value === '') return 'فارغ'
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا'
  if (Array.isArray(value)) return value.map((item) => valueLabel(item, key)).join('، ') || 'فارغ'
  if (isObject(value)) return Object.entries(value)
    .map(([field, item]) => `${fieldLabel(field)}: ${valueLabel(item, field)}`).join('، ') || 'فارغ'
  if (typeof value === 'string' && key === 'status') return getStatusLabel(value)
  return String(value)
}

function flatten(value: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    const path = prefix ? prefix + '.' + key : key
    if (isObject(item) && !sensitive.test(key)) Object.assign(result, flatten(item, path))
    else result[path] = item
  }
  return result
}

export function AuditChanges({ metadata, isUpdate = false }: { metadata: Record<string, unknown>; isUpdate?: boolean }) {
  const before = flatten(Object.assign({}, ...beforeKeys.map((key) => isObject(metadata[key]) ? metadata[key] : {})))
  const after = flatten(Object.assign({}, ...afterKeys.map((key) => isObject(metadata[key]) ? metadata[key] : {})))
  const used = new Set([...beforeKeys, ...afterKeys])
  if ('previous_status' in metadata) {
    before.status = metadata.previous_status
    if ('status' in metadata) { after.status = metadata.status; used.add('status') }
    used.add('previous_status')
  }
  if (Array.isArray(metadata.fields_updated)) {
    for (const field of metadata.fields_updated) {
      if (typeof field === 'string' && !(field in before) && !(field in after)) after[field] = undefined
    }
    used.add('fields_updated')
  }
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  const hasPreviousValues = Object.keys(before).length > 0
  const details = Object.entries(metadata).filter(([key]) => !used.has(key) && !sensitive.test(key))
  return <div dir="rtl" className="mt-4 space-y-4">
    {isUpdate && !hasPreviousValues && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
      لم تُسجّل القيم السابقة لهذا الحدث.
    </p>}
    {fields.length > 0 && <section>
      <h3 className="mb-2 text-sm font-bold text-slate-800">التغييرات</h3>
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full border-collapse text-start text-sm">
          <thead className="bg-slate-50 text-xs text-slate-600"><tr>
            <th className="p-3 text-start">الحقل</th><th className="p-3 text-start">قبل التعديل</th><th className="p-3 text-start">بعد التعديل</th>
          </tr></thead>
          <tbody>{fields.map((field) => <tr key={field} className="border-t border-slate-100">
            <th scope="row" className="p-3 text-start font-semibold">{field.split('.').map(fieldLabel).join(' / ')}</th>
            <td className="p-3"><span className="break-words rounded-lg  px-2 py-1 text-red-800">{valueLabel(before[field], field)}</span></td>
            <td className="p-3"><span className="break-words rounded-lg  px-2 py-1 text-emerald-800">{valueLabel(after[field], field)}</span></td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>}
    {details.length > 0 && <section>
      <h3 className="mb-2 text-sm font-bold text-slate-800">معلومات الحدث</h3>
      <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {details.map(([key, value]) => <div key={key} className="grid gap-1 p-3 text-sm sm:grid-cols-2">
          <dt className="text-slate-500">{fieldLabel(key)}</dt>
          <dd className="break-words text-slate-800">{valueLabel(value, key)}</dd>
        </div>)}
      </dl>
    </section>}
  </div>
}
