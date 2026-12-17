import { ArrowRight, HeartPulse, ShieldCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { getApiErrorMessage } from '../api/client'
import { useAuth } from '../context/AuthContext'

interface LoginLocationState {
  from?: string
}

interface DemoAccount {
  email: string
  password: string
  name: string
  role: string
  facility: string
  scenario: string
}

const demoAccounts: DemoAccount[] = [
  {
    name: 'سارة موظفة الوزارة',
    role: 'وزارة · صلاحيات مخصصة',
    facility: 'بوابة الوزارة',
    email: 'ministry.north.demo@vytrexa.example',
    password: 'DemoMinistryNorth!2026',
    scenario: 'يمكن تحديد محافظاتها وصلاحياتها من حساب المدير الأعلى.',
  },
  {
    name: 'أحمد موظف الوزارة',
    role: 'وزارة · صلاحيات مخصصة',
    facility: 'بوابة الوزارة',
    email: 'ministry.central.demo@vytrexa.example',
    password: 'DemoMinistryCentral!2026',
    scenario: 'يمكن تحديد محافظاته وصلاحياته من حساب المدير الأعلى.',
  },
  {
    name: 'ريم موظفة الإحصاءات',
    role: 'وزارة · صلاحيات مخصصة',
    facility: 'بوابة الوزارة',
    email: 'ministry.stats.demo@vytrexa.example',
    password: 'DemoMinistryStats!2026',
    scenario: 'يمكن منحها صلاحية الإحصاءات لمحافظات محددة.',
  },
  {
    name: 'ليلى الحوكمة',
    role: 'مسؤول وزارة',
    facility: 'بوابة الوزارة · دون عضوية منشأة',
    email: 'ministry.demo@vytrexa.example',
    password: 'DemoMinistry!2026',
    scenario: 'شجرة المنشآت والتراخيص والإحصاءات المجمّعة.',
  },
  {
    name: 'أبو Admin',
    role: 'سوبر أدمن',
    facility: 'نظام الإدارة المركزية',
    email: 'superadmin.demo@vytrexa.example',
    password: 'DemoSuperAdmin!2026',
    scenario: 'صلاحيات كاملة على جميع المنشآت والأقسام والوحدات والمستخدمين.',
  },
  {
    name: 'سامي مدير المنشأة',
    role: 'مسؤول المنشأة',
    facility: 'مستشفى فيتريكسا التجريبي',
    email: 'admin.demo@vytrexa.example',
    password: 'DemoAdmin!2026',
    scenario: 'الموظفون والصلاحيات والوحدات وسجلات التدقيق.',
  },
  {
    name: 'مريم الطبيبة',
    role: 'طبيب وممارس سريري',
    facility: 'مستشفى فيتريكسا التجريبي',
    email: 'doctor.demo@vytrexa.example',
    password: 'DemoDoctor!2026',
    scenario: 'ملف سريري وICD-10 وLOINC وملخص Ollama الإرشادي.',
  },
  {
    name: 'نور التمريض',
    role: 'التمريض والفرز',
    facility: 'مستشفى فيتريكسا التجريبي',
    email: 'nurse.demo@vytrexa.example',
    password: 'DemoNurse!2026',
    scenario: 'الفرز ومتابعة المواعيد والزيارات الجارية.',
  },
  {
    name: 'عمر الصيدلي',
    role: 'صيدلي',
    facility: 'صيدلية المستشفى التجريبية',
    email: 'pharmacist.demo@vytrexa.example',
    password: 'DemoPharm!2026',
    scenario: 'مخزون الأدوية والصلاحية وصرف الوصفات.',
  },
  {
    name: 'هند اختصاصية المختبر',
    role: 'اختصاصي المختبر',
    facility: 'مختبر التشخيص التجريبي',
    email: 'lab.demo@vytrexa.example',
    password: 'DemoLab!2026',
    scenario: 'طلبات المختبر ونتائج LOINC والتحقق منها.',
  },
  {
    name: 'رنا الاستقبال والفوترة',
    role: 'الاستقبال والفوترة',
    facility: 'مستشفى فيتريكسا التجريبي',
    email: 'frontdesk.demo@vytrexa.example',
    password: 'DemoDesk!2026',
    scenario: 'طابور المواعيد والفواتير وحالات الدفع.',
  },
]

export function LoginPage() {
  const auth = useAuth()
  const { isAuthenticated, isLoading, login } = auth
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [selectedDemoEmail, setSelectedDemoEmail] = useState('')
  const from = (location.state as LoginLocationState | null)?.from ?? '/dashboard'
  const showDemoAccounts = import.meta.env.DEV
    || import.meta.env.VITE_ENABLE_DEMO_ACCOUNTS === 'true'

  if (isLoading) return null
  const noFacilityMinistryMembership =
    auth.is_ministry_staff && (auth.user?.memberships.length ?? 0) === 0
  if (isAuthenticated) {
    return <Navigate to={noFacilityMinistryMembership || (auth.is_patient_portal && !auth.active_organization_id) ? '/' : from} replace />
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      const signedInAuth = await login({ email: email.trim(), password })
      const ministryWithoutFacilityMembership =
        signedInAuth.is_ministry_staff && (signedInAuth.user?.memberships.length ?? 0) === 0
      navigate(
        ministryWithoutFacilityMembership || (signedInAuth.is_patient_portal && !signedInAuth.active_organization_id) ? '/' : from,
        { replace: true },
      )
    } catch (loginError) {
      setError(getApiErrorMessage(loginError))
    } finally {
      setIsSubmitting(false)
    }
  }

  function chooseDemoAccount(account: DemoAccount) {
    setEmail(account.email)
    setPassword(account.password)
    setSelectedDemoEmail(account.email)
    setError('')
  }

  return (
    <main className="login-surface flex min-h-screen items-center justify-center px-4 py-10">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-[2rem] border border-white/80 bg-white shadow-[0_30px_90px_-40px_rgba(15,57,76,0.3)] lg:grid-cols-[1.05fr_0.95fr]">
        <section className="login-grid relative hidden flex-col justify-between overflow-hidden bg-[#123b4b] p-12 text-white lg:flex">
          <div className="absolute -end-24 -top-20 h-80 w-80 rounded-full border border-white/10" />
          <div className="absolute -end-8 -top-4 h-48 w-48 rounded-full border border-white/10" />
          <div className="relative">
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-400 text-[#123b4b]">
                <HeartPulse size={26} />
              </span>
              <div>
                <p className="text-xl font-bold tracking-tight">Vytrexa</p>
                <p className="text-xs tracking-wide text-teal-100/70">رعاية مترابطة وآمنة.</p>
              </div>
            </div>
          </div>
          <div className="relative max-w-md">
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-teal-300">منصة صحية موحدة</p>
            <h1 className="mt-5 text-4xl font-semibold leading-tight tracking-tight">
              تنسيق أفضل يبدأ برؤية واضحة لمسار الرعاية.
            </h1>
            <p className="mt-5 max-w-sm text-sm leading-7 text-slate-200/80">
              الوصول إلى هويات المرضى وسير العمل السريري والتشخيص وخدمات الصيدلية من بوابة موثوقة واحدة.
            </p>
          </div>
          <div className="relative flex items-center gap-2 text-xs text-teal-100/70">
            <ShieldCheck size={16} />
            محمية بضوابط وصول مقيّدة بالمنشأة
          </div>
        </section>

        <section className="px-6 py-10 sm:px-12 sm:py-14">
          <div className="mx-auto max-w-sm">
            <div className="flex items-center gap-3 lg:hidden">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-700 text-white">
                <HeartPulse size={23} />
              </span>
              <span className="text-xl font-bold text-slate-900">Vytrexa</span>
            </div>

            <div className="mt-8 lg:mt-4">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-teal-700">مرحبًا بعودتك</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">سجّل الدخول إلى بوابتك</h2>
              <p className="mt-2 text-sm leading-6 text-slate-500">
                أدخل بريدك الإلكتروني المسجل وكلمة المرور للمتابعة.
              </p>
            </div>

            <form className="mt-8 space-y-5" onSubmit={(event) => void handleSubmit(event)}>
              <div>
                <label htmlFor="email" className="mb-2 block text-sm font-semibold text-slate-700">البريد الإلكتروني</label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="البريد الإلكتروني المسجل"
                  className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:ring-4 focus:ring-teal-500/10"
                />
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label htmlFor="password" className="text-sm font-semibold text-slate-700">كلمة المرور</label>
                </div>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="أدخل كلمة المرور"
                  className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:ring-4 focus:ring-teal-500/10"
                />
              </div>

              {error && (
                <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm leading-5 text-rose-800">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white shadow-md shadow-teal-900/15 transition hover:bg-teal-800 disabled:cursor-wait disabled:opacity-70"
              >
                {isSubmitting ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول'}
                {!isSubmitting && <ArrowRight size={17} />}
              </button>
            </form>

            {showDemoAccounts && (
              <details className="mt-6 rounded-2xl border border-teal-100 bg-teal-50/70 p-4">
                <summary className="cursor-pointer text-sm font-bold text-teal-950">
                  حسابات تجريبية للاختيار السريع
                </summary>
                <p className="mt-2 text-xs leading-5 text-teal-900/80">
                  بيانات اصطناعية للعرض فقط. اضغط على الحساب لملء بيانات الدخول، ثم اختر «تسجيل الدخول».
                </p>
                <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pe-1">
                  {demoAccounts.map((account) => (
                    <button
                      key={account.email}
                      type="button"
                      onClick={() => chooseDemoAccount(account)}
                      className={`w-full rounded-xl border p-3 text-start transition ${
                        selectedDemoEmail === account.email
                          ? 'border-teal-500 bg-white shadow-sm'
                          : 'border-teal-100 bg-white/70 hover:border-teal-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <span className="font-semibold text-slate-900">{account.name}</span>
                        <span className="rounded-full bg-teal-100 px-2 py-1 text-[11px] font-semibold text-teal-900">
                          {account.role}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">{account.facility}</p>
                      <p dir="ltr" className="mt-2 break-all text-start font-mono text-[11px] text-slate-700">
                        {account.email}
                      </p>
                      <p dir="ltr" className="mt-1 text-start font-mono text-[11px] text-slate-700">
                        {account.password}
                      </p>
                      <p className="mt-2 text-xs leading-5 text-slate-500">{account.scenario}</p>
                    </button>
                  ))}
                </div>
              </details>
            )}

            <p className="mt-8 text-center text-xs leading-5 text-slate-400">
              مخصصة لموظفي الرعاية الصحية والوزارة المخوّلين فقط.
            </p>
          </div>
        </section>
      </div>
    </main>
  )
}
