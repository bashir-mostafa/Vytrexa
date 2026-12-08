import { ArrowRight, HeartPulse, ShieldCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { getApiErrorMessage } from '../api/client'
import { useAuth } from '../context/AuthContext'

interface LoginLocationState {
  from?: string
}

export function LoginPage() {
  const { isAuthenticated, isLoading, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const from = (location.state as LoginLocationState | null)?.from ?? '/dashboard'

  if (isLoading) return null
  if (isAuthenticated) return <Navigate to="/dashboard" replace />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await login({ email: email.trim(), password })
      navigate(from, { replace: true })
    } catch (loginError) {
      setError(getApiErrorMessage(loginError))
    } finally {
      setIsSubmitting(false)
    }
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
                <p className="text-xs tracking-wide text-teal-100/70">Connected care, securely.</p>
              </div>
            </div>
          </div>
          <div className="relative max-w-md">
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-teal-300">Unified healthcare workspace</p>
            <h1 className="mt-5 text-4xl font-semibold leading-tight tracking-tight">
              Better coordination starts with a clear view of care.
            </h1>
            <p className="mt-5 max-w-sm text-sm leading-7 text-slate-200/80">
              Access patient identity, clinical workflows, diagnostics, and pharmacy services from one trusted portal.
            </p>
          </div>
          <div className="relative flex items-center gap-2 text-xs text-teal-100/70">
            <ShieldCheck size={16} />
            Protected by organization-scoped access controls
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
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-teal-700">Welcome back</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">Sign in to your portal</h2>
              <p className="mt-2 text-sm leading-6 text-slate-500">
                Use your registered email and password to continue.
              </p>
            </div>

            <form className="mt-8 space-y-5" onSubmit={(event) => void handleSubmit(event)}>
              <div>
                <label htmlFor="email" className="mb-2 block text-sm font-semibold text-slate-700">Email address</label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="name@organization.org"
                  className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:ring-4 focus:ring-teal-500/10"
                />
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label htmlFor="password" className="text-sm font-semibold text-slate-700">Password</label>
                </div>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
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
                {isSubmitting ? 'Signing in…' : 'Sign in'}
                {!isSubmitting && <ArrowRight size={17} />}
              </button>
            </form>

            <p className="mt-8 text-center text-xs leading-5 text-slate-400">
              For authorized healthcare and ministry personnel only.
            </p>
          </div>
        </section>
      </div>
    </main>
  )
}
