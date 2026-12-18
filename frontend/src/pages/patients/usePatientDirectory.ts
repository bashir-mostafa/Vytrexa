import { useResource } from '../../hooks/useResource'
import { useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import type { MasterPatient, MatchCandidate, PatientLink } from '../../types/patients'
interface PatientRow {
  link: PatientLink
  patient: MasterPatient
}

async function fetchPatients(signal: AbortSignal): Promise<PatientRow[]> {
  const { data } = await apiClient.get<PatientLink[]>('/api/patients/links/', { signal })
  return data.map((link) => ({ link, patient: link.patient_summary }))
}

export function usePatientDirectory(showMatches: boolean) {
  const { data: rows, loading: isLoading, error, refresh: loadPatients } = useResource(fetchPatients, [])
  const [candidates, setCandidates] = useState<MatchCandidate[]>([])
  const [revision, setRevision] = useState(0)
  const [matchesLoaded, setMatchesLoaded] = useState(false)
  const [matchError, setMatchError] = useState('')
  useEffect(() => {
    if (showMatches && !matchesLoaded && rows.length > 0) {
      const controller = new AbortController()
      const { signal } = controller
      void fetchMatches(rows, signal)
        .then((matches) => {
          if (signal.aborted) return
          setMatchError('')
          setCandidates(matches)
          setMatchesLoaded(true)
        })
        .catch((error) => {
          if (!signal.aborted) setMatchError(getApiErrorMessage(error))
        })
      return () => controller.abort()
    }
  }, [rows, matchesLoaded, showMatches, revision])

  return {
    rows,
    candidates,
    setCandidates,
    isLoading,
    isLoadingMatches: showMatches && !matchesLoaded && rows.length > 0 && !matchError,
    setMatchesLoaded,
    error,
    matchError,
    setMatchError,
    loadPatients,
    loadMatches: () => {
      setMatchesLoaded(false)
      setMatchError('')
      setRevision((n) => n + 1)
    },
  }
}

async function fetchMatches(rows: PatientRow[], signal: AbortSignal) {
  const uniquePatientIds = [...new Set(rows.map(({ patient }) => patient.id))]
  const collected: MatchCandidate[] = []
  for (let index = 0; index < uniquePatientIds.length; index += 6) {
    const batch = uniquePatientIds.slice(index, index + 6)
    const responses = await Promise.all(
      batch.map((patientId) =>
        apiClient.get<MatchCandidate[]>(`/api/patients/master-patients/${patientId}/candidates/`, {
          signal,
        }),
      ),
    )
    collected.push(...responses.flatMap((response) => response.data))
  }
  const uniqueCandidates = new Map<number, MatchCandidate>()
  for (const candidate of collected) uniqueCandidates.set(candidate.id, candidate)
  return [...uniqueCandidates.values()]
}
