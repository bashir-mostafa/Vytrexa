import { useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { Building2, ChevronDown, ChevronLeft, ExternalLink, GitBranch, ListTree, Pencil, Plus, Search, Users } from 'lucide-react'
import { StatusBadge } from './OperationalUI'
import { moduleLabels } from '../utils/labels'
import { useFacilityTypeLabel } from '../hooks/useFacilityTypeLabel'
import { useAuth } from '../context/AuthContext'

export interface FacilityTreeNode {
  id: number; name: string; org_type: string; governorate?: string; parent_id: number | null; parent_name?: string | null; parent_type?: string | null; status: string
  enabled_modules?: Record<string, boolean> | null
  departments?: { id: number; name: string; code: string }[] | null
  memberships?: unknown[]
  children?: FacilityTreeNode[] | null
}

interface Props {
  facilities: FacilityTreeNode[]
  onEdit: (facility: any) => void
  onOpenOnboarding: (id?: number) => void
  onOpenDetails: (id: number) => void
  onAddChild: (parentId: number) => void
}

export function OrganizationHierarchyTree({ facilities, onEdit, onOpenOnboarding, onOpenDetails, onAddChild }: Props) {
  const getTypeLabel = useFacilityTypeLabel()
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLocaleLowerCase('ar')
  const visibleRoots = normalizedQuery ? facilities.filter((node) => matches(node, normalizedQuery, getTypeLabel)) : facilities
  const allNodes = useMemo(() => flatten(facilities), [facilities])

  return (
    <div className="space-y-5" dir="rtl">
      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryCard icon={<Building2 size={18} />} label="إجمالي المنشآت" value={allNodes.length} />
        <SummaryCard icon={<ListTree size={18} />} label="الجهات الرئيسية" value={facilities.length} />
        <SummaryCard icon={<GitBranch size={18} />} label="المنشآت النشطة" value={allNodes.filter((node) => node.status === 'active').length} />
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <label className="relative min-w-[240px] flex-1">
          <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <span className="sr-only">البحث في المنشآت</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث باسم المؤسسة أو نوعها..." className="h-10 w-full rounded-lg border border-slate-200 bg-white pr-9 pl-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100" />
        </label>
        <button type="button" onClick={() => setExpanded(Object.fromEntries(allNodes.map((node) => [node.id, true])))} className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700">توسيع الكل</button>
        <button type="button" onClick={() => setExpanded({})} className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700">طي الكل</button>
      </div>
      {visibleRoots.length === 0 ? <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">لا توجد منشأة تطابق البحث.</div> : (
        <div className="overflow-x-auto pb-2"><div className="min-w-[700px] space-y-4">
          {visibleRoots.map((root) => <TreeNode key={root.id} node={root} depth={0} expanded={expanded} setExpanded={setExpanded} searching={Boolean(normalizedQuery)} getTypeLabel={getTypeLabel} onEdit={onEdit} onOpenOnboarding={onOpenOnboarding} onOpenDetails={onOpenDetails} onAddChild={onAddChild} />)}
        </div></div>
      )}
    </div>
  )
}

function TreeNode({ node, depth, expanded, setExpanded, searching, getTypeLabel, onEdit, onOpenOnboarding, onOpenDetails, onAddChild }: {
  getTypeLabel: (code: string) => string
  node: FacilityTreeNode; depth: number; expanded: Record<number, boolean>; setExpanded: Dispatch<SetStateAction<Record<number, boolean>>>; searching: boolean
  onEdit: Props['onEdit']; onOpenOnboarding: Props['onOpenOnboarding']; onOpenDetails: Props['onOpenDetails']; onAddChild: Props['onAddChild']
}) {
  const { is_superuser, hasGovernoratePermission, hasPermission } = useAuth()
  const canView = hasGovernoratePermission('facilities.view', node.governorate)
  const children = node.children ?? []
  const open = searching || expanded[node.id] || depth === 0
  const modules = Object.entries(node.enabled_modules ?? {}).filter(([, enabled]) => enabled).map(([name]) => name)
  return (
    <div className="relative">
      {depth > 0 && <span className="absolute -right-7 top-8 h-px w-7 bg-teal-300" aria-hidden="true" />}
      <article className={`relative rounded-2xl border bg-white p-4 shadow-sm transition hover:border-teal-300 hover:shadow-md ${depth === 0 ? 'border-teal-200 ring-1 ring-teal-50' : 'border-slate-200'}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <button type="button" disabled={!canView} onClick={() => onOpenDetails(node.id)} className="group flex min-w-0 items-start gap-3 text-right">
            <span className={`mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl ${depth === 0 ? 'bg-teal-700 text-white' : 'bg-teal-50 text-teal-700'}`}><Building2 size={19} /></span>
            <span><span className="flex items-center gap-2 font-bold text-slate-900 group-hover:text-teal-700">{node.name}<ExternalLink size={14} className="opacity-0 group-hover:opacity-100" /></span><span className="mt-1 block text-xs text-slate-500">{getTypeLabel(node.org_type)} · الرقم التعريفي {node.id}</span></span>
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge value={node.status} />
            {canView && <button type="button" onClick={() => onOpenDetails(node.id)} className="rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white">عرض التفاصيل</button>}
            {hasGovernoratePermission('facilities.update', node.governorate) && <IconButton title="تعديل" onClick={() => onEdit(node)}><Pencil size={14} /></IconButton>}
            {hasPermission('facilities.create') && hasGovernoratePermission('facilities.create', node.governorate) && <IconButton title="إضافة فرع" onClick={() => onAddChild(node.id)}><Plus size={14} /></IconButton>}
            {is_superuser && <IconButton title="إضافة مستخدم" onClick={() => onOpenOnboarding(node.id)}><Users size={14} /></IconButton>}
            {children.length > 0 && <IconButton title={open ? 'طي الفروع' : 'عرض الفروع'} onClick={() => setExpanded((current) => ({ ...current, [node.id]: !open }))}>{open ? <ChevronDown size={16} /> : <ChevronLeft size={16} />}</IconButton>}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Pill>{children.length} فرع</Pill><Pill>{node.departments?.length ?? 0} قسم</Pill><Pill>{node.memberships?.length ?? 0} موظف</Pill>
          {modules.slice(0, 4).map((module) => <span key={module} className="rounded-full bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800">{moduleLabels[module] ?? module}</span>)}
          {modules.length > 4 && <span className="rounded-full bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800">+{modules.length - 4}</span>}
        </div>
      </article>
      {open && children.length > 0 && <div className="relative mr-8 mt-3 space-y-3 border-r-2 border-teal-200 pr-7">{children.map((child) => <TreeNode key={child.id} node={child} depth={depth + 1} expanded={expanded} setExpanded={setExpanded} searching={searching} getTypeLabel={getTypeLabel} onEdit={onEdit} onOpenOnboarding={onOpenOnboarding} onOpenDetails={onOpenDetails} onAddChild={onAddChild} />)}</div>}
    </div>
  )
}

function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) { return <button type="button" title={title} aria-label={title} onClick={onClick} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50">{children}</button> }
function Pill({ children }: { children: ReactNode }) { return <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">{children}</span> }
function SummaryCard({ icon, label, value }: { icon: ReactNode; label: string; value: number }) { return <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3"><span className="grid h-9 w-9 place-items-center rounded-lg bg-teal-50 text-teal-700">{icon}</span><div><p className="text-xs text-slate-500">{label}</p><p className="text-lg font-bold text-slate-900">{value}</p></div></div> }
function flatten(nodes: FacilityTreeNode[]): FacilityTreeNode[] { return nodes.flatMap((node) => [node, ...flatten(node.children ?? [])]) }
function matches(node: FacilityTreeNode, query: string, getTypeLabel: (code: string) => string): boolean { return node.name.toLocaleLowerCase('ar').includes(query) || getTypeLabel(node.org_type).toLocaleLowerCase('ar').includes(query) || (node.children ?? []).some((child) => matches(child, query, getTypeLabel)) }
