import { useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, X } from 'lucide-react'
import { dismissToast, getToasts, subscribeToToasts } from './toastStore'

export function ToastViewport() {
  const messages = useSyncExternalStore(subscribeToToasts, getToasts)
  return createPortal(<div className="toast-viewport" dir="rtl">
    {messages.map((message) => <div key={message.id} className="success-toast" role="status">
      <span className="success-toast-icon"><CheckCircle2 size={21} aria-hidden="true" /></span>
      <div className="min-w-0 flex-1 text-sm font-semibold text-slate-800">{message.content}</div>
      <button type="button" onClick={() => dismissToast(message.id)} className="success-toast-close" aria-label="إغلاق الإشعار"><X size={16} /></button>
      <span className="success-toast-progress" aria-hidden="true" />
    </div>)}
  </div>, document.body)
}
