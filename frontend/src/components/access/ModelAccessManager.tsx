import { useState } from 'react'
import { SearchInput } from '../forms/SearchInput'

export interface ModelUser {
  id: number
  name: string
  email: string
  permissions: Record<string, boolean>
}

export function ModelAccessManager({
  users,
  recipients,
  onChange,
}: {
  users: ModelUser[]
  recipients: number[]
  onChange: (ids: number[]) => void
}) {
  const [query, setQuery] = useState('')
  const visible = users.filter((user) =>
    [user.name, user.email].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <div className="mt-3">
      <p className="text-sm font-semibold">حسابات الوزارة التي تحصل على صلاحيات النماذج فقط</p>
      <SearchInput
        className="mt-2"
        placeholder="البحث بالاسم أو البريد"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="mt-2 max-h-44 space-y-2 overflow-y-auto">
        {visible.map((user) => (
          <label key={user.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={recipients.includes(user.id)}
              onChange={(event) =>
                onChange(
                  event.target.checked ? [...recipients, user.id] : recipients.filter((id) => id !== user.id),
                )
              }
            />
            {user.name} <bdi className="text-xs text-slate-500">{user.email}</bdi>
          </label>
        ))}
        {!visible.length && 'لا توجد حسابات مطابقة.'}
      </div>
    </div>
  )
}
