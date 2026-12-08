-- ==========================================================
-- Vytrexa Schema DDL with PostgreSQL 16 RLS & Multi-Tenancy
-- ==========================================================
-- Note: vytrexa_app role is created in init-db.sql (runs first)

-- ==========================================================
-- 1. Core Tables (Organization & RBAC)
-- ==========================================================

CREATE TABLE organization (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  org_type VARCHAR(20) NOT NULL CHECK (org_type IN ('hq', 'hospital', 'clinic', 'lab', 'pharmacy')),
  parent_id BIGINT REFERENCES organization(id) ON DELETE SET NULL,
  enabled_modules JSONB NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE department (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  code VARCHAR(50) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE app_user (
  id BIGSERIAL PRIMARY KEY,
  username VARCHAR(100) UNIQUE NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  password VARCHAR(128) NOT NULL,
  last_login TIMESTAMPTZ,
  is_ministry_staff BOOLEAN NOT NULL DEFAULT false,
  is_superuser BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  organization_id BIGINT REFERENCES organization(id) ON DELETE SET NULL,
  default_department_id BIGINT REFERENCES department(id) ON DELETE SET NULL
);

CREATE TABLE professional_license (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  license_number VARCHAR(100) UNIQUE NOT NULL,
  specialty VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('active', 'suspended', 'expired', 'revoked')),
  expires_at DATE NOT NULL,
  issuing_authority VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE permission_group (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT REFERENCES organization(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  permissions JSONB NOT NULL DEFAULT '{}',
  is_system BOOLEAN NOT NULL DEFAULT false,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE membership (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  extra_permissions JSONB NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE membership_group (
  membership_id BIGINT NOT NULL REFERENCES membership(id) ON DELETE CASCADE,
  permission_group_id BIGINT NOT NULL REFERENCES permission_group(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (membership_id, permission_group_id)
);

CREATE TABLE session (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  active_org_id BIGINT REFERENCES organization(id) ON DELETE SET NULL,
  refresh_token_hash VARCHAR(255) UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE audit_log (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
  organization_id BIGINT REFERENCES organization(id) ON DELETE SET NULL,
  action VARCHAR(20) NOT NULL CHECK (action IN ('CREATE', 'READ', 'UPDATE', 'DELETE', 'LOGIN', 'BTG', 'AI_SUMMARY')),
  resource VARCHAR(100) NOT NULL,
  resource_id VARCHAR(64),
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================
-- 2. Master Patient Index (MPI) & Consent
-- ==========================================================

CREATE TABLE master_patient (
  id BIGSERIAL PRIMARY KEY,
  national_id VARCHAR(50) UNIQUE,
  full_name VARCHAR(255) NOT NULL,
  normalized_name VARCHAR(255) NOT NULL,
  birth_date DATE NOT NULL,
  birth_place VARCHAR(150),
  gender VARCHAR(10) NOT NULL,
  phone VARCHAR(50),
  blood_type VARCHAR(3) NOT NULL DEFAULT '',
  allergies JSONB NOT NULL DEFAULT '[]',
  chronic_conditions JSONB NOT NULL DEFAULT '[]',
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at TIMESTAMPTZ,
  merged_into_id BIGINT REFERENCES master_patient(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE patient (
  id BIGSERIAL PRIMARY KEY,
  master_patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  local_mrn VARCHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(organization_id, local_mrn)
);

CREATE TABLE patient_link (
  id BIGSERIAL PRIMARY KEY,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  local_mrn VARCHAR(64) NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  linked_by_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_patient_link_org_mrn UNIQUE (organization_id, local_mrn)
);

CREATE UNIQUE INDEX uq_patient_link_primary
  ON patient_link(organization_id, patient_id)
  WHERE is_primary = true AND deleted_at IS NULL;

CREATE TABLE match_candidate (
  id BIGSERIAL PRIMARY KEY,
  source_patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  target_patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  similarity_score NUMERIC(5, 4) NOT NULL,
  match_reasons JSONB NOT NULL DEFAULT '[]',
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'rejected')),
  reviewed_by_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_match_candidate_pair UNIQUE (source_patient_id, target_patient_id),
  CONSTRAINT ck_match_candidate_distinct CHECK (source_patient_id <> target_patient_id)
);

CREATE TABLE access_request (
  id BIGSERIAL PRIMARY KEY,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  requested_by_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE consent (
  id BIGSERIAL PRIMARY KEY,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  granted_to_org_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  granted_by_user_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
  scope JSONB NOT NULL DEFAULT '{}',
  status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked', 'expired')),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE emergency_access (
  id BIGSERIAL PRIMARY KEY,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  accessed_by_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  justification_code VARCHAR(50) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE consent_record (
  id BIGSERIAL PRIMARY KEY,
  master_patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  grantor_org_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  grantee_org_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  scope VARCHAR(30) NOT NULL CHECK (scope IN ('all', 'encounters', 'labs', 'prescriptions')),
  granted_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE emergency_access_log (
  id BIGSERIAL PRIMARY KEY,
  master_patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  target_org_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  justification TEXT NOT NULL,
  accessed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================
-- 3. Clinical Records (Encounter, Vitals, Diagnosis, Prescriptions, Lab Orders)
-- ==========================================================

CREATE TABLE encounter (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE RESTRICT,
  department_id BIGINT NOT NULL REFERENCES department(id) ON DELETE CASCADE,
  provider_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE RESTRICT,
  encounter_type VARCHAR(20) NOT NULL CHECK (encounter_type IN ('outpatient', 'emergency', 'inpatient', 'telehealth')),
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
  chief_complaint TEXT NOT NULL DEFAULT '',
  vital_signs JSONB NOT NULL DEFAULT '{}',
  clinical_notes TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE vital_sign (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  encounter_id BIGINT NOT NULL REFERENCES encounter(id) ON DELETE CASCADE,
  recorded_by BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  temperature NUMERIC(4, 1),
  systolic_bp INT,
  diastolic_bp INT,
  heart_rate INT,
  spo2 INT,
  recorded_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE diagnosis (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  encounter_id BIGINT NOT NULL REFERENCES encounter(id) ON DELETE CASCADE,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE RESTRICT,
  icd10_code VARCHAR(20) NOT NULL,
  description VARCHAR(255) NOT NULL,
  diagnosis_type VARCHAR(20) NOT NULL DEFAULT 'primary'
    CHECK (diagnosis_type IN ('primary', 'secondary', 'differential')),
  recorded_by_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE RESTRICT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE prescription (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  encounter_id BIGINT NOT NULL REFERENCES encounter(id) ON DELETE CASCADE,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE RESTRICT,
  prescribed_by_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE RESTRICT,
  medication_name VARCHAR(200) NOT NULL,
  dosage VARCHAR(100) NOT NULL,
  frequency VARCHAR(100) NOT NULL,
  duration_days INT NOT NULL CHECK (duration_days > 0),
  instructions TEXT NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'dispensed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE prescription_item (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  prescription_id BIGINT NOT NULL REFERENCES prescription(id) ON DELETE CASCADE,
  medication_name VARCHAR(200) NOT NULL,
  dosage VARCHAR(100) NOT NULL,
  frequency VARCHAR(100) NOT NULL,
  quantity INT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE lab_order (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  encounter_id BIGINT NOT NULL REFERENCES encounter(id) ON DELETE CASCADE,
  loinc_code VARCHAR(30) NOT NULL,
  test_name VARCHAR(200) NOT NULL,
  result_value TEXT,
  status VARCHAR(20) NOT NULL CHECK (status IN ('ordered', 'completed', 'cancelled')),
  result_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE clinical_order (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  encounter_id BIGINT NOT NULL REFERENCES encounter(id) ON DELETE CASCADE,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE RESTRICT,
  ordered_by_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE RESTRICT,
  order_type VARCHAR(20) NOT NULL CHECK (order_type IN ('lab', 'radiology', 'procedure')),
  loinc_code VARCHAR(30),
  test_name VARCHAR(200) NOT NULL,
  priority VARCHAR(20) NOT NULL DEFAULT 'routine' CHECK (priority IN ('routine', 'urgent', 'stat')),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE lab_result (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  clinical_order_id BIGINT NOT NULL REFERENCES clinical_order(id) ON DELETE RESTRICT,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE RESTRICT,
  performed_by_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE RESTRICT,
  verified_by_id BIGINT REFERENCES app_user(id) ON DELETE RESTRICT,
  loinc_code VARCHAR(30) NOT NULL,
  result_value TEXT NOT NULL,
  unit VARCHAR(50) NOT NULL DEFAULT '',
  reference_range VARCHAR(100) NOT NULL DEFAULT '',
  is_abnormal BOOLEAN NOT NULL DEFAULT false,
  is_critical BOOLEAN NOT NULL DEFAULT false,
  interpretation TEXT NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'preliminary'
    CHECK (status IN ('preliminary', 'final', 'amended')),
  reported_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE medication_dispense (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  prescription_id BIGINT NOT NULL REFERENCES prescription(id) ON DELETE RESTRICT,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE RESTRICT,
  dispensed_by_id BIGINT NOT NULL REFERENCES app_user(id) ON DELETE RESTRICT,
  quantity_dispensed INT NOT NULL CHECK (quantity_dispensed > 0),
  batch_number VARCHAR(100),
  notes TEXT NOT NULL DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'dispensed'
    CHECK (status IN ('dispensed', 'partially_dispensed', 'cancelled')),
  dispensed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================
-- 4. Operations (Pharmacy, Appointments, Billing, Beds)
-- ==========================================================

CREATE TABLE medication_stock (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  drug_name VARCHAR(200) NOT NULL,
  batch_no VARCHAR(80) NOT NULL,
  quantity INT NOT NULL CHECK (quantity >= 0),
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  expiry_date DATE NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE dispense_record (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  prescription_item_id BIGINT NOT NULL REFERENCES prescription_item(id) ON DELETE CASCADE,
  stock_id BIGINT NOT NULL REFERENCES medication_stock(id) ON DELETE CASCADE,
  dispensed_qty INT NOT NULL,
  dispensed_by BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  dispensed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE appointment (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  department_id BIGINT NOT NULL REFERENCES department(id) ON DELETE CASCADE,
  provider_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  queue_number INT NOT NULL CHECK (queue_number > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'checked_in', 'in_progress', 'completed', 'cancelled')),
  reason TEXT NOT NULL DEFAULT '',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE invoice (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  encounter_id BIGINT REFERENCES encounter(id) ON DELETE SET NULL,
  total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE invoice_item (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  invoice_id BIGINT NOT NULL REFERENCES invoice(id) ON DELETE CASCADE,
  service_type VARCHAR(20) NOT NULL CHECK (service_type IN ('encounter', 'lab', 'pharmacy', 'bed')),
  reference_id BIGINT,
  description VARCHAR(255) NOT NULL,
  quantity INT NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  total_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_price >= 0),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE payment (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  invoice_id BIGINT NOT NULL REFERENCES invoice(id) ON DELETE CASCADE,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  method VARCHAR(20) NOT NULL CHECK (method IN ('cash', 'card', 'transfer')),
  received_by BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE ward (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id BIGINT NOT NULL REFERENCES department(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  floor VARCHAR(30),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE bed (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  ward_id BIGINT NOT NULL REFERENCES ward(id) ON DELETE CASCADE,
  bed_code VARCHAR(30) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('available', 'occupied', 'maintenance')),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE bed_admission (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  bed_id BIGINT NOT NULL REFERENCES bed(id) ON DELETE CASCADE,
  patient_id BIGINT NOT NULL REFERENCES master_patient(id) ON DELETE CASCADE,
  encounter_id BIGINT NOT NULL REFERENCES encounter(id) ON DELETE CASCADE,
  admitted_at TIMESTAMPTZ NOT NULL,
  discharged_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================
-- Indexes for Query Performance
-- ==========================================================

CREATE INDEX idx_department_organization ON department(organization_id);
CREATE INDEX idx_app_user_email ON app_user(email);
CREATE INDEX idx_app_user_username ON app_user(username);
CREATE INDEX idx_professional_license_user ON professional_license(user_id);
CREATE INDEX idx_permission_group_organization ON permission_group(organization_id);
CREATE INDEX idx_membership_user ON membership(user_id);
CREATE INDEX idx_membership_organization ON membership(organization_id);
CREATE INDEX idx_membership_active ON membership(user_id, organization_id, is_active) WHERE is_active = true AND deleted_at IS NULL;
CREATE INDEX idx_session_user ON session(user_id);
CREATE INDEX idx_session_active ON session(user_id, expires_at) WHERE revoked_at IS NULL;
CREATE INDEX idx_audit_log_organization ON audit_log(organization_id);
CREATE INDEX idx_audit_log_user ON audit_log(user_id);
CREATE INDEX idx_audit_log_created_at ON audit_log(created_at DESC);
CREATE INDEX idx_master_patient_normalized_name ON master_patient(normalized_name);
CREATE INDEX idx_master_patient_national_id ON master_patient(national_id);
CREATE INDEX idx_patient_organization ON patient(organization_id);
CREATE INDEX idx_patient_master ON patient(master_patient_id);
CREATE INDEX idx_patient_mrn ON patient(organization_id, local_mrn);
CREATE INDEX idx_consent_record_master_patient ON consent_record(master_patient_id);
CREATE INDEX idx_consent_record_orgs ON consent_record(grantor_org_id, grantee_org_id);
CREATE INDEX idx_emergency_access_log_patient ON emergency_access_log(master_patient_id);
CREATE INDEX idx_encounter_organization ON encounter(organization_id);
CREATE INDEX idx_encounter_patient ON encounter(patient_id);
CREATE INDEX idx_encounter_department ON encounter(department_id);
CREATE INDEX idx_encounter_provider ON encounter(provider_id);
CREATE INDEX idx_vital_sign_encounter ON vital_sign(encounter_id);
CREATE INDEX idx_diagnosis_encounter ON diagnosis(encounter_id);
CREATE INDEX idx_diagnosis_patient ON diagnosis(patient_id);
CREATE INDEX idx_diagnosis_icd10 ON diagnosis(icd10_code);
CREATE INDEX idx_prescription_encounter ON prescription(encounter_id);
CREATE INDEX idx_prescription_organization ON prescription(organization_id);
CREATE INDEX idx_prescription_patient ON prescription(patient_id);
CREATE INDEX idx_prescription_item_prescription ON prescription_item(prescription_id);
CREATE INDEX idx_lab_order_encounter ON lab_order(encounter_id);
CREATE INDEX idx_lab_order_loinc ON lab_order(loinc_code);
CREATE INDEX idx_clinical_order_organization ON clinical_order(organization_id);
CREATE INDEX idx_clinical_order_patient ON clinical_order(patient_id);
CREATE INDEX idx_clinical_order_encounter ON clinical_order(encounter_id);
CREATE INDEX idx_clinical_order_loinc ON clinical_order(loinc_code);
CREATE INDEX idx_lab_result_org_patient ON lab_result(organization_id, patient_id);
CREATE INDEX idx_lab_result_order ON lab_result(clinical_order_id);
CREATE INDEX idx_lab_result_loinc ON lab_result(loinc_code);
CREATE INDEX idx_lab_result_status ON lab_result(status);
CREATE INDEX idx_medication_dispense_org_patient ON medication_dispense(organization_id, patient_id);
CREATE INDEX idx_medication_dispense_prescription ON medication_dispense(prescription_id);
CREATE INDEX idx_medication_dispense_status ON medication_dispense(status);
CREATE INDEX idx_stock_org_medication ON medication_stock(organization_id, drug_name);
CREATE INDEX idx_stock_org_batch ON medication_stock(organization_id, batch_no);
CREATE INDEX idx_dispense_record_organization ON dispense_record(organization_id);
CREATE INDEX idx_appt_org_dept_date ON appointment(organization_id, department_id, scheduled_at);
CREATE INDEX idx_appt_org_status ON appointment(organization_id, status);
CREATE INDEX idx_invoice_org_patient ON invoice(organization_id, patient_id);
CREATE INDEX idx_invoice_org_status ON invoice(organization_id, status);
CREATE INDEX idx_invoice_item_org_invoice ON invoice_item(organization_id, invoice_id);
CREATE INDEX idx_payment_org_invoice ON payment(organization_id, invoice_id);
CREATE INDEX idx_ward_organization ON ward(organization_id);
CREATE INDEX idx_bed_organization ON bed(organization_id);
CREATE INDEX idx_bed_ward ON bed(ward_id);
CREATE INDEX idx_bed_adm_org_patient ON bed_admission(organization_id, patient_id);
CREATE INDEX idx_bed_admission_bed ON bed_admission(bed_id);
CREATE UNIQUE INDEX uq_bed_admission_active_bed
  ON bed_admission(bed_id) WHERE discharged_at IS NULL;

-- ==========================================================
-- Row Level Security (RLS) with Multi-Tenancy
-- ==========================================================

-- Enable RLS on all tenant-scoped tables
ALTER TABLE organization ENABLE ROW LEVEL SECURITY;
ALTER TABLE department ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient ENABLE ROW LEVEL SECURITY;
ALTER TABLE encounter ENABLE ROW LEVEL SECURITY;
ALTER TABLE vital_sign ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagnosis ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescription ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_result ENABLE ROW LEVEL SECURITY;
ALTER TABLE medication_dispense ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescription_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE medication_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE dispense_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointment ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment ENABLE ROW LEVEL SECURITY;
ALTER TABLE ward ENABLE ROW LEVEL SECURITY;
ALTER TABLE bed ENABLE ROW LEVEL SECURITY;
ALTER TABLE bed_admission ENABLE ROW LEVEL SECURITY;
-- MPI tables
ALTER TABLE patient_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE emergency_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE emergency_access_log ENABLE ROW LEVEL SECURITY;
-- RBAC tables
ALTER TABLE membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_group ENABLE ROW LEVEL SECURITY;
ALTER TABLE permission_group ENABLE ROW LEVEL SECURITY;

-- Force RLS to prevent privilege escalation
ALTER TABLE organization FORCE ROW LEVEL SECURITY;
ALTER TABLE department FORCE ROW LEVEL SECURITY;
ALTER TABLE patient FORCE ROW LEVEL SECURITY;
ALTER TABLE encounter FORCE ROW LEVEL SECURITY;
ALTER TABLE vital_sign FORCE ROW LEVEL SECURITY;
ALTER TABLE diagnosis FORCE ROW LEVEL SECURITY;
ALTER TABLE prescription FORCE ROW LEVEL SECURITY;
ALTER TABLE clinical_order FORCE ROW LEVEL SECURITY;
ALTER TABLE lab_result FORCE ROW LEVEL SECURITY;
ALTER TABLE medication_dispense FORCE ROW LEVEL SECURITY;
ALTER TABLE prescription_item FORCE ROW LEVEL SECURITY;
ALTER TABLE lab_order FORCE ROW LEVEL SECURITY;
ALTER TABLE medication_stock FORCE ROW LEVEL SECURITY;
ALTER TABLE dispense_record FORCE ROW LEVEL SECURITY;
ALTER TABLE appointment FORCE ROW LEVEL SECURITY;
ALTER TABLE invoice FORCE ROW LEVEL SECURITY;
ALTER TABLE invoice_item FORCE ROW LEVEL SECURITY;
ALTER TABLE payment FORCE ROW LEVEL SECURITY;
ALTER TABLE ward FORCE ROW LEVEL SECURITY;
ALTER TABLE bed FORCE ROW LEVEL SECURITY;
ALTER TABLE bed_admission FORCE ROW LEVEL SECURITY;
-- MPI tables
ALTER TABLE patient_link FORCE ROW LEVEL SECURITY;
ALTER TABLE access_request FORCE ROW LEVEL SECURITY;
ALTER TABLE consent FORCE ROW LEVEL SECURITY;
ALTER TABLE emergency_access FORCE ROW LEVEL SECURITY;
ALTER TABLE consent_record FORCE ROW LEVEL SECURITY;
ALTER TABLE emergency_access_log FORCE ROW LEVEL SECURITY;
-- RBAC tables
ALTER TABLE membership FORCE ROW LEVEL SECURITY;
ALTER TABLE membership_group FORCE ROW LEVEL SECURITY;
ALTER TABLE permission_group FORCE ROW LEVEL SECURITY;

-- RLS Policies: SELECT, INSERT, UPDATE by organization_id
CREATE POLICY policy_organization_select ON organization FOR SELECT
  USING (id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_organization_context_select ON organization FOR SELECT
  USING (
    id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR EXISTS (
      SELECT 1 FROM app_user
      WHERE app_user.id =
        (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND app_user.is_ministry_staff = true
        AND app_user.is_active = true
        AND app_user.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM membership
      WHERE membership.organization_id = organization.id
        AND membership.user_id =
          (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND membership.is_active = true
        AND membership.deleted_at IS NULL
    )
  );

CREATE POLICY policy_organization_ministry_insert ON organization FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM app_user
      WHERE app_user.id =
        (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND app_user.is_ministry_staff = true
        AND app_user.is_active = true
        AND app_user.deleted_at IS NULL
    )
  );

CREATE POLICY policy_organization_ministry_update ON organization FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM app_user
      WHERE app_user.id =
        (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND app_user.is_ministry_staff = true
        AND app_user.is_active = true
        AND app_user.deleted_at IS NULL
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM app_user
      WHERE app_user.id =
        (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND app_user.is_ministry_staff = true
        AND app_user.is_active = true
        AND app_user.deleted_at IS NULL
    )
  );

CREATE POLICY policy_organization_admin_insert ON organization FOR INSERT
  WITH CHECK (
    parent_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    AND EXISTS (
      SELECT 1
      FROM membership
      WHERE membership.organization_id =
        (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND membership.user_id =
          (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND membership.is_active = true
        AND membership.deleted_at IS NULL
        AND (
          COALESCE(membership.extra_permissions->>'organizations.manage', 'false') = 'true'
          OR EXISTS (
            SELECT 1
            FROM membership_group
            JOIN permission_group ON permission_group.id = membership_group.permission_group_id
            WHERE membership_group.membership_id = membership.id
              AND permission_group.deleted_at IS NULL
              AND COALESCE(permission_group.permissions->>'organizations.manage', 'false') = 'true'
          )
        )
    )
  );

CREATE POLICY policy_organization_admin_update ON organization FOR UPDATE
  USING (
    id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    AND EXISTS (
      SELECT 1
      FROM membership
      WHERE membership.organization_id =
        (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND membership.user_id =
          (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND membership.is_active = true
        AND membership.deleted_at IS NULL
        AND (
          COALESCE(membership.extra_permissions->>'organizations.manage', 'false') = 'true'
          OR EXISTS (
            SELECT 1
            FROM membership_group
            JOIN permission_group ON permission_group.id = membership_group.permission_group_id
            WHERE membership_group.membership_id = membership.id
              AND permission_group.deleted_at IS NULL
              AND COALESCE(permission_group.permissions->>'organizations.manage', 'false') = 'true'
          )
        )
    )
  )
  WITH CHECK (
    id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    AND EXISTS (
      SELECT 1
      FROM membership
      WHERE membership.organization_id =
        (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND membership.user_id =
          (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND membership.is_active = true
        AND membership.deleted_at IS NULL
        AND (
          COALESCE(membership.extra_permissions->>'organizations.manage', 'false') = 'true'
          OR EXISTS (
            SELECT 1
            FROM membership_group
            JOIN permission_group ON permission_group.id = membership_group.permission_group_id
            WHERE membership_group.membership_id = membership.id
              AND permission_group.deleted_at IS NULL
              AND COALESCE(permission_group.permissions->>'organizations.manage', 'false') = 'true'
          )
        )
    )
  );

CREATE POLICY policy_department_select ON department FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_department_insert ON department FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_department_update ON department FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_department_ministry_select ON department FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM app_user
      WHERE app_user.id =
        (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND app_user.is_ministry_staff = true
        AND app_user.is_active = true
        AND app_user.deleted_at IS NULL
    )
  );

CREATE POLICY policy_department_ministry_insert ON department FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM app_user
      WHERE app_user.id =
        (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND app_user.is_ministry_staff = true
        AND app_user.is_active = true
        AND app_user.deleted_at IS NULL
    )
  );

CREATE POLICY policy_department_ministry_update ON department FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM app_user
      WHERE app_user.id =
        (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND app_user.is_ministry_staff = true
        AND app_user.is_active = true
        AND app_user.deleted_at IS NULL
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM app_user
      WHERE app_user.id =
        (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND app_user.is_ministry_staff = true
        AND app_user.is_active = true
        AND app_user.deleted_at IS NULL
    )
  );

CREATE POLICY policy_department_admin_insert ON department FOR INSERT
  WITH CHECK (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    AND EXISTS (
      SELECT 1 FROM membership
      WHERE membership.organization_id =
        (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND membership.user_id =
          (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND membership.is_active = true
        AND membership.deleted_at IS NULL
        AND (
          COALESCE(membership.extra_permissions->>'departments.manage', 'false') = 'true'
          OR EXISTS (
            SELECT 1
            FROM membership_group
            JOIN permission_group ON permission_group.id = membership_group.permission_group_id
            WHERE membership_group.membership_id = membership.id
              AND permission_group.deleted_at IS NULL
              AND COALESCE(permission_group.permissions->>'departments.manage', 'false') = 'true'
          )
        )
    )
  );

CREATE POLICY policy_department_admin_update ON department FOR UPDATE
  USING (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    AND EXISTS (
      SELECT 1 FROM membership
      WHERE membership.organization_id =
        (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND membership.user_id =
          (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND membership.is_active = true
        AND membership.deleted_at IS NULL
        AND (
          COALESCE(membership.extra_permissions->>'departments.manage', 'false') = 'true'
          OR EXISTS (
            SELECT 1
            FROM membership_group
            JOIN permission_group ON permission_group.id = membership_group.permission_group_id
            WHERE membership_group.membership_id = membership.id
              AND permission_group.deleted_at IS NULL
              AND COALESCE(permission_group.permissions->>'departments.manage', 'false') = 'true'
          )
        )
    )
  )
  WITH CHECK (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    AND EXISTS (
      SELECT 1 FROM membership
      WHERE membership.organization_id =
        (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND membership.user_id =
          (SELECT COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint, -1))
        AND membership.is_active = true
        AND membership.deleted_at IS NULL
        AND (
          COALESCE(membership.extra_permissions->>'departments.manage', 'false') = 'true'
          OR EXISTS (
            SELECT 1
            FROM membership_group
            JOIN permission_group ON permission_group.id = membership_group.permission_group_id
            WHERE membership_group.membership_id = membership.id
              AND permission_group.deleted_at IS NULL
              AND COALESCE(permission_group.permissions->>'departments.manage', 'false') = 'true'
          )
        )
    )
  );

CREATE POLICY policy_patient_select ON patient FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_patient_insert ON patient FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_patient_update ON patient FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_encounter_select ON encounter FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_encounter_patient_access ON encounter FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = encounter.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM consent
      WHERE consent.patient_id = encounter.patient_id
        AND consent.granted_to_org_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND consent.status = 'active'
        AND consent.revoked_at IS NULL
        AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
        AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'encounters' = 'true'::jsonb)
    )
    OR EXISTS (
      SELECT 1 FROM emergency_access
      WHERE emergency_access.patient_id = encounter.patient_id
        AND emergency_access.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND emergency_access.revoked_at IS NULL
        AND emergency_access.expires_at > CURRENT_TIMESTAMP
    )
  );

CREATE POLICY policy_encounter_insert ON encounter FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_encounter_update ON encounter FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_vital_sign_select ON vital_sign FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_vital_sign_insert ON vital_sign FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_vital_sign_update ON vital_sign FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_diagnosis_select ON diagnosis FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_diagnosis_patient_access ON diagnosis FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = diagnosis.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM consent
      WHERE consent.patient_id = diagnosis.patient_id
        AND consent.granted_to_org_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND consent.status = 'active'
        AND consent.revoked_at IS NULL
        AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
        AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'diagnoses' = 'true'::jsonb)
    )
    OR EXISTS (
      SELECT 1 FROM emergency_access
      WHERE emergency_access.patient_id = diagnosis.patient_id
        AND emergency_access.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND emergency_access.revoked_at IS NULL
        AND emergency_access.expires_at > CURRENT_TIMESTAMP
    )
  );

CREATE POLICY policy_diagnosis_insert ON diagnosis FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_diagnosis_update ON diagnosis FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_prescription_select ON prescription FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_prescription_patient_access ON prescription FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = prescription.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM consent
      WHERE consent.patient_id = prescription.patient_id
        AND consent.granted_to_org_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND consent.status = 'active'
        AND consent.revoked_at IS NULL
        AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
        AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'prescriptions' = 'true'::jsonb)
    )
    OR EXISTS (
      SELECT 1 FROM emergency_access
      WHERE emergency_access.patient_id = prescription.patient_id
        AND emergency_access.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND emergency_access.revoked_at IS NULL
        AND emergency_access.expires_at > CURRENT_TIMESTAMP
    )
  );

CREATE POLICY policy_prescription_insert ON prescription FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_prescription_update ON prescription FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_prescription_item_select ON prescription_item FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_prescription_item_insert ON prescription_item FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_prescription_item_update ON prescription_item FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_lab_order_select ON lab_order FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_lab_order_insert ON lab_order FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_lab_order_update ON lab_order FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_clinical_order_select ON clinical_order FOR SELECT
  USING (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = clinical_order.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM consent
      WHERE consent.patient_id = clinical_order.patient_id
        AND consent.granted_to_org_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND consent.status = 'active'
        AND consent.revoked_at IS NULL
        AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
        AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'clinical_orders' = 'true'::jsonb)
    )
    OR EXISTS (
      SELECT 1 FROM emergency_access
      WHERE emergency_access.patient_id = clinical_order.patient_id
        AND emergency_access.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND emergency_access.revoked_at IS NULL
        AND emergency_access.expires_at > CURRENT_TIMESTAMP
    )
  );
CREATE POLICY policy_clinical_order_insert ON clinical_order FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));
CREATE POLICY policy_clinical_order_update ON clinical_order FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));
CREATE POLICY policy_clinical_order_delete ON clinical_order FOR DELETE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_clinical_order_lab_result_select ON clinical_order FOR SELECT
  USING (
    order_type = 'lab'
    AND (
      EXISTS (
        SELECT 1 FROM patient_link
        WHERE patient_link.patient_id = clinical_order.patient_id
          AND patient_link.organization_id =
            (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
          AND patient_link.deleted_at IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM consent
        WHERE consent.patient_id = clinical_order.patient_id
          AND consent.granted_to_org_id =
            (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
          AND consent.status = 'active'
          AND consent.revoked_at IS NULL
          AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
          AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'lab_results' = 'true'::jsonb)
      )
      OR EXISTS (
        SELECT 1 FROM emergency_access
        WHERE emergency_access.patient_id = clinical_order.patient_id
          AND emergency_access.organization_id =
            (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
          AND emergency_access.revoked_at IS NULL
          AND emergency_access.expires_at > CURRENT_TIMESTAMP
      )
    )
  );

CREATE POLICY policy_external_lab_order_update ON clinical_order FOR UPDATE
  USING (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR (
      order_type = 'lab'
      AND (
        EXISTS (
          SELECT 1 FROM patient_link
          WHERE patient_link.patient_id = clinical_order.patient_id
            AND patient_link.organization_id =
              (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
            AND patient_link.deleted_at IS NULL
        )
        OR EXISTS (
          SELECT 1 FROM consent
          WHERE consent.patient_id = clinical_order.patient_id
            AND consent.granted_to_org_id =
              (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
            AND consent.status = 'active'
            AND consent.revoked_at IS NULL
            AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
            AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'lab_results' = 'true'::jsonb)
        )
        OR EXISTS (
          SELECT 1 FROM emergency_access
          WHERE emergency_access.patient_id = clinical_order.patient_id
            AND emergency_access.organization_id =
              (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
            AND emergency_access.revoked_at IS NULL
            AND emergency_access.expires_at > CURRENT_TIMESTAMP
        )
      )
    )
  )
  WITH CHECK (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR (
      order_type = 'lab'
      AND (
        EXISTS (
          SELECT 1 FROM patient_link
          WHERE patient_link.patient_id = clinical_order.patient_id
            AND patient_link.organization_id =
              (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
            AND patient_link.deleted_at IS NULL
        )
        OR EXISTS (
          SELECT 1 FROM consent
          WHERE consent.patient_id = clinical_order.patient_id
            AND consent.granted_to_org_id =
              (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
            AND consent.status = 'active'
            AND consent.revoked_at IS NULL
            AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
            AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'lab_results' = 'true'::jsonb)
        )
        OR EXISTS (
          SELECT 1 FROM emergency_access
          WHERE emergency_access.patient_id = clinical_order.patient_id
            AND emergency_access.organization_id =
              (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
            AND emergency_access.revoked_at IS NULL
            AND emergency_access.expires_at > CURRENT_TIMESTAMP
        )
      )
    )
  );

CREATE FUNCTION guard_external_lab_order_status() RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  tenant_id BIGINT := COALESCE(
    NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
    -1
  );
BEGIN
  IF OLD.organization_id <> tenant_id THEN
    IF NEW.status NOT IN ('in_progress', 'completed')
       OR (to_jsonb(NEW) - 'status' - 'updated_at')
          IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at') THEN
      RAISE EXCEPTION 'External lab fulfillment may only update order status';
    END IF;
    IF NOT (
      EXISTS (
        SELECT 1 FROM patient_link
        WHERE patient_link.patient_id = OLD.patient_id
          AND patient_link.organization_id = tenant_id
          AND patient_link.deleted_at IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM consent
        WHERE consent.patient_id = OLD.patient_id
          AND consent.granted_to_org_id = tenant_id
          AND consent.status = 'active'
          AND consent.revoked_at IS NULL
          AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
          AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'lab_results' = 'true'::jsonb)
      )
      OR EXISTS (
        SELECT 1 FROM emergency_access
        WHERE emergency_access.patient_id = OLD.patient_id
          AND emergency_access.organization_id = tenant_id
          AND emergency_access.revoked_at IS NULL
          AND emergency_access.expires_at > CURRENT_TIMESTAMP
      )
    ) THEN
      RAISE EXCEPTION 'Active patient authorization is required for lab fulfillment';
    END IF;
    IF NEW.status = 'in_progress' AND NOT EXISTS (
      SELECT 1 FROM lab_result
      WHERE clinical_order_id = OLD.id
        AND organization_id = tenant_id
        AND deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'An active lab result is required to progress this order';
    END IF;
    IF NEW.status = 'completed' AND (
      NOT EXISTS (
        SELECT 1 FROM lab_result
        WHERE clinical_order_id = OLD.id
          AND organization_id = tenant_id
          AND deleted_at IS NULL
          AND status IN ('final', 'amended')
      )
      OR EXISTS (
        SELECT 1 FROM lab_result
        WHERE clinical_order_id = OLD.id
          AND deleted_at IS NULL
          AND status = 'preliminary'
      )
    ) THEN
      RAISE EXCEPTION 'Final lab results are required to complete this order';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER trigger_guard_external_lab_order_status
  BEFORE UPDATE ON clinical_order
  FOR EACH ROW EXECUTE FUNCTION guard_external_lab_order_status();

CREATE POLICY policy_lab_result_select ON lab_result FOR SELECT
  USING (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = lab_result.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM consent
      WHERE consent.patient_id = lab_result.patient_id
        AND consent.granted_to_org_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND consent.status = 'active'
        AND consent.revoked_at IS NULL
        AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
        AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'lab_results' = 'true'::jsonb)
    )
    OR EXISTS (
      SELECT 1 FROM emergency_access
      WHERE emergency_access.patient_id = lab_result.patient_id
        AND emergency_access.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND emergency_access.revoked_at IS NULL
        AND emergency_access.expires_at > CURRENT_TIMESTAMP
    )
  );
CREATE POLICY policy_lab_result_insert ON lab_result FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));
CREATE POLICY policy_lab_result_update ON lab_result FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));
CREATE POLICY policy_lab_result_delete ON lab_result FOR DELETE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_medication_dispense_select ON medication_dispense FOR SELECT
  USING (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = medication_dispense.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM consent
      WHERE consent.patient_id = medication_dispense.patient_id
        AND consent.granted_to_org_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND consent.status = 'active'
        AND consent.revoked_at IS NULL
        AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
        AND (
          consent.scope->'all' = 'true'::jsonb
          OR consent.scope->'prescriptions' = 'true'::jsonb
          OR consent.scope->'medication_dispenses' = 'true'::jsonb
        )
    )
    OR EXISTS (
      SELECT 1 FROM emergency_access
      WHERE emergency_access.patient_id = medication_dispense.patient_id
        AND emergency_access.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND emergency_access.revoked_at IS NULL
        AND emergency_access.expires_at > CURRENT_TIMESTAMP
    )
  );
CREATE POLICY policy_medication_dispense_insert ON medication_dispense FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));
CREATE POLICY policy_medication_dispense_update ON medication_dispense FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));
CREATE POLICY policy_medication_dispense_delete ON medication_dispense FOR DELETE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_external_pharmacy_prescription_update ON prescription FOR UPDATE
  USING (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = prescription.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM consent
      WHERE consent.patient_id = prescription.patient_id
        AND consent.granted_to_org_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND consent.status = 'active'
        AND consent.revoked_at IS NULL
        AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
        AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'prescriptions' = 'true'::jsonb)
    )
    OR EXISTS (
      SELECT 1 FROM emergency_access
      WHERE emergency_access.patient_id = prescription.patient_id
        AND emergency_access.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND emergency_access.revoked_at IS NULL
        AND emergency_access.expires_at > CURRENT_TIMESTAMP
    )
  )
  WITH CHECK (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = prescription.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM consent
      WHERE consent.patient_id = prescription.patient_id
        AND consent.granted_to_org_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND consent.status = 'active'
        AND consent.revoked_at IS NULL
        AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
        AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'prescriptions' = 'true'::jsonb)
    )
    OR EXISTS (
      SELECT 1 FROM emergency_access
      WHERE emergency_access.patient_id = prescription.patient_id
        AND emergency_access.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND emergency_access.revoked_at IS NULL
        AND emergency_access.expires_at > CURRENT_TIMESTAMP
    )
  );
CREATE FUNCTION guard_external_prescription_dispense() RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  tenant_id BIGINT := COALESCE(
    NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
    -1
  );
BEGIN
  IF OLD.organization_id <> tenant_id THEN
    IF NEW.status <> 'dispensed'
       OR (to_jsonb(NEW) - 'status' - 'updated_at')
          IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at') THEN
      RAISE EXCEPTION 'External pharmacy fulfillment may only mark a prescription dispensed';
    END IF;
    IF NOT (
      EXISTS (
        SELECT 1 FROM patient_link
        WHERE patient_link.patient_id = OLD.patient_id
          AND patient_link.organization_id = tenant_id
          AND patient_link.deleted_at IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM consent
        WHERE consent.patient_id = OLD.patient_id
          AND consent.granted_to_org_id = tenant_id
          AND consent.status = 'active'
          AND consent.revoked_at IS NULL
          AND (consent.expires_at IS NULL OR consent.expires_at > CURRENT_TIMESTAMP)
          AND (consent.scope->'all' = 'true'::jsonb OR consent.scope->'prescriptions' = 'true'::jsonb)
      )
      OR EXISTS (
        SELECT 1 FROM emergency_access
        WHERE emergency_access.patient_id = OLD.patient_id
          AND emergency_access.organization_id = tenant_id
          AND emergency_access.revoked_at IS NULL
          AND emergency_access.expires_at > CURRENT_TIMESTAMP
      )
    ) THEN
      RAISE EXCEPTION 'Active patient authorization is required for pharmacy fulfillment';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM medication_dispense
      WHERE prescription_id = OLD.id
        AND organization_id = tenant_id
        AND status = 'dispensed'
        AND deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'A completed dispense record is required to fulfill this prescription';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER trigger_guard_external_prescription_dispense
  BEFORE UPDATE ON prescription
  FOR EACH ROW EXECUTE FUNCTION guard_external_prescription_dispense();

CREATE POLICY policy_dispense_record_select ON dispense_record FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_dispense_record_insert ON dispense_record FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_dispense_record_update ON dispense_record FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_operations_medication_stock_tenant ON medication_stock FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_operations_appointment_tenant ON appointment FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_operations_invoice_tenant ON invoice FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_operations_invoice_item_tenant ON invoice_item FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_operations_payment_tenant ON payment FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_operations_ward_tenant ON ward FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_operations_bed_tenant ON bed FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_operations_bed_admission_tenant ON bed_admission FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

-- MPI Tables RLS Policies
CREATE POLICY policy_patient_link_tenant ON patient_link FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_access_request_tenant ON access_request FOR ALL
  USING (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = access_request.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
  )
  WITH CHECK (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR EXISTS (
      SELECT 1 FROM patient_link
      WHERE patient_link.patient_id = access_request.patient_id
        AND patient_link.organization_id =
          (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
        AND patient_link.deleted_at IS NULL
    )
  );

CREATE POLICY policy_consent_tenant ON consent FOR ALL
  USING (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR granted_to_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
  )
  WITH CHECK (
    organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
    OR granted_to_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
  );

CREATE POLICY policy_emergency_access_tenant ON emergency_access FOR ALL
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_consent_record_select ON consent_record FOR SELECT
  USING (grantor_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
      OR grantee_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_consent_record_insert ON consent_record FOR INSERT
  WITH CHECK (grantor_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
      OR grantee_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_consent_record_update ON consent_record FOR UPDATE
  USING (grantor_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
      OR grantee_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (grantor_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
      OR grantee_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_emergency_access_log_select ON emergency_access_log FOR SELECT
  USING (target_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_emergency_access_log_insert ON emergency_access_log FOR INSERT
  WITH CHECK (target_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_emergency_access_log_update ON emergency_access_log FOR UPDATE
  USING (target_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (target_org_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

-- RBAC Tables RLS Policies
CREATE POLICY policy_membership_select ON membership FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

-- Allow authenticated users to discover their own active organization memberships.
CREATE POLICY policy_membership_self_select ON membership FOR SELECT
  USING (
    user_id = (
      SELECT COALESCE(
        NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint,
        -1
      )
    )
  );

CREATE POLICY policy_membership_insert ON membership FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_membership_update ON membership FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)))
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)));

CREATE POLICY policy_membership_group_select ON membership_group FOR SELECT
  USING (membership_id IN (SELECT id FROM membership WHERE organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))));

CREATE POLICY policy_membership_group_insert ON membership_group FOR INSERT
  WITH CHECK (membership_id IN (SELECT id FROM membership WHERE organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))));

CREATE POLICY policy_membership_group_update ON membership_group FOR UPDATE
  USING (membership_id IN (SELECT id FROM membership WHERE organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))))
  WITH CHECK (membership_id IN (SELECT id FROM membership WHERE organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))));

CREATE POLICY policy_permission_group_select ON permission_group FOR SELECT
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
      OR organization_id IS NULL);

CREATE POLICY policy_permission_group_insert ON permission_group FOR INSERT
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
      OR organization_id IS NULL);

CREATE POLICY policy_permission_group_update ON permission_group FOR UPDATE
  USING (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
      OR organization_id IS NULL)
  WITH CHECK (organization_id = (SELECT COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1))
      OR organization_id IS NULL);

-- ==========================================================
-- Audit Log Protection: Revoke UPDATE & DELETE from vytrexa_app
-- ==========================================================

GRANT SELECT, INSERT ON audit_log TO vytrexa_app;
REVOKE UPDATE, DELETE ON audit_log FROM vytrexa_app;

-- ==========================================================
-- Grant Read-Only Access to Tables for vytrexa_app (baseline)
-- ==========================================================

GRANT USAGE ON SCHEMA public TO vytrexa_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO vytrexa_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO vytrexa_app;

-- Grant INSERT, UPDATE, DELETE on all tables except audit_log
GRANT INSERT, UPDATE, DELETE ON organization TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON department TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON app_user TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON professional_license TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON permission_group TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON membership TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON membership_group TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON session TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON master_patient TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON patient TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON patient_link TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON match_candidate TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON access_request TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON consent TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON emergency_access TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON consent_record TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON emergency_access_log TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON encounter TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON vital_sign TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON diagnosis TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON prescription TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON prescription_item TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON lab_order TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON clinical_order TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON lab_result TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON medication_dispense TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON medication_stock TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON dispense_record TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON appointment TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON invoice TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON invoice_item TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON payment TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON ward TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON bed TO vytrexa_app;
GRANT INSERT, UPDATE, DELETE ON bed_admission TO vytrexa_app;

-- Grant INSERT-only on audit_log (UPDATE and DELETE already revoked above)
GRANT INSERT ON audit_log TO vytrexa_app;
