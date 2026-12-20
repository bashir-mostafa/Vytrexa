export interface Facility {
  id: number
  name: string
  governorate: string
  latitude: number | null
  longitude: number | null
  parent_id: number | null
  is_active: boolean
  org_type: string
  map_center?: Position | null
}
export type Position = [number, number]
export const position = (f: Facility): Position | null =>
  f.latitude !== null && f.longitude !== null ? [f.latitude, f.longitude] : null

export function buildTree(facilities: Facility[]) {
  const index = new Map(facilities.map((f) => [f.id, f]))
  const children = new Map<number, Facility[]>()
  const roots: Facility[] = []
  for (const f of facilities) {
    if (f.parent_id === null || !index.has(f.parent_id)) roots.push(f)
    else {
      const list = children.get(f.parent_id) ?? []
      list.push(f)
      children.set(f.parent_id, list)
    }
  }
  const depth = new Map<number, number>()
  const anchors = new Map<number, Position>()
  function visit(f: Facility, level: number) {
    if (depth.has(f.id)) return
    depth.set(f.id, level)
    const points: Position[] = []
    for (const child of children.get(f.id) ?? []) {
      visit(child, level + 1)
      const p = anchors.get(child.id)
      if (p) points.push(p)
    }
    const exact = position(f)
    if (exact) anchors.set(f.id, exact)
    else if (f.map_center) anchors.set(f.id, f.map_center)
    else if (points.length)
      anchors.set(f.id, [
        points.reduce((s, p) => s + p[0], 0) / points.length,
        points.reduce((s, p) => s + p[1], 0) / points.length,
      ])
  }
  roots.forEach((f) => visit(f, 1))
  facilities.forEach((f) => visit(f, 1))
  return { index, depth, anchors, children }
}

// Check adjacent cells as well so points straddling a grid edge never overlap.
export function groupPoints(items: { f: Facility; x: number; y: number; point: Position }[], size = 46) {
  const cells = new Map<string, typeof items>()
  for (const item of items) {
    const x = Math.floor(item.x / size),
      y = Math.floor(item.y / size)
    let group: typeof items | undefined
    for (let i = x - 1; i <= x + 1 && !group; i++)
      for (let j = y - 1; j <= y + 1; j++) {
        const found = cells.get(i + ',' + j)
        if (found && Math.abs(found[0].x - item.x) < size && Math.abs(found[0].y - item.y) < size) {
          group = found
          break
        }
      }
    if (group) group.push(item)
    else cells.set(x + ',' + y, [item])
  }
  return [...cells.values()]
}
