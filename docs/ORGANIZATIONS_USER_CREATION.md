# بحث: إنشاء المنشآت والمستخدمين في Vytrexa

## 1. إنشاء منشأة جديدة (Organization Creation)

### Backend API Endpoints
*   **Endpoint:** `GET/POST /api/organizations/`
    *   الملف: `backend/core/views.py` (class `OrganizationListView`)
    *   مسار الـ URL: `backend/core/urls.py` (`path('organizations/', OrganizationListView.as_view(), name='organization-list')`)
*   **Method POST:** ينشئ منشأة جديدة (إنشاء منشأة طفلية أوministry root).

### شروط السماح بالإنشاء (Backend)
يتم التحقق من الصلاحيات عبر **WritePermissionMixin** في `backend/core/views.py`، وتتم المعالجة كالتالي:

1. **وزارة staff (is_ministry_staff=True) أو سوبر أدمن (is_superuser):**
   - لا توجد قيود على إنشاء منشآت (راجع `_is_ministry_user(request)` الذي يرجع `True`).
   - يمكن إنشاء منشآت جذرية (Root Organizations) ومنشآت فرعية (Child Organizations).

2. **موظفو المنشآت (Facility Users):**
   - مشروطون بإنشاء **منشأة طفلية (Child Facility) فقط** ضمن المنظمة النشطة (`active organization`).
   - لا يمكنهم إنشاء منشآت جذرية أو مؤسسات خارج نطاق منظمتهم.
   - التحقق: `if not self._is_ministry_user(request): if not tenant_id or organization is None or organization.pk != tenant_id`.

### الصلاحية البرمجية (Permission Required)
*   **اسم الصلاحية:** `organizations.manage`
*   **الفحص:** يتم عبر `HasOrgPermission` class في `backend/accounts/permissions.py`.
*   **المجموعات (Presets):** مدرج في `permission_presets.py` ضمن `SYSTEM_PERMISSION_CODES`:
    - `'organizations.manage'` متوفر للمجموعات: `facility_admin` (جميع الصلاحيات), `frontdesk_billing`.

### Frontend
*   **لا توجد واجهة مستخدم (UI) واضحة** في الكود الحالي لإنشاء منظمات من قبل المستخدمين العاديين.
*   الـ Forms المنظمة موجودة داخل `StaffPage.tsx` (Row 148) ولكن مشروطة بحالة `organizationFormMode` وقد تتطلب صلاحيات裏面ية.
*   الـ Sidebar (Organization Switcher) في `OrganizationSwitcher.tsx` لا يحتوي على زر "Create Organization".
*   **النتيجة:** واجهةcreation organizations غير مُطبقة للمستخدمين العاديين في الواجهة الأمامية، والولوج يعتمد على استدعاء API يدوي أو عبر أدوات الإدارة.

---

## 2. إنشاء حساب جديد (User) وربطه بـ Membership + تعيين مجموعة صلاحيات

### Backend API Endpoints
*   **Endpoint:** `POST /api/users/`
    *   الملف: `backend/accounts/views.py` (class `UserViewSet` أو `CustomTokenObtainPairView` ولكن creation تتم عادة عبر management command).
    *   المسار: `backend/accounts/urls.py` (registered via DefaultRouter: `router.register(r'users', UserViewSet, basename='user')`).

*   **إنشاء المستخدم:** تتم عادة عبر:
    1. **Management Command:** `seed_super_admin.py` أو `seed_demo_data.py`.
    2. **REST API:** `UserViewSet` (مقروء فقط ReadOnly, `permission_classes = [IsAuthenticated, HasOrgPermission]` مع `required_permission = 'users.view'`).
    3. **لا يوجد Endpoint عام create user عبر API لل Users العاديين** (النظام يعتمد على superadmin أو management commands).

*   **ربط المستخدم بمنشأة (Membership):**
    تتم في `seed_demo_data.py` عبر:
    ```python
    membership = Membership.objects.create(
        user=user,
        organization=organization,
        extra_permissions={},
        is_active=True,
        is_primary=True,
    )
    ```
    وتم تعيين مجموعة صلاحيات (Permission Group) في نفس الملف:
    ```python
    MembershipGroup.objects.get_or_create(
        membership=membership,
        permission_group=permission_group,
    )
    ```

*   **تعيين مجموعة الصلاحيات (Permission Group):**
    من `permission_presets.py`، المجموعات المتاحة:
    - `physician` (طبيب)
    - `nursing` (تمريض)
    - `pharmacist` (صيدلي)
    - `lab_specialist` (اختصاصي مختبر)
    - `frontdesk_billing` (استقبال وفوترة)
    - `ministry_auditor` (مدقق وزارة)

### شروط السماح بإنشاء الحساب (Backend)
1. **سوبر أدمن (Superuser / is_superuser=True):**
   - لديه صلاحية إنشاء أي User وتخصيص المنظمة والدور.
   - يتحقق من خلال `UserManager.create_superuser()` في `backend/accounts/models.py` والتي تتطلب `is_staff=True`, `is_superuser=True`, `is_ministry_staff=True` جميعها مجتمعة.

2. **وزارة staff (is_ministry_staff=True):**
   - يمكنه إنشاء مستخدمين بدون Organisation (`organization=None`).
   - كما في `seed_demo_data.py`: `ministry_user = User.objects.create_user(..., organization=None, is_ministry_staff=True, ...)`

3. **موظفو المنشآت (Facility Users):**
   - مقيدون بما تسمح به صلاحياتهم (`HasOrgPermission` مع `required_permission='users.view'` أو `'memberships.manage'`).
   - يمكنهم رؤية المستخدمين ضمن منظمتهم فقط (ViewSet `UserViewSet` يسترجع `User.objects.filter(organization_id=tenant_id)` للمستخدمين غير الوزارة).

### الصلاحية البرمجية (Permission Required)
*   لعرض/list المستخدمين: `users.view`
*   لإدارة العضوية: `memberships.manage`
*   لإنشاء مجموعات الصلاحيات: `permissions.manage`
*   المجموعات المحددة: `organizations.manage`

### Frontend
*   **لا يوجد واجهة أمامية واضحة** لإنشاء حسابات مستخدمين من قبل المستخدمين العاديين.
*   صفحات إدارة المستخدمين قد تكون مخفية أو مخصصة لسوبر الأدمن فقط.
*   الـ Navigation (`navigation.ts`) يحتوي على Element برسم `requiredPermissions: ['users.view']` و `ministryOnly: false`.

---

## 3. ملخص النتائج والتحليل

### ما هو موجود (Existing)
1. **إنشاء المنظمات:**
   - API Endpoint موجود: `POST /api/organizations/`.
   - الشروط محددة في الكود: `WritePermissionMixin` في `OrganizationListView` (`backend/core/views.py`).
   - الوزارة وسوبر الأدمن: لديهم صلاحيات كاملة.
   - مستخدمو المنشآت: قادرون على إنشاء منشآت فرعية فقط ضمن نطاق منظمتهم.

2. **إنشاء المستخدمين والعضويات:**
   - API Endpoint موجود: `GET/POST /api/users/` (ViewSet مقروء + عمليات محدودة).
   - إدارة Membership و PermissionGroups تتم برمجياً (Python) عبر `seed_demo_data.py` و `seed_super_admin.py`.
   - Gruppen presets محددة في `backend/accounts/permission_presets.py`: `physician`, `nursing`, `pharmacist`، وغيرها.

3. **نقاط الضعف / gaps:**
   - **لا توجد UI frontend** لإنشاء منظمات أو مستخدمين من قبل المستخدمين العاديين.
   - **لا يوجد API عام** لإنشاء User (التعامل يعتمد على management commands أو superadmin فقط).
   - **ربط المستخدم بمنشأة + تعيين الدور** يحتاج خطوات يدوية (يمكن أتمتة عبر API مخصصة غير موجودة).
   - الصلاحيات المطلوبة (`organizations.manage`, `memberships.manage`, `permissions.manage`) معرفة في الكود ولكن ليس لها واجهة مستخدم واضحة.

### الملفات الرئيسية المعنية
| المهمة | الملف | الدور |
|---|---|---|
| API Organization Create/Edit | `backend/core/views.py` (OrganizationListView, OrganizationDetailView) | ViewSets |
| API Organization Routes | `backend/core/urls.py` | URL Router |
| صلاحيات/org management | `backend/accounts/permissions.py` (HasOrgPermission) | Permission Classes |
| مجموعات الصلاحيات | `backend/accounts/permission_presets.py` | Presets Definitions |
| إنشاء بيانات تجريبية (Seed) | `backend/accounts/management/commands/seed_demo_data.py` | Demo Data Setup |
| إنشاء سوبر أدمن | `backend/accounts/management/commands/seed_super_admin.py` | Super Admin Setup |
| الواجهة frontend للتنقل | `frontend/src/config/navigation.ts` | Navigation Config |
| عرض الأعضاء | `frontend/src/App.tsx` / `frontend/src/components/OrganizationSwitcher.tsx` | UI Components |