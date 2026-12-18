import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { Printer } from 'lucide-react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ErrorAlert, Modal, PrimaryButton, SecondaryButton } from '../OperationalUI'
import { HealthCardFaces, HealthCardPrintSheet, type HealthCardData } from './HealthIdentityCards'

interface PrintResponse { edition: number; issue_date: string; cards: HealthCardData[] }

export function HealthCardPrintDialog({ cards, onClose }: { cards: HealthCardData[]; onClose: () => void }) {
  const [edition, setEdition] = useState('1')
  const [sheet, setSheet] = useState<PrintResponse | null>(null)
  const [preview, setPreview] = useState<PrintResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    apiClient.post<PrintResponse>('/api/patients/national-registry/print/', {
      patient_ids: [cards[0].id], edition: 1, preview: true,
    }).then(({ data }) => { if (active) setPreview(data) })
      .catch((failure) => { if (active) setError(getApiErrorMessage(failure)) })
    return () => { active = false }
  }, [cards])

  async function print() {
    if (busy || !/^[1-9][0-9]{0,5}$/.test(edition)) return
    setBusy(true); setError('')
    try {
      const { data } = await apiClient.post<PrintResponse>('/api/patients/national-registry/print/', {
        patient_ids: cards.map((card) => card.id), edition: Number(edition),
      })
      flushSync(() => setSheet(data))
      const finish = () => { setSheet(null); setBusy(false); onClose() }
      window.addEventListener('afterprint', finish, { once: true })
      try { window.print() } catch (failure) {
        window.removeEventListener('afterprint', finish)
        setSheet(null)
        throw failure
      }
    } catch (failure) { setError(getApiErrorMessage(failure)); setBusy(false) }
  }

  return <Modal title="طباعة الهوية الصحية" onClose={() => { if (!busy) onClose() }} maxWidth="max-w-4xl">
    <div className="space-y-4">
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <p className="text-sm text-slate-600">سيُطبع الوجهان الأمامي والخلفي معًا لكل هوية · العدد {cards.length}</p>
      <label className="block text-sm font-semibold">رقم الطبعة
        <input type="number" min="1" max="999999" step="1" value={edition} onChange={(event) => setEdition(event.target.value)}
          className="mt-1 h-10 w-40 rounded-lg border px-3 font-normal" />
      </label>
      <div className="overflow-x-auto rounded-xl bg-slate-100 p-3">
        <HealthCardFaces card={preview?.cards[0] ?? cards[0]} edition={edition || '—'} issueDate={preview?.issue_date ?? new Date().toLocaleDateString('en-CA')} />
      </div>
      {cards.length > 1 && <p className="text-xs text-slate-500">المعاينة للهوية الأولى من المجموعة.</p>}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton disabled={busy || !/^[1-9][0-9]{0,5}$/.test(edition)} onClick={() => void print()}>
          <Printer size={16} /> {busy ? 'جارٍ تجهيز الطباعة…' : 'طباعة الوجهين'}
        </PrimaryButton>
        <SecondaryButton disabled={busy} onClick={onClose}>إلغاء</SecondaryButton>
      </div>
    </div>
    {sheet && <HealthCardPrintSheet cards={sheet.cards} edition={String(sheet.edition)} issueDate={sheet.issue_date} />}
  </Modal>
}
