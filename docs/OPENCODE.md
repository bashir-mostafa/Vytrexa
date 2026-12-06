# Vytrexa — OpenCode Master Execution Plan

## 1. Project Overview & Tech Stack
- **Project:** **Vytrexa** — Multi-Tenant Healthcare Facility Management Platform (Graduation Project).
- **Backend:** Python 3.11+, Django 5+, Django REST Framework (DRF), `djangorestframework-simplejwt`, `pytest`, `pytest-django`.
- **Database:** PostgreSQL 16+ with dual-layer tenant isolation (`TenantManager` in Django ORM + `FORCE ROW LEVEL SECURITY` in PostgreSQL).
- **Frontend:** React 18+, TypeScript, Tailwind CSS (full RTL Arabic support, responsive web SPA for desktop, tablet, and mobile—no Electron, no React Native).
- **Local AI:** Isolated local **Ollama** HTTP API (`http://localhost:11434/api/generate`) for clinical note summarization and administrative analytics.

---

## 2. Strict Architectural & Security Invariants (MUST NEVER BE VIOLATED)
1. **Strict Multi-Tenancy (`RLS` + `TenantManager`):**
   - Every tenant-scoped table MUST include `organization_id` (`FK -> organization.id`) and inherit from `TenantModel` using `TenantManager`.
   - PostgreSQL `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` MUST be active on all tenant tables, filtering by `current_setting('app.current_tenant_id', true)::bigint`.
   - Middleware MUST wrap requests in a transaction and set transaction-scoped variables via `SET LOCAL` (`app.current_tenant_id`, `app.current_user_id`, `app.is_ministry_staff`).
   - The runtime PostgreSQL application user MUST **not** be `SUPERUSER` and MUST **not** have `BYPASSRLS`.
2. **Modular Architecture & Request-Level Enforcement:**
   - Each `organization` defines active modules in `enabled_modules` (`jsonb`).
   - Both API permissions (`IsModuleEnabled`) and Frontend navigation MUST block access to disabled modules for the active organization.
3. **Hierarchical Organizations:**
   - `organization` supports `hq | hospital | clinic | lab | pharmacy` with self-referencing `parent_id`.
4. **Hybrid RBAC & Dual-Identity Support:**
   - A single `app_user` can hold multiple `membership` records across organizations and switch context via `/api/auth/switch-org/` (issuing a Context-Aware JWT with `org_id`).
   - Effective permissions in the active org = union of assigned `permission_group.permissions` (`membership_group`) + per-membership `membership.extra_permissions`.
   - `app_user` (staff account) is strictly decoupled from `master_patient` / `patient` (patient records), allowing a doctor/staff member to also exist as a patient without conflating identities. Self-record access must be audited or restricted.
5. **Master Patient Index (MPI), Consent & Break-the-Glass:**
   - `master_patient` holds demographic identity (`normalized_name`, `merged_into_id`), isolated from facility-specific clinical records in `patient` (`local_mrn`).
   - Cross-facility clinical sharing requires an active, unexpired `consent_record` matching the requested `scope`, OR an emergency `Break-the-Glass` request with mandatory `justification` logged in `emergency_access_log`.
6. **Medical Standards & Dynamic Billing:**
   - Diagnoses use `ICD-10` (`diagnosis.icd10_code`); lab orders use `LOINC` (`lab_order.loinc_code`).
   - Billing uses itemized `invoice_item` rows (`encounter | lab | pharmacy | bed`) linked to `invoice` and `payment`.
7. **Soft Delete & Append-Only Audit Log:**
   - Operational, clinical, and financial tables use `deleted_at` (`timestamptz`) instead of physical deletion.
   - `audit_log` is strictly append-only: revoke `UPDATE` and `DELETE` on `audit_log` from the application DB role.
8. **Ministry Portal Isolation:**
   - Ministry endpoints (`is_ministry_staff`) return facility registries, `professional_license` statuses, and **aggregated statistics only** (with small-cell suppression). They MUST NEVER expose individual patient clinical records.
9. **Local AI Guardrails:**
   - Ollama summarization runs strictly locally, checks user permissions, logs `AI_SUMMARY` in `audit_log`, and always appends an advisory-only clinical disclaimer.

---

## 3. Execution Rules for OpenCode
- **One Phase Per Session:** Implement ONLY the requested phase. Do not skip ahead or refactor completed phases unless asked.
- **Database Schema Source of Truth:** Follow `docs/schema.dbml` and `docs/schema.sql` (27 tables across Core/RBAC/Audit, MPI/Consent/BTG, Clinical/Lab, and Operations/Billing/Beds).
- **Stop & Verify:** At the end of every phase, stop, list created/modified files, and provide exact commands (`pytest`, `docker compose`, etc.) to verify the phase.

---

## 4. Step-by-Step Implementation Phases

### Phase 1: Repository Setup, Docker PostgreSQL 16 & Schema DDL/RLS
- Create repository structure:
  - `backend/` (`config/`, `core/`, `accounts/`, `patients/`, `clinical/`, `operations/`, `ministry/`, `ai_assistant/`, `tests/`)
  - `frontend/`
  - `docs/`
- Add `docker-compose.yml` for `postgres:16` (with persistent volume and init script) and create `.env.example` (`SECRET_KEY`, `DB_*`, `JWT_*`, `CORS_ALLOWED_ORIGINS`, `OLLAMA_URL`).
- Create a non-superuser PostgreSQL role (`vytrexa_app`) without `BYPASSRLS`.
- Write `docs/schema.sql` implementing all 27 tables, foreign keys, indexes, `FORCE ROW LEVEL SECURITY` policies, and `REVOKE UPDATE, DELETE ON audit_log FROM vytrexa_app`.
- **Verification:** Start PostgreSQL, verify all 27 tables exist, verify `vytrexa_app` is non-superuser, and verify `UPDATE`/`DELETE` on `audit_log` fails.

### Phase 2: Core Tenancy Engine (`core` App)
- Implement `Organization` (with `parent_id` and `enabled_modules`) and `Department`.
- Implement `TenantModel`, `TenantManager` (returning `qs.none()` when no org context is set), thread/contextvars helpers, and `TenantContextMiddleware` (`SET LOCAL` inside atomic requests).
- Write `tests/test_tenant_isolation.py` proving:
  1. Queries without active tenant context return 0 rows.
  2. Tenant A cannot read/write Tenant B records via ORM or raw SQL.
- **Verification:** Run `pytest tests/test_tenant_isolation.py` and confirm 100% pass.

### Phase 3: Authentication, Context-Aware JWT & Dynamic RBAC (`accounts` App)
- Implement `AppUser`, `ProfessionalLicense`, `PermissionGroup`, `Membership`, `MembershipGroup`, and `Session`.
- Implement login endpoint, active organization selection, and `/api/auth/switch-org/` issuing Context-Aware JWTs (`user_id`, `org_id`, `membership_id`, `is_ministry_staff`).
- Implement `IsModuleEnabled` and `HasOrgPermission` DRF permission classes combining `permission_group` permissions + `membership.extra_permissions`, plus `AuditLog` logging on permission changes.
- Write `tests/test_rbac_and_jwt.py` testing org switching, custom `extra_permissions` assignment, `403` on missing permissions, and `403` on disabled modules.
- **Verification:** Run `pytest tests/test_rbac_and_jwt.py`.

### Phase 4: Master Patient Index (MPI), Consent & Break-the-Glass (`patients` App)
- Implement `MasterPatient` (`normalized_name`, `merged_into_id`), `Patient` (`local_mrn`), `ConsentRecord`, and `EmergencyAccessLog`.
- Implement Arabic text normalization (Alef/Ya/Ta Marbuta/diacritics/whitespace) and probabilistic/similarity matching (`Jaro` + `Levenshtein`) classifying candidates into exact match, possible match (for merge/link), or new patient.
- Implement consent validation (`all | encounters | labs | prescriptions` + expiration) and Break-the-Glass emergency access requiring non-empty `justification` and writing to both `emergency_access_log` and `audit_log`.
- Write `tests/test_mpi_and_consent.py`.
- **Verification:** Run `pytest tests/test_mpi_and_consent.py`.

### Phase 5: Clinical Module (`clinical` App — ICD-10 & LOINC)
- Implement `Encounter`, `VitalSign`, `Diagnosis` (`icd10_code`), `Prescription`, `PrescriptionItem`, and `LabOrder` (`loinc_code`).
- Enforce tenant isolation, module checks, soft deletion (`deleted_at`), and `audit_log` entries for sensitive clinical actions.
- Write `tests/test_clinical_flow.py`.
- **Verification:** Run `pytest tests/test_clinical_flow.py`.

### Phase 6: Operations Module (`operations` App — Pharmacy, Appointments, Billing, Beds)
- Implement `MedicationStock` & `DispenseRecord` (transactional stock deduction + expiry check).
- Implement `Appointment` with per-department daily queue numbering.
- Implement `Invoice`, `InvoiceItem` (`encounter | lab | pharmacy | bed`), and `Payment` (auto-updating invoice status `unpaid | partial | paid`).
- Implement `Ward`, `Bed`, and `BedAdmission` (preventing double admission to an occupied bed and updating bed status atomically).
- Write `tests/test_operations.py`.
- **Verification:** Run `pytest tests/test_operations.py`.

### Phase 7: Ministry Portal & Local Ollama AI Assistant (`ministry` & `ai_assistant` Apps)
- Implement `ministry` endpoints: facility tree overview, `ProfessionalLicense` verification/management, and aggregated statistics with small-cell suppression (counts `< 5` masked), returning `403` on any individual EHR lookup.
- Implement `ai_assistant` endpoint calling local Ollama (`OLLAMA_URL`), passing only authorized clinical notes, logging `AI_SUMMARY` in `audit_log`, and appending the mandatory advisory disclaimer.
- Write `tests/test_ministry_and_ai.py`.
- **Verification:** Run full backend test suite `pytest`.

### Phase 8: Responsive RTL Frontend (`frontend/` — React + TypeScript + Tailwind CSS)
- Scaffold Vite + React + TypeScript + Tailwind CSS configured with `dir="rtl"` and Arabic typography.
- Build API client with automatic JWT refresh, organization context switcher, and RBAC/module-aware sidebar & route guards.
- Implement views for: Login & Org Switcher, Org/Department & User/Permissions Manager (including `extra_permissions`), MPI Patient Registration/Matching/Consent/BTG, Clinical Encounter (Vitals, ICD-10, Prescriptions, LOINC Labs) + Local AI Summary panel, Pharmacy/Queue/Billing/Beds, and Ministry Dashboard.
- **Verification:** Run `npm run build` with zero TypeScript errors and verify end-to-end flows against the Django API.