import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { IScannerControls } from '@zxing/browser'
import { Camera, ScanLine } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, Modal, PrimaryButton, SecondaryButton } from '../OperationalUI'

interface EmergencyCardResult { full_name: string; national_id: string | null; date_of_birth: string; allergies: unknown[]; allergies_recorded: boolean }

export function EmergencyCardScanner({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState('')
  const [reason, setReason] = useState('')
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<EmergencyCardResult | null>(null)
  const video = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (!scanning) return
    let active = true
    let controls: IScannerControls | undefined
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia || !video.current) throw new Error('camera')
        const { BrowserQRCodeReader } = await import('@zxing/browser')
        if (!active || !video.current) return
        const reader = new BrowserQRCodeReader()
        controls = await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video.current, (decoded, _error, scanner) => {
          if (!active || !decoded) return
          scanner.stop()
          setCode(decoded.getText()); setScanning(false); setError('')
        })
        if (!active) controls.stop()
      } catch {
        if (active) { setError('تعذر تشغيل الكاميرا. تحقق من الإذن أو أدخل رمز البطاقة يدويًا.'); setScanning(false) }
      }
    }
    void start()
    return () => { active = false; controls?.stop() }
  }, [scanning])

  async function lookup(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setError(''); setResult(null); setScanning(false)
    try {
      const { data } = await apiClient.post<EmergencyCardResult>('/api/patients/emergency-card/scan/', {
        code: code.trim(), reason: reason.trim(),
      })
      setResult(data)
    } catch (failure) { setError(getApiErrorMessage(failure)) }
    finally { setBusy(false) }
  }

  return <Modal title="قراءة بطاقة الطوارئ" onClose={onClose}>
    <form onSubmit={(event) => void lookup(event)} className="space-y-4">
      <p className="text-sm text-slate-600">يُسجّل الوصول إلى بيانات الحساسية في سجل الخصوصية. استخدمه عند الحاجة الإسعافية فقط.</p>
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <SecondaryButton onClick={() => { setError(''); setScanning(!scanning) }}><Camera size={16} />{scanning ? 'إيقاف الكاميرا' : 'تشغيل الكاميرا'}</SecondaryButton>
      {scanning && <video ref={video} className="max-h-64 w-full rounded-xl bg-slate-900" muted playsInline />}
      <label className="block text-sm font-semibold">رمز البطاقة
        <input required value={code} onChange={(event) => setCode(event.target.value)} dir="ltr" autoComplete="off"
          placeholder="VYT-EMG:…" className="mt-1 h-10 w-full rounded-lg border px-3 font-normal" />
      </label>
      <label className="block text-sm font-semibold">سبب الوصول الطارئ
        <textarea required minLength={8} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}
          className="mt-1 min-h-20 w-full rounded-lg border p-3 font-normal" />
      </label>
      <PrimaryButton type="submit" disabled={busy || !code.trim() || reason.trim().length < 8}><ScanLine size={16} />عرض بيانات الطوارئ</PrimaryButton>
      {result && <section className="rounded-xl border border-teal-200 bg-teal-50 p-4">
        <h3 className="font-bold text-teal-900">{result.full_name}</h3>
        <p className="mt-1 text-sm text-slate-600">تاريخ الميلاد · {result.date_of_birth}</p>
        {result.national_id && <p className="mt-1 text-sm text-slate-600">الرقم الوطني · {result.national_id}</p>}
        <h4 className="mt-3 font-semibold">الحساسيات المسجلة</h4>
        {result.allergies_recorded ? <ul className="mt-1 list-inside list-disc text-sm">
          {result.allergies.map((allergy, index) => <li key={index}>{typeof allergy === 'string' ? allergy : JSON.stringify(allergy)}</li>)}
        </ul> : <p className="mt-1 text-sm text-slate-600">لا توجد بيانات حساسية مسجلة. تحقق من المريض أو ملفه الطبي.</p>}
      </section>}
    </form>
  </Modal>
}
