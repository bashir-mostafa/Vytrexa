import { useEffect, useState } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { ErrorAlert, EmptyState, PageHeader, Panel, PrimaryButton, StatusBadge, SuccessAlert } from '../../components/OperationalUI'

interface License { id:number; user_name:string; user_email:string; organization_name:string|null; license_number:string; specialty:string; status:string; expires_at:string; issuing_authority:string; is_valid:boolean }
interface PageResult { count:number; results:License[] }
const PAGE_SIZE = 25

export function MinistryLicensesPage() {
  const { active_organization_id } = useAuth()
  const [items,setItems]=useState<License[]>([])
  const [total,setTotal]=useState(0)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [success,setSuccess]=useState('')
  const [query,setQuery]=useState('')
  const [status,setStatus]=useState('all')
  const [sort,setSort]=useState('expires_at')
  const [direction,setDirection]=useState<'asc'|'desc'>('asc')
  const [page,setPage]=useState(1)
  const [busy,setBusy]=useState<number|null>(null)

  useEffect(() => {
    const timer=window.setTimeout(()=>{ void load() },300)
    return ()=>window.clearTimeout(timer)
  }, [page,query,status,sort,direction,active_organization_id])

  async function load() {
    setLoading(true); setError('')
    try {
      const params=new URLSearchParams({page:String(page),page_size:String(PAGE_SIZE),ordering:`${direction==='desc'?'-':''}${sort}`})
      if(query.trim()) params.set('search',query.trim())
      if(status!=='all') params.set('status',status)
      if(active_organization_id) params.set('organization',String(active_organization_id))
      const response=await apiClient.get<PageResult>(`/api/ministry/licenses/?${params.toString()}`)
      setItems(response.data.results); setTotal(response.data.count)
    } catch (requestError) { setError(getApiErrorMessage(requestError)) } finally { setLoading(false) }
  }

  async function action(id:number, kind:'verify'|'suspend'|'revoke') {
    setBusy(id); setError(''); setSuccess('')
    try { await apiClient.post(`/api/ministry/licenses/${id}/${kind}/`); setSuccess(kind==='verify'?'تم التحقق من الترخيص بنجاح.':kind==='suspend'?'تم تعليق الترخيص بنجاح.':'تم إلغاء الترخيص بنجاح.'); await load() }
    catch (requestError) { setError(getApiErrorMessage(requestError)) } finally { setBusy(null) }
  }

  const pages=Math.max(1,Math.ceil(total/PAGE_SIZE))
  return <div className="space-y-6" dir="rtl">
    <PageHeader eyebrow="بوابة الوزارة" title="التراخيص المهنية" description="إدارة والتحقق من التراخيص المهنية دون كشف سجلات سريرية فردية." />
    <Panel title="قائمة التراخيص" description="بحث وتصفية وفرز وترقيم صفحات من الخادم.">
      <div className="mb-4 flex flex-wrap gap-3">
        <input aria-label="بحث" value={query} onChange={event=>{setQuery(event.target.value);setPage(1)}} placeholder="بحث بالاسم أو البريد أو رقم الترخيص" className="h-10 min-w-64 rounded-lg border px-3 text-sm" />
        <select value={status} onChange={event=>{setStatus(event.target.value);setPage(1)}} className="h-10 rounded-lg border px-3 text-sm"><option value="all">كل الحالات</option><option value="active">نشط</option><option value="suspended">معلّق</option><option value="expired">منتهي</option><option value="revoked">ملغى</option></select>
        <select value={sort} onChange={event=>{setSort(event.target.value);setPage(1)}} className="h-10 rounded-lg border px-3 text-sm"><option value="expires_at">فرز الانتهاء</option><option value="status">فرز الحالة</option><option value="license_number">فرز الرقم</option><option value="specialty">فرز الاختصاص</option></select>
        <button type="button" onClick={()=>setDirection(value=>value==='asc'?'desc':'asc')} className="rounded-lg border px-3 text-sm">{direction==='asc'?'تصاعدي':'تنازلي'}</button>
      </div>
      {loading&&<p className="text-sm text-slate-500">جارٍ تحميل التراخيص…</p>}{error&&<ErrorAlert>{error}</ErrorAlert>}{success&&<SuccessAlert>{success}</SuccessAlert>}
      {!loading&&!error&&!items.length&&<EmptyState title="لا توجد تراخيص" description="لا توجد نتائج مطابقة للفلاتر الحالية." />}
      <div className="space-y-3">{items.map(item=><article key={item.id} className="rounded-xl border p-4"><div className="flex flex-wrap justify-between gap-3"><div><p className="font-semibold">{item.user_name} · {item.specialty}</p><p className="text-xs text-slate-500">{item.user_email} · {item.organization_name??'لا توجد منشأة'} · الترخيص {item.license_number}</p><p className="text-xs text-slate-500">ينتهي في {item.expires_at} · {item.issuing_authority}</p></div><StatusBadge value={item.status} /></div><div className="mt-3 flex flex-wrap gap-2">{!item.is_valid&&item.status!=='expired'&&<PrimaryButton disabled={busy===item.id} onClick={()=>void action(item.id,'verify')}>تحقق</PrimaryButton>}{item.status!=='suspended'&&item.status!=='revoked'&&<button disabled={busy===item.id} onClick={()=>void action(item.id,'suspend')} className="rounded-lg border border-amber-200 px-3 py-2 text-sm text-amber-700 disabled:opacity-50">تعليق</button>}{item.status!=='revoked'&&<button disabled={busy===item.id} onClick={()=>void action(item.id,'revoke')} className="rounded-lg border border-rose-200 px-3 py-2 text-sm text-rose-700 disabled:opacity-50">إلغاء</button>}</div></article>)}</div>
      <div className="mt-5 flex items-center justify-between text-sm"><span>صفحة {page} من {pages} · {total} سجل</span><div className="flex gap-2"><button disabled={page<=1} onClick={()=>setPage(value=>value-1)} className="rounded border px-3 py-1 disabled:opacity-40">السابق</button><button disabled={page>=pages} onClick={()=>setPage(value=>value+1)} className="rounded border px-3 py-1 disabled:opacity-40">التالي</button></div></div>
    </Panel>
  </div>
}
