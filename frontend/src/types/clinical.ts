export interface Department {
  id: number
  name: string
  code: string
}

export type EncounterType = 'outpatient' | 'emergency' | 'inpatient' | 'telehealth'
export type EncounterStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled'

export interface Encounter {
  id: number
  appointment: number | null
  organization: number
  department: number
  patient: number
  provider: number
  encounter_type: EncounterType
  status: EncounterStatus
  chief_complaint: string
  vital_signs: Record<string, unknown>
  clinical_notes: string
  started_at: string | null
  ended_at: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface Diagnosis {
  id: number
  organization: number
  encounter: number
  patient: number
  icd10_code: string
  description: string
  diagnosis_type: 'primary' | 'secondary' | 'differential'
  recorded_by: number
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface Prescription {
  id: number
  organization: number
  encounter: number
  patient: number
  prescribed_by: number
  medication_name: string
  dosage: string
  frequency: string
  duration_days: number
  quantity_prescribed: number | null
  assigned_organization: number | null
  instructions: string
  status: 'active' | 'dispensed' | 'cancelled'
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface ClinicalOrder {
  id: number
  organization: number
  encounter: number
  patient: number
  ordered_by: number
  assigned_organization: number | null
  order_type: 'lab' | 'radiology' | 'procedure'
  loinc_code: string | null
  test_name: string
  priority: 'routine' | 'urgent' | 'stat'
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
  notes: string
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface LabResult {
  id: number
  organization: number
  clinical_order: number
  patient: number
  performed_by: number
  verified_by: number | null
  loinc_code: string
  result_value: string
  unit: string
  reference_range: string
  is_abnormal: boolean
  is_critical: boolean
  interpretation: string
  status: 'preliminary' | 'final' | 'amended'
  reported_at: string
  deleted_at: string | null
  created_at: string
  updated_at: string
}
