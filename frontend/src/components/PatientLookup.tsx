import { Check, Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../api/client'
import { useAuth } from '../context/AuthContext'
import type { MasterPatient } from '../types/patients'

export function PatientLookup({
  selected,
  onSelect,
}: {
  selected: MasterPatient | null
  onSelect: (patient: MasterPatient | null) => void
}) {
  const { hasPermission } = useAuth()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<MasterPatient[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (selected || query.trim().length < 2 || !hasPermission('patients.view')) return
    let active = true
    const timer = window.setTimeout(() => {
      apiClient
        .get<MasterPatient[]>('/api/patients/master-patients/', {
          params: { search: query.trim() },
        })
        .then((response) => {
          if (active) setResults(response.data)
        })
        .catch((requestError: unknown) => {
          if (active) setError(getApiErrorMessage(requestError))
        })
        .finally(() => {
          if (active) setIsLoading(false)
        })
    }, 250)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [hasPermission, query, selected])

  if (!hasPermission('patients.view')) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        Patient lookup requires the <code>patients.view</code> permission.
      </div>
    )
  }

  if (selected) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-teal-950">{selected.full_name}</p>
          <p className="mt-0.5 text-xs text-teal-800/80">
            Patient #{selected.id}
            {selected.vytrexa_uid ? ` · UID ${selected.vytrexa_uid}` : ''}
          </p>
        </div>
        <button type="button" onClick={() => {
          setResults([])
          setError('')
          setIsLoading(false)
          onSelect(null)
        }} className="rounded-lg p-2 text-teal-800 hover:bg-teal-100" aria-label="Change patient">
          <X size={17} />
        </button>
      </div>
    )
  }

  return (
    <div className="relative">
      <label htmlFor="patient-lookup" className="mb-2 block text-sm font-semibold text-slate-700">Patient</label>
      <div className="relative">
        <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" size={17} aria-hidden="true" />
        <input
          id="patient-lookup"
          value={query}
          onChange={(event) => {
            const value = event.target.value
            setQuery(value)
            setResults([])
            setError('')
            setIsLoading(value.trim().length >= 2)
          }}
          autoComplete="off"
          placeholder="Search by name, Vytrexa UID, or phone"
          className="h-11 w-full rounded-xl border border-slate-200 bg-white ps-10 pe-4 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
        />
      </div>
      <p className="mt-1.5 text-xs text-slate-400">Enter at least two characters to search the unified patient registry.</p>
      {isLoading && <p className="mt-2 text-xs text-slate-500">Searching patients…</p>}
      {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
      {results.length > 0 && (
        <ul className="absolute z-20 mt-2 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
          {results.map((patient) => (
            <li key={patient.id}>
              <button
                type="button"
                onClick={() => {
                  onSelect(patient)
                  setQuery('')
                  setResults([])
                  setError('')
                  setIsLoading(false)
                }}
                className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-start hover:bg-teal-50"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-slate-800">{patient.full_name}</span>
                  <span className="mt-0.5 block truncate text-xs text-slate-500">
                    #{patient.id} · DOB {patient.date_of_birth}
                    {patient.vytrexa_uid ? ` · ${patient.vytrexa_uid}` : ''}
                  </span>
                </span>
                <Check size={16} className="shrink-0 text-teal-700" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!isLoading && query.trim().length >= 2 && results.length === 0 && !error && (
        <p className="mt-2 text-xs text-slate-500">No matching active patient identity found.</p>
      )}
    </div>
  )
}
