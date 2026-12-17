import { useEffect, useState } from 'react'
import { Download, FileBarChart } from 'lucide-react'
import { apiClient } from '../api/client'
import { PageHeader, Panel } from '../components/OperationalUI'

type Row = { status?: string; count: number; total?: string; department__name?: string }
type Report = { appointments_by_status: Row[]; appointments_by_department: Row[]; billing: Row[]; beds: Row[] }

export function ReportsPage() {
  const [start, setStart] = useState(new Date().toISOString().slice(0, 8) + '01')
  const [end, setEnd] = useState(new Date().toISOString().slice(0, 10))
  const [report, setReport] = useState<Report | null>(null)
  async function loadReport() { const response = await apiClient.get<Report>('/api/core/reports/', { params: { start, end } }); setReport(response.data) }
  useEffect(() => { void loadReport() }, [])
  function exportCsv() {
    if (!report) return
    const rows = [['section', 'label', 'count', 'total'], ...report.appointments_by_status.map((x) => ['appointments_status', x.status ?? '', String(x.count), '']), ...report.appointments_by_department.map((x) => ['appointments_department', x.department__name ?? '', String(x.count), '']), ...report.billing.map((x) => ['billing', x.status ?? '', String(x.count), x.total ?? '']), ...report.beds.map((x) => ['beds', x.status ?? '', String(x.count), ''])]
    const blob = new Blob([rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `vytrexa-report-${start}-${end}.csv`; anchor.click(); URL.revokeObjectURL(url)
  }
  return <div className="space-y-6"><PageHeader eyebrow="Vytrexa" title="التقارير والإحصائيات" description="تقارير تشغيلية مجمعة للمنشأة الحالية." action={<button onClick={exportCsv} className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white"><Download size={16} /> تصدير CSV</button>} /><Panel><div className="flex flex-wrap items-end gap-3"><label className="text-sm">من<input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="mt-1 block rounded-lg border px-3 py-2" /></label><label className="text-sm">إلى<input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="mt-1 block rounded-lg border px-3 py-2" /></label><button onClick={() => void loadReport()} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">تحديث</button></div></Panel>{report && <div className="grid gap-4 md:grid-cols-2"><ReportCard title="المواعيد حسب الحالة" rows={report.appointments_by_status.map((x) => [x.status ?? '', x.count])} /><ReportCard title="المواعيد حسب القسم" rows={report.appointments_by_department.map((x) => [x.department__name ?? 'غير محدد', x.count])} /><ReportCard title="الفوترة" rows={report.billing.map((x) => [x.status ?? '', `${x.total ?? 0} (${x.count})`])} /><ReportCard title="الأسرة" rows={report.beds.map((x) => [x.status ?? '', x.count])} /></div>}</div>
}
function ReportCard({ title, rows }: { title: string; rows: Array<[string, string | number]> }) { return <Panel><div className="flex items-center gap-2 font-semibold"><FileBarChart size={18} className="text-teal-700" />{title}</div><div className="mt-4 divide-y">{rows.length ? rows.map(([label, value]) => <div key={label} className="flex justify-between py-2 text-sm"><span>{label}</span><strong>{value}</strong></div>) : <p className="py-3 text-sm text-slate-500">لا توجد بيانات</p>}</div></Panel> }
