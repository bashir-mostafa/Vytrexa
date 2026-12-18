import { inputClass as input } from '../../components/forms/formStyles'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { apiClient, getApiErrorMessage } from '../../api/client'
import { ModernSelect } from '../../components/forms/ModernSelect'
import { RecordLifecycleActions } from '../../components/tables/RecordLifecycleActions'
import { DataTable } from '../../components/tables/DataTable'
import { ErrorAlert, PageHeader, Panel, PrimaryButton, SecondaryButton, SuccessAlert } from '../../components/OperationalUI'
import { useAuth } from '../../context/AuthContext'

interface Named { id: number; name: string; code?: string; unit?: string; is_active: boolean }
interface Balance { id: number; warehouse: number; item: number; quantity: number }
interface Line { item: number; quantity: number; received: number; unit_price: string }
interface Order { id: number; supplier: number; warehouse: number; status: string; lines: Line[] }
interface Movement { id: number; item: number; warehouse: number; quantity: number; kind: string; reference: string }
const labels: Record<string, string> = { draft: 'مسودة', submitted: 'مرسل', approved: 'معتمد', partial: 'مستلم جزئياً', received: 'مستلم', cancelled: 'ملغى' }
const url = '/api/operations'

export function SupplyPage() {
  const { hasPermission } = useAuth()
  const manage = hasPermission('supply.manage')
  const approve = hasPermission('supply.approve')
  const [suppliers, setSuppliers] = useState<Named[]>([])
  const [warehouses, setWarehouses] = useState<Named[]>([])
  const [items, setItems] = useState<Named[]>([])
  const [balances, setBalances] = useState<Balance[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [movements, setMovements] = useState<Movement[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null)
  const [receipt, setReceipt] = useState({ item: '', quantity: '', reference: '' })
  const [transfer, setTransfer] = useState({ item: '', from_warehouse: '', to_warehouse: '', quantity: '', reference: '' })
  const [adjust, setAdjust] = useState({ item: '', warehouse: '', quantity: '', reference: '' })
  const [order, setOrder] = useState({ supplier: '', warehouse: '', lines: [{ item: '', quantity: '1', unit_price: '' }] })
  const [editingOrder, setEditingOrder] = useState<number | null>(null)
  const load = useCallback(async () => {
    try {
      const [s, w, i, b, o, m] = await Promise.all([
        apiClient.get<Named[]>(url + '/suppliers/'), apiClient.get<Named[]>(url + '/warehouses/'),
        apiClient.get<Named[]>(url + '/supply-items/'), apiClient.get<Balance[]>(url + '/supply-stock/'),
        apiClient.get<Order[]>(url + '/purchase-orders/'),
        apiClient.get<Movement[]>(url + '/supply-stock/movements/'),
      ])
      setSuppliers(s.data); setWarehouses(w.data); setItems(i.data); setBalances(b.data); setOrders(o.data)
      setMovements(m.data)
    } catch (e) { setError(getApiErrorMessage(e)) }
  }, [])
  useEffect(() => { void load() }, [load])
  async function run(operation: () => Promise<unknown>, message: string) {
    setBusy(true); setError(''); setSuccess('')
    try { await operation(); setSuccess(message); await load() }
    catch (e) { setError(getApiErrorMessage(e)) }
    finally { setBusy(false) }
  }
  function namedSelect(value: string, change: (v: string) => void, rows: Named[], label: string) {
    return <ModernSelect className={input} required value={value} onChange={(e) => change(e.target.value)}>
      <option value="">{label}</option>{rows.filter((r) => r.is_active).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
    </ModernSelect>
  }
  function catalog(e: FormEvent<HTMLFormElement>, endpoint: string) {
    e.preventDefault()
    const form = e.currentTarget
    const values = Object.fromEntries(new FormData(form))
    void run(async () => { await apiClient.post(url + '/' + endpoint + '/', values); form.reset() }, 'تم حفظ السجل.')
  }
  function createOrder(e: FormEvent) {
    e.preventDefault()
    void run(async () => {
      const payload = { supplier: Number(order.supplier), warehouse: Number(order.warehouse),
        lines: order.lines.map((l) => ({ item: Number(l.item), quantity: Number(l.quantity), unit_price: l.unit_price })) }
      if (editingOrder) await apiClient.put(`${url}/purchase-orders/${editingOrder}/`, payload)
      else await apiClient.post(url + '/purchase-orders/', payload)
      setOrder({ supplier: '', warehouse: '', lines: [{ item: '', quantity: '1', unit_price: '' }] })
      setEditingOrder(null)
    }, 'تم حفظ طلب الشراء.')
  }
  function receive(e: FormEvent) {
    e.preventDefault()
    if (!receiptOrder) return
    void run(async () => {
      await apiClient.post(`${url}/purchase-orders/${receiptOrder.id}/receive/`, {
        item: Number(receipt.item), quantity: Number(receipt.quantity), reference: receipt.reference,
      })
      setReceiptOrder(null); setReceipt({ item: '', quantity: '', reference: '' })
    }, 'تم تسجيل الاستلام.')
  }
  const name = (rows: Named[], id: number) => rows.find((r) => r.id === id)?.name ?? `#${id}`
  return <div className="space-y-5">
    <PageHeader eyebrow="التشغيل" title="المخزون والمشتريات" description="الموردون والمستودعات وطلبات الشراء وحركات الأصناف." />
    {error && <ErrorAlert>{error}</ErrorAlert>}{success && <SuccessAlert>{success}</SuccessAlert>}
    {manage && <Panel title="تعريفات المخزون">
      {([['suppliers', 'مورد'], ['warehouses', 'مستودع'], ['supply-items', 'صنف']] as const).map(([endpoint, label]) =>
        <form key={endpoint} className="mb-3 flex flex-wrap gap-2" onSubmit={(e) => catalog(e, endpoint)}>
          <input className={input + ' max-w-48'} name="name" required placeholder={`اسم ${label}`} />
          {endpoint === 'supply-items' && <><input className={input + ' max-w-36'} name="code" required placeholder="رمز الصنف" /><input className={input + ' max-w-32'} name="unit" required placeholder="الوحدة" /></>}
          <PrimaryButton disabled={busy} type="submit">إضافة {label}</PrimaryButton>
        </form>)}
      {([['suppliers', 'الموردون', suppliers], ['warehouses', 'المستودعات', warehouses], ['supply-items', 'الأصناف', items]] as const).map(([endpoint, label, rows]) =>
        <div key={endpoint} className="mt-4 overflow-x-auto"><h3 className="mb-2 font-semibold">{label}</h3>
          <DataTable className="w-full text-sm" sortableColumns={[0, 1]}>
            <thead><tr><th>الاسم</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
            <tbody>{rows.map((row) => <tr key={row.id}><td>{row.name}</td><td>{row.is_active ? 'نشط' : 'غير نشط'}</td>
              <td><div className="flex gap-2"><RecordLifecycleActions name={row.name} active={row.is_active} canToggle canDelete
                onToggle={() => apiClient.patch(`${url}/${endpoint}/${row.id}/`, { is_active: !row.is_active })}
                onDelete={() => apiClient.delete(`${url}/${endpoint}/${row.id}/`)} onChanged={() => void load()} /></div></td>
            </tr>)}</tbody>
          </DataTable>
        </div>)}
    </Panel>}
    <Panel title="الأرصدة">
      {balances.map((b) => <p key={b.id} className="border-b py-2 text-sm">{name(warehouses, b.warehouse)} · {name(items, b.item)} · {b.quantity}</p>)}
    </Panel>
    {manage && <Panel title={editingOrder ? `تعديل الطلب #${editingOrder}` : 'طلب شراء'}>
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={createOrder}>
        {namedSelect(order.supplier, (v) => setOrder({ ...order, supplier: v }), suppliers, 'المورد')}
        {namedSelect(order.warehouse, (v) => setOrder({ ...order, warehouse: v }), warehouses, 'المستودع')}
        {order.lines.map((line, index) => {
          const change = (patch: Partial<typeof line>) => setOrder({ ...order, lines: order.lines.map((l, n) => n === index ? { ...l, ...patch } : l) })
          return <div key={index} className="grid gap-2 rounded-xl border p-3 sm:col-span-2 sm:grid-cols-3">
            {namedSelect(line.item, (v) => change({ item: v }), items, 'الصنف')}
            <input className={input} required type="number" min="1" value={line.quantity} onChange={(e) => change({ quantity: e.target.value })} />
            <input className={input} required type="number" min="0" step="0.01" placeholder="سعر الوحدة اليدوي" value={line.unit_price} onChange={(e) => change({ unit_price: e.target.value })} />
            {order.lines.length > 1 && <SecondaryButton onClick={() => setOrder({ ...order, lines: order.lines.filter((_, n) => n !== index) })}>إزالة البند</SecondaryButton>}
          </div>
        })}
        <SecondaryButton onClick={() => setOrder({ ...order, lines: [...order.lines, { item: '', quantity: '1', unit_price: '' }] })}>إضافة بند</SecondaryButton>
        <PrimaryButton disabled={busy} type="submit">حفظ الطلب</PrimaryButton>
        {editingOrder && <SecondaryButton onClick={() => { setEditingOrder(null); setOrder({ supplier: '', warehouse: '', lines: [{ item: '', quantity: '1', unit_price: '' }] }) }}>إلغاء التعديل</SecondaryButton>}
      </form>
    </Panel>}
    <Panel title="طلبات الشراء">
      {orders.map((o) => <article key={o.id} className="mb-3 rounded-xl border p-3">
        <p className="font-semibold">طلب #{o.id} · {name(suppliers, o.supplier)} · {labels[o.status]}</p>
        {o.lines.map((l) => <p key={l.item} className="text-sm">{name(items, l.item)} · استلم {l.received} / {l.quantity} · {l.unit_price}</p>)}
        <div className="mt-2 flex gap-2">
          {manage && o.status === 'draft' && <SecondaryButton disabled={busy} onClick={() => void run(() => apiClient.post(`${url}/purchase-orders/${o.id}/transition/`, { status: 'submitted' }), 'تم إرسال الطلب.')}>إرسال</SecondaryButton>}
          {manage && o.status === 'draft' && <SecondaryButton onClick={() => {
            setEditingOrder(o.id); setOrder({ supplier: String(o.supplier), warehouse: String(o.warehouse),
              lines: o.lines.map((l) => ({ item: String(l.item), quantity: String(l.quantity), unit_price: l.unit_price })) })
            window.scrollTo({ top: 0, behavior: 'smooth' })
          }}>تعديل</SecondaryButton>}
          {manage && ['draft', 'submitted', 'approved'].includes(o.status) && <SecondaryButton disabled={busy} onClick={() => void run(() => apiClient.post(`${url}/purchase-orders/${o.id}/transition/`, { status: 'cancelled' }), 'تم إلغاء الطلب.')}>إلغاء</SecondaryButton>}
          {approve && o.status === 'submitted' && <SecondaryButton disabled={busy} onClick={() => void run(() => apiClient.post(`${url}/purchase-orders/${o.id}/transition/`, { status: 'approved' }), 'تم اعتماد الطلب.')}>اعتماد</SecondaryButton>}
          {manage && ['approved', 'partial'].includes(o.status) && <SecondaryButton onClick={() => { setReceiptOrder(o); setReceipt({ item: '', quantity: '', reference: '' }) }}>استلام</SecondaryButton>}
        </div>
      </article>)}
    </Panel>
    {receiptOrder && <Panel title={`استلام الطلب #${receiptOrder.id}`}>
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={receive}>
        {namedSelect(receipt.item, (v) => setReceipt({ ...receipt, item: v }), items.filter((i) => receiptOrder.lines.some((l) => l.item === i.id && l.received < l.quantity)), 'الصنف')}
        <input className={input} required type="number" min="1" placeholder="الكمية" value={receipt.quantity} onChange={(e) => setReceipt({ ...receipt, quantity: e.target.value })} />
        <input className={input} required placeholder="مرجع الاستلام" value={receipt.reference} onChange={(e) => setReceipt({ ...receipt, reference: e.target.value })} />
        <PrimaryButton disabled={busy} type="submit">حفظ الاستلام</PrimaryButton><SecondaryButton onClick={() => setReceiptOrder(null)}>إلغاء</SecondaryButton>
      </form>
    </Panel>}
    {manage && <Panel title="تحويل بين المستودعات">
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void run(() => apiClient.post(url + '/supply-stock/transfer/', {
        item: Number(transfer.item), from_warehouse: Number(transfer.from_warehouse), to_warehouse: Number(transfer.to_warehouse), quantity: Number(transfer.quantity), reference: transfer.reference,
      }), 'تم التحويل.') }}>
        {namedSelect(transfer.item, (v) => setTransfer({ ...transfer, item: v }), items, 'الصنف')}
        {namedSelect(transfer.from_warehouse, (v) => setTransfer({ ...transfer, from_warehouse: v }), warehouses, 'من مستودع')}
        {namedSelect(transfer.to_warehouse, (v) => setTransfer({ ...transfer, to_warehouse: v }), warehouses, 'إلى مستودع')}
        <input className={input} required type="number" min="1" placeholder="الكمية" value={transfer.quantity} onChange={(e) => setTransfer({ ...transfer, quantity: e.target.value })} />
        <input className={input} required placeholder="مرجع الحركة" value={transfer.reference} onChange={(e) => setTransfer({ ...transfer, reference: e.target.value })} />
        <PrimaryButton disabled={busy} type="submit">تحويل</PrimaryButton>
      </form>
    </Panel>}
    {approve && <Panel title="تسوية الجرد">
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void run(() => apiClient.post(url + '/supply-stock/adjust/', {
        item: Number(adjust.item), warehouse: Number(adjust.warehouse), quantity: Number(adjust.quantity), reference: adjust.reference,
      }), 'تمت التسوية.') }}>
        {namedSelect(adjust.item, (v) => setAdjust({ ...adjust, item: v }), items, 'الصنف')}
        {namedSelect(adjust.warehouse, (v) => setAdjust({ ...adjust, warehouse: v }), warehouses, 'المستودع')}
        <input className={input} required type="number" placeholder="فرق الكمية موجب أو سالب" value={adjust.quantity} onChange={(e) => setAdjust({ ...adjust, quantity: e.target.value })} />
        <input className={input} required placeholder="مرجع الجرد" value={adjust.reference} onChange={(e) => setAdjust({ ...adjust, reference: e.target.value })} />
        <PrimaryButton disabled={busy} type="submit">تسجيل التسوية</PrimaryButton>
      </form>
    </Panel>}
    <Panel title="سجل حركات المخزون" description="آخر 500 حركة مسجلة.">
      {movements.map((m) => <p key={m.id} className="border-b py-2 text-sm">{name(items, m.item)} · {name(warehouses, m.warehouse)} · {m.quantity} · {m.reference} · {{ receipt: 'استلام', transfer: 'تحويل', adjustment: 'تسوية' }[m.kind] ?? m.kind}</p>)}
    </Panel>
  </div>
}
