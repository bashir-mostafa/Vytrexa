export interface MasterPatient {
  has_portal_account?: boolean
  has_photo?: boolean
  id: number
  vytrexa_uid: string | null
  full_name: string
  date_of_birth: string
  gender: string
  phone: string
  blood_type: string
  allergies: unknown
  chronic_conditions: unknown
  is_active: boolean
  merged_into: number | null
  created_at?: string
  updated_at?: string
}

export interface PatientLink {
  id: number
  patient: number
  patient_summary: MasterPatient
  organization: number
  local_mrn: string
  is_primary: boolean
  linked_by: number | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface MatchCandidate {
  id: number
  source_patient: number
  target_patient: number
  similarity_score: string | number
  match_reasons: string[]
  status: 'pending' | 'confirmed' | 'rejected'
  reviewed_by: number | null
  created_at: string
  updated_at: string
}

export interface AccessRequest {
  requested_scope?: Record<string, boolean>
  requested_expires_at?: string | null
  id: number
  patient: number
  requesting_org: number
  requested_by: number
  reason: string
  status: 'pending' | 'approved' | 'rejected' | 'expired'
  expires_at: string | null
  created_at: string
  updated_at: string
}

export interface Consent {
  id: number
  patient: number
  granted_by_org: number
  granted_to_org: number
  granted_by_user: number | null
  scope: Record<string, boolean>
  status: 'active' | 'revoked' | 'expired'
  granted_at: string
  expires_at: string | null
  revoked_at: string | null
  created_at: string
  updated_at: string
}

export interface EmergencyAccess {
  id: number
  patient: number
  organization: number
  accessed_by: number
  reason: string
  justification_code: string
  expires_at: string
  revoked_at: string | null
  created_at: string
}
