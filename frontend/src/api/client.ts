import axios, {
  type AxiosError,
  type InternalAxiosRequestConfig,
} from 'axios'
import { clearTokens, getTokens, setTokens } from './tokenStore'
import { requestFinished, requestStarted } from './requestActivity'

interface RefreshResponse {
  access: string
  refresh?: string
}

type RetryableRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean
}

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')

export const apiClient = axios.create({
  baseURL: apiBaseUrl,
  headers: { 'Content-Type': 'application/json' },
})

apiClient.interceptors.request.use((config) => {
  requestStarted()
  const accessToken = getTokens().access
  if (accessToken) {
    config.headers.set('Authorization', `Bearer ${accessToken}`)
  }
  return config
})

apiClient.interceptors.response.use(
  (response) => { requestFinished(); return response },
  (error: AxiosError) => { requestFinished(); return Promise.reject(error) },
)

let refreshRequest: Promise<AuthRefreshTokens> | null = null

interface AuthRefreshTokens {
  access: string
  refresh: string
}

function redirectToLogin(): void {
  clearTokens()
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    window.location.assign('/login')
  }
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const request = error.config as RetryableRequestConfig | undefined
    const requestUrl = request?.url ?? ''
    const isAuthRequest =
      requestUrl.includes('/api/auth/login/') ||
      requestUrl.includes('/api/auth/refresh/')

    if (error.response?.status !== 401 || !request || request._retry || isAuthRequest) {
      return Promise.reject(error)
    }

    const currentRefreshToken = getTokens().refresh
    if (!currentRefreshToken) {
      redirectToLogin()
      return Promise.reject(error)
    }

    request._retry = true
    try {
      if (!refreshRequest) {
        refreshRequest = axios
          .post<RefreshResponse>(`${apiBaseUrl}/api/auth/refresh/`, {
            refresh: currentRefreshToken,
          })
          .then(({ data }) => ({
            access: data.access,
            refresh: data.refresh ?? currentRefreshToken,
          }))
          .finally(() => {
            refreshRequest = null
          })
      }

      const tokens = await refreshRequest
      setTokens(tokens)
      request.headers.set('Authorization', `Bearer ${tokens.access}`)
      return await apiClient(request)
    } catch (refreshError) {
      redirectToLogin()
      return Promise.reject(refreshError)
    }
  },
)

export function getApiErrorMessage(error: unknown): string {
  if (!axios.isAxiosError(error)) {
    return 'حدث خطأ غير متوقع. يُرجى المحاولة مرة أخرى.'
  }

  const status = error.response?.status
  const data = error.response?.data
  if (status === 400) {
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const fieldNames: Record<string, string> = {
        email: 'البريد الإلكتروني',
        password: 'كلمة المرور',
        current_password: 'كلمة المرور الحالية',
        new_password: 'كلمة المرور الجديدة',
        confirm_password: 'تأكيد كلمة المرور',
        full_name: 'الاسم الكامل',
        date_of_birth: 'تاريخ الميلاد',
        vytrexa_uid: 'معرّف Vytrexa',
        gender: 'الجنس',
        phone: 'رقم الهاتف',
        blood_type: 'فصيلة الدم',
        allergies: 'الحساسية',
        chronic_conditions: 'الأمراض المزمنة',
        local_mrn: 'MRN المحلي',
        patient: 'المريض',
        granted_to_org: 'المنشأة المستفيدة',
        scope: 'نطاق الوصول',
        expires_at: 'تاريخ الانتهاء',
        reason: 'السبب',
        justification_code: 'رمز المبرر',
        encounter: 'الزيارة السريرية',
        department: 'القسم',
        encounter_type: 'نوع الزيارة',
        status: 'الحالة',
        clinical_notes: 'الملاحظات السريرية',
        icd10_code: 'رمز ICD-10',
        diagnosis_type: 'نوع التشخيص',
        medication_name: 'اسم الدواء',
        dosage: 'الجرعة',
        frequency: 'معدل الاستخدام',
        duration_days: 'المدة بالأيام',
        instructions: 'التعليمات',
        order_type: 'نوع الطلب',
        test_name: 'اسم الفحص',
        loinc_code: 'رمز LOINC',
        priority: 'الأولوية',
        result_value: 'قيمة النتيجة',
        unit: 'الوحدة',
        reference_range: 'النطاق المرجعي',
        quantity_dispensed: 'الكمية المصروفة',
        batch_number: 'رقم التشغيلة',
        quantity: 'الكمية',
        unit_price: 'سعر الوحدة',
        expiry_date: 'تاريخ الانتهاء',
        appointment_date: 'تاريخ الموعد',
        bed: 'السرير',
        ward: 'الجناح',
        invoice: 'الفاتورة',
        amount: 'المبلغ',
        payment_method: 'طريقة الدفع',
        name: 'الاسم',
        permissions: 'الصلاحيات',
        permission_groups: 'مجموعات الصلاحيات',
        user: 'المستخدم',
        organization: 'المنشأة',
      }
      const invalidFields = Object.keys(data)
        .filter((field) => !['detail', 'error', 'non_field_errors'].includes(field))
        .map((field) => fieldNames[field] ?? 'أحد الحقول')
      if (invalidFields.length) {
        return `تعذر التحقق من البيانات. راجع: ${[...new Set(invalidFields)].join('، ')}.`
      }
    }
    return 'تعذر قبول البيانات المدخلة. يُرجى مراجعتها والمحاولة مجددًا.'
  }
  if (status === 401) return 'انتهت صلاحية جلستك. يُرجى تسجيل الدخول مجددًا.'
  if (status === 403) return 'ليس لديك صلاحية تنفيذ هذا الإجراء أو الوصول إلى هذه البيانات.'
  if (status === 404) return 'السجل المطلوب غير موجود أو لم يعد متاحًا.'
  if (status === 409) return 'يتعارض هذا الإجراء مع الحالة الحالية للسجل.'
  if (status === 503) return 'الخدمة المطلوبة غير متاحة حاليًا. تحقق من تشغيل الخدمة المحلية وحاول مجددًا.'
  if (status && status >= 500) return 'حدث خطأ في الخادم. يُرجى المحاولة لاحقًا أو التواصل مع الدعم.'
  if (!error.response) return 'تعذر الاتصال بالخادم. تحقق من اتصالك وحاول مجددًا.'
  return 'تعذر إكمال الطلب. يُرجى المحاولة مرة أخرى.'
}
