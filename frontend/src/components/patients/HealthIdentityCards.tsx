import { createPortal } from 'react-dom'
import { HeartPulse, ShieldCheck, UserRound } from 'lucide-react'
import './health-identity-cards.css'

export interface HealthCardData {
  id: number
  national_id: string | null
  full_name: string
  date_of_birth: string
  gender: string
  first_name?: string
  father_name?: string
  family_name?: string
  mother_name?: string
  qr_image?: string
  photo?: string | null
}

function CardPattern() {
  return <svg className="health-card-pattern" viewBox="0 0 300 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {Array.from({ length: 15 }, (_, i) => <ellipse key={i} cx="245" cy="145" rx={38 + i * 6} ry={13 + i * 3.2}
      transform="rotate(-32 245 145)" fill="none" stroke="currentColor" strokeWidth=".65" />)}
  </svg>
}

export function HealthCardFaces({ card, edition, issueDate }: { card: HealthCardData; edition: string; issueDate: string }) {
  const gender = card.gender === 'male' ? 'ذكر' : card.gender === 'female' ? 'أنثى' : 'غير محدد'
  return <div className="health-card-pair" dir="rtl">
    <article className="health-card-face health-card-front">
      <CardPattern />
      <header className="health-card-heading">
        <span className="health-card-symbol"><HeartPulse size={23} /></span>
        <div><strong>الهوية الصحية الوطنية</strong><small>NATIONAL HEALTH IDENTITY</small></div>
        <span className="health-card-mark">HEALTH ID</span>
      </header>
      <div className="health-card-front-body">
        <div className="health-card-photo">
          {card.photo ? <img src={card.photo} alt="صورة صاحب الهوية" /> : <UserRound aria-label="لا توجد صورة" />}
        </div>
        <div className="health-card-fields">
          <div><small>الاسم الأول</small><b>{card.first_name || card.full_name}</b></div>
          <div className="health-card-row">
            <div><small>اسم الأب</small><b>{card.father_name || '—'}</b></div>
            <div><small>النسبة</small><b>{card.family_name || '—'}</b></div>
          </div>
          <div className="health-card-row">
            <div><small>تاريخ الميلاد</small><b dir="ltr">{card.date_of_birth}</b></div>
            <div><small>الجنس</small><b>{gender}</b></div>
          </div>
        </div>
      </div>
      <footer className="health-card-front-footer"><small>الرقم الوطني</small><b dir="auto">{card.national_id || 'غير مسجل'}</b></footer>
    </article>
    <article className="health-card-face health-card-back">
      <CardPattern />
      <header className="health-card-heading">
        <span className="health-card-symbol"><ShieldCheck size={23} /></span>
        <div><strong>بيانات البطاقة الصحية</strong><small>HEALTH ID · CARD DETAILS</small></div>
      </header>
      <div className="health-card-back-content">
        <div className="health-card-fields">
          <div><small>اسم الأم</small><b>{card.mother_name || 'غير مسجل'}</b></div>
          <div><small>مرجع السجل الصحي</small><b dir="ltr">#{card.id}</b></div>
          <div><small>رقم الطبعة</small><b>{edition} · {issueDate}</b></div>
        </div>
        <div className="health-card-qr">
          {card.qr_image ? <img src={card.qr_image} alt="رمز الطوارئ" /> : <span>رمز الطوارئ</span>}
        </div>
      </div>
      <footer className="health-card-footer">رمز الطوارئ للكوادر الصحية المخوّلة.</footer>
    </article>
  </div>
}

export function HealthCardPrintSheet({ cards, edition, issueDate }: { cards: HealthCardData[]; edition: string; issueDate: string }) {
  return createPortal(<div id="health-card-print" dir="rtl">
    {cards.map((card) => <HealthCardFaces key={card.id} card={card} edition={edition} issueDate={issueDate} />)}
  </div>, document.body)
}
