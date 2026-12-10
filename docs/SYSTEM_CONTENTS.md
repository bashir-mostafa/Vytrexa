# محتويات نظام Vytrexa (System Contents)

يتناول هذا المستند نظرة شاملة وتفصيلية لمكونات نظام Vytrexa، وهو منصة وطنية متقدمة لإدارة السجلات الصحية الموحدة (Unified EHR) والحوكمة الصحية، مصممة لخدمة المنشآت الطبية والجهات الحكومية (وزارة الصحة).

---

## 1. نظرة عامة على النظام (System Overview)

### الهدف من المنصة
تهدف Vytrexa إلى توفير هوية صحية موحدة لكل مريض عبر جميع المنشآت الصحية، مع ضمان الخصوصية التامة والحوكمة المركزية. يتيح النظام للمنشآت إدارة العمليات السريرية والتشغيلية، بينما يمنح وزارة الصحة أدوات للرقابة والإحصاء دون انتهاك خصوصية الأفراد.

### المعمارية التقنية
*   **تعدد المستأجرين (Multi-Tenant Architecture):** يعتمد系统允许多个组织（医院、诊所、实验室、药房）在同一数据库上工作，同时保证数据完全隔离。
*   **عزل البيانات (PostgreSQL RLS):** يستخدم system تقنية **Row-Level Security (RLS)** على مستوى قاعدة البيانات لضمان عدم وصول أي مستخدم لبيانات لا تخص منشأته، مما يوفر طبقة أمان برمجية وصلبة.
*   **الخلفية البرمجية (Backend):** تم بناؤه باستخدام **Django (Python)** و **Django REST Framework**، مع نظام إدارة صلاحيات مخصص (RBAC).
*   **الواجهة الأمامية (Frontend):** واجهة عصرية وسريعة مبنية باستخدام **React**, **Vite**, **TypeScript**, و **Tailwind CSS**.
*   **الذكاء الاصطناعي المحلي (Local AI):** يتكامل النظام مع خدمة **Ollama** محلياً لتلخيص الزيارات clinical وتسويق رؤى طبية دون إرسال بيانات المرضى خارج الشبكة المحلية، باستخدام نماذج مثل Llama 3.2.

---

## 2. تطبيقات ومكونات الخلفية (Backend Modules & Models)

يتكون الجزء الخلفي من مجموعة من التطبيقات (Django Apps) المتخصصة:

*   **core (النواة):**
    *   `Organization`: تمثل المنشآت (المقر الرئيسي، مستشفى، مختبر، إلخ).
    *   `Department`: الأقسام داخل المنشأة.
    *   `TenantModel`: نموذج مجرد يفرض عزل البيانات لكل الكيانات الأخرى.
*   **accounts (الحسابات والصلاحيات):**
    *   `User`: نموذج المستخدم المخصص (بريد إلكتروني/اسم مستخدم للتسجيل).
    *   `Membership`: يربط المستخدم بالمنشآت مع تحديد أدواره وصلاحياته الإضافية.
    *   `PermissionGroup`: نظام الأدوار البرمجي (RBAC).
    *   `MembershipGroup`: رابطMany-to-many بين Membership و PermissionGroup.
    *   `ProfessionalLicense`: التراخيص المهنية للموردين الطبيين.
    *   `AuditLog`: سجل تدقيق غير قابل للتعديل (Append-only).
    *   `Session`: جلسات المستخدم مع رموز التجديد.
*   **patients (المرضى):**
    *   `MasterPatient`: السجل الوطني الموحد للمريض.
    *   `PatientLink`: ربط المريض برقم ملف محلي (MRN) في منشأة معينة.
    *   `AccessRequest` & `Consent`: إدارة طلبات الوصول وسجلات الموافقة على مشاركة البيانات.
*   **clinical (الرعاية السريرية):**
    *   `Encounter`: الزيارات السريرية بأنواعها (طوارئ، عيادات، إلخ).
    *   `Diagnosis`: التشخيصات المرتبطة بالزيارات (ICD-10).
    *   `Prescription`: الوصفات الطبية.
    *   `ClinicalOrder`: طلبات الفحوصات المختبرية أو الأشعة.
*   **diagnostics (التشخيص والمختبر):**
    *   `LabResult`: نتائج المختبر المرتبطة بطلبات الفحص.
*   **pharmacy (الصيدلية):**
    *   `MedicationDispense`: سجلات صرف الأدوية من الصيدلية.
*   **operations (العمليات والتشغيل):**
    *   `MedicationStock`: إدارة مخزون الأدوية والأسعار.
    *   `Appointment`: نظام المواعيد وإدارة قوائم الانتظار.
    *   `Invoice` & `Payment`: النظام المالي والفوترة.
    *   `Ward` & `Bed` & `BedAdmission`: إدارة الأجنحة والأسرة وتنويم المرضى.
*   **ministry (بوابة الوزارة):**
    *   تركز على الحوكمة والإحصاءات المجمعة دون الوصول لبيانات الأفراد مباشرة.
*   **ai_assistant (المساعد الذكي):**
    *   يوفر وظائف تلخيص الزيارات باستخدام الذكاء الاصطناعي المحلي.

---

## 3. نقاط النهاية البرمجية (API Endpoints)

تتم حماية جميع نقاط النهاية باستخدام **JWT Authentication**.

### المصادقة
*   `POST /api/login/`: تسجيل الدخول وإصدار JWTs حكيمة بالمستأجر.
*   `POST /api/refresh/`: تجديد JWT.
*   `POST /api/me/`: الحصول على معلومات المستخدم الحالي مع سياق المنظمة النشطة.

### المرضى
*   `GET /api/patients/`: قائمة المرضى (حسب الصلاحية).
*   `POST /api/patients/lookup/`: البحث عن مريض بالهوية الوطنية.
*   `POST /api/patients/emergency-access/`: الوصول في حالات الطوارئ (Break-the-Glass).

### الزيارات السريرية
*   `GET/POST /api/clinical/encounters/`: إدارة الزيارات.
*   `POST /api/clinical/encounters/{id}/summarize/`: تلخيص الزيارة بالذكاء الاصطناعي.

### العمليات
*   `GET /api/operations/appointments/`: إدارة المواعيد.
*   `GET /api/operations/billing/invoices/`: الفواتير والمدفوعات.

### المختبر والصيدلية
*   `GET /api/diagnostics/results/`: نتائج الفحوصات.
*   `GET /api/pharmacy/dispenses/`: عمليات الصرف.

### الوزارة والحوكمة
*   `GET /api/ministry/facilities/`: عرض شجرة المنشآت الوطنية.
*   `GET /api/ministry/statistics/`: إحصاءات الأداء والتشخيصات الوطنية (Aggregated Data).

---

## 4. صفحات ومكونات الواجهة الأمامية (Frontend Pages & Structure)

تتبع الواجهة الأمامية نمط المكونات الموجهة (Component-Driven):

### الصفحات الرئيسية (Pages)
*   **Dashboard:** نظرة سريعة على إحصاءات المنشأة الحالية.
*   **Patients Directory:** دليل المرضى وإدارة الوصول (Consent Management).
*   **Encounters:** إدارة الزيارات السريرية وتوثيق الملاحظات الطبية.
*   **Diagnostics & Pharmacy:** واجهات متخصصة لموظفي المختبر والصيدلية.
*   **Operations:** تشمل المواعيد، الفوترة، وإدارة الأسرة (Bed Management).
*   **Staff & Roles:** إدارة طاقم العمل وتوزيع الصلاحيات.
*   **Ministry Governance:** بوابة خاصة لموظفي الوزارة لمراقبة النظام وطنياً.

### المكونات الأساسية (Components)
*   **AppShell:** الهيكل الرئيسي للتطبيق (Sidebar & Header) مع تبديل المنشآت (Organization Switcher).
*   **PermissionGuard:** مكون حماية يقوم بإخفاء أو منع الوصول للعناصر بناءً على صلاحيات المستخدم.
*   **ProtectedRoute:** يضمن أن الوصول للصفحات يتم فقط للمستخدمين المسجلين.
*   **PatientLookup:** واجهة البحث الموحد عن المرضى.

---

## 5. الأدوار والصلاحيات والحوكمة (RBAC & Governance)

### نظام الصلاحيات (RBAC)
يعتمد النظام على صلاحيات دقيقة (Granular Permissions) مثل `patients.view`, `clinical.create`, `audit.view`. يمكن تجميع هذه الصلاحيات في أدوار (Roles) داخل كل منشأة.

### تراكب الصلاحيات
*   **الصلاحيات الفعالة:** تُحسب كمجموع (Union) لـ:
    1. الصلاحيات المخصصة في `PermissionGroup` المرتبط بالمembership.
    2. الصلاحيات الإضافية (`extra_permissions`) المخزنة في نموذج `Membership`.
*   **الواجهة البرمجية (Backend):** تتحقق من الصلاحيات عبر `HasOrgPermission` و `IsModuleEnabled` Classes، والتي تقرأ `membership.get_effective_permissions()`.

### عزل المستأجرين (Multi-Tenancy)
*   **Isolation:** البيانات معزولة تماماً. المستخدم لا يرى إلا ما يخص منشأته النشطة.
*   **Switching:** يمكن للمستخدم (مثل الطبيب الذي يعمل في عدة مستشفيات) التنقل بين المنشآت، ويتم تغيير السياق (Context) والصلاحيات فوراً عبر endpoint `switch-org/`.

### بوابة الوزارة والتدقيق
*   **Governance:** تمتلك الوزارة رؤية شاملة للمنظومة ككل، ولكنها مقيدة بالوصول فقط للبيانات الإحصائية (Aggregated Data) ولا يمكنها الاطلاع على ملف طبي لمريض محدد إلا بإجراءات قانونية موثقة (يحظر الوصول الفردي عبر `deny_individual_ehr`).
*   **Audit Logs:** يتم تسجيل كل عملية وصول أو تعديل (من قرأ ملف المريض؟ متى تم صرف الدواء؟) في سجل غير قابل للحذف (append-only) لضمان المساءلة. قواعد قاعدة البيانات تفرض `REVOKE UPDATE, DELETE` على جدول `audit_log`.

### أدوار presets المعرفة في الكود (PermissionGroup Presets)
تم تعريف المجموعات التالية من الصلاحيات في `backend/accounts/permission_presets.py`:

| اسم الدور (اسم الملف) | الوصف | الصلاحيات المضمنة |
|---|---|---|
| `facility_admin` | مسؤول المنشأة | جميع صلاحيات SYSTEM_PERMISSION_CODES (39 صلاحية) |
| `physician` | طبيب وممارس سريري | patients.view, patients.create, patients.access_requests.view, patients.access_requests.create, patients.consents.view, clinical.view, clinical.create, clinical.update, lab.view, pharmacy.view, operations.appointments.view, ai_assistant.summarize |
| `nursing` | تمريض والفرز | patients.view, patients.create, clinical.view, clinical.create, clinical.update, operations.appointments.view, operations.appointments.manage |
| `pharmacist` | صيدلي | patients.view, clinical.view, pharmacy.view, pharmacy.dispense, operations.stock.view, operations.stock.manage |
| `lab_specialist` | اختصاصي المختبر | patients.view, clinical.view, lab.view, lab.create, lab.verify |
| `frontdesk_billing` | الاستقبال والفوترة | patients.view, patients.create, operations.appointments.view, operations.appointments.manage, operations.billing.view, operations.billing.manage |
| `ministry_auditor` | مدقق الوزارة | audit.view |

### حالات المستخدمين والحسابات
*   **سوبر أدمن (Superuser):** المستخدم الذي تم إنشاؤه عبر `createsuperuser` command. يجب أن يحملFlags `is_staff=True`, `is_superuser=True`, و `is_ministry_staff=True` معاً. لديه صلاحيات 全面 (Full) ووصول للمنظمات كافة دون عزل.
*   **موظف وزارة (Ministry Staff):** المستخدم الذي يحمل `is_ministry_staff=True`. قد يكون مرتبطاً بمنظمة أو لا يكون مرتبطاً (للوصول الوطني الإحصائي). لديه صلاحيات المشاهدة والإدارة للإحصاءات الوطنية، ويحظر عليه الوصول لبيانات المرضى الأفراد.
*   **موظف المنشأة (Facility User):** المستخدم العادي المرتبط بـ `Membership` بمنظمة محددة. يرى فقط ما يخوله له دوره (PermissionGroup + extra_permissions) داخل منشأته.
*   **الحسابات بلا عضوية:** إذا كان `Membership` غير نشط أو缺失، يتم إنكار الوصول للصلاحيات المقيدة (ترجع `HasOrgPermission` False).

### التحقق من الصلاحيات

#### الخلفية (Backend)
*   **`HasOrgPermission`** (`backend/accounts/permissions.py`): يتحقق مما إذا كان المستخدم يملك `required_permission` ضمن المنظمة النشطة. يقرأ `membership.get_effective_permissions()` التي ترجع Union of `permission_group.permissions` + `membership.extra_permissions`.
*   **`IsModuleEnabled`** (`backend/accounts/permissions.py`): يتحقق مما إذا كان модуль مفعلاً للمنظمة الحالية.
*   **ViewSets:** معظم ViewSets تحدد `required_permission` و `required_module` كخصائص، وتقوم البوابة (DRF) بالتحقق قبل المعالجة.
*   **Tenant Context:** يتمSetting `app.current_tenant_id` في middleware (`TenantContextMiddleware`) أثناء تسجيل الدخول أو تبديل المنظمة، وتستخدم في استعلامات RLS.

#### الواجهة الأمامية (Frontend)
*   **`PermissionGuard`:** مكون React يقوم بإخفاء عناصر القائمة (navigation items) بناءً على `requiredPermissions`، بحيث لا يظهر للمستخدمين غير المخولين.
*   **`ProtectedRoute`:** يضمن أن الوصول للصفحات يتم فقط للمستخدمين المسجلين (JWT Auth).
*   **قوائم التنقل (Navigation):** في `frontend/src/config/navigation.ts`، كل عنصر له حقل `requiredPermissions` و `ministryOnly`؛ يتم تصفيته حسب صلاحية المستخدم الحالي.

---

## 6. حالة الإنجاز والفجوات الحالية (Current Status & Pending Items)

### ما هو مكتمل (Done)
*   البنية التحتية لتعدد المستأجرين وعزل قاعدة البيانات (RLS).
*   نظام الهوية الموحدة للمريض والربط بين المنشآت.
*   وحدات الرعاية السريرية الأساسية (الزيارات، التشخيصات، الوصفات).
*   التكامل مع الذكاء الاصطناعي المحلي (Ollama).
*   بوابة الوزارة والإحصاءات الوطنية الأساسية (مع كتمومة القيم <5).
*   نظام التدقيق append-only وبرقابة قاعدة البيانات.

### ما يحتاج لاستكمال (Pending)
*   **التكامل مع الأجهزة الطبية:** ربط نتائج المختبر والأشعة مباشرة من الأجهزة (DICOM, HL7).
*   **التطبيق الهاتفي:** تطوير واجهة للمريض لمتابعة مواعيده وموافقاته.
*   **التحليلات المتقدمة:** تطوير لوحات بيانات تنبؤية للوزارة باستخدام البيانات الضخمة.
*   **دعم DICOM:** عرض صور الأشعة مباشرة داخل المتصفح.
*   **اختبار سيناريوهات RBAC الفعلية:** التحقق من جميع المجموعات المعرّفة في الكود وتشغيلها في بيئة الإنتاج.

---

*تم إنشاء هذا التقرير آلياً لتوثيق محتويات مستودع Vytrexa بتاريخ 10 ديسمبر 2026.*