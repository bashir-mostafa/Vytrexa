interface FacilityDepartment {
  id: number
  name: string
  code: string
  is_active: boolean
}

interface FacilityStaffLicense {
  id: number
  license_number: string
  specialty: string
  status: string
  expires_at: string
  issuing_authority: string
}

interface FacilityMembership {
  id: number
  user_id: number
  user_name: string
  user_email: string
  is_active: boolean
  is_primary: boolean
  permission_groups: { id: number; name: string; is_system: boolean }[]
  licenses: FacilityStaffLicense[]
}

export interface FacilityNode {
  id: number
  name: string
  latitude?: number | null
  longitude?: number | null
  governorate?: string
  org_type: string
  parent_id: number | null
  parent_name: string | null
  parent_type: string | null
  status: string
  enabled_modules: Record<string, boolean>
  departments: FacilityDepartment[]
  memberships: FacilityMembership[]
  children: FacilityNode[]
}

export interface FacilityTypeRecord {
  id: number
  code: string
  name: string
  default_modules: Record<string, boolean>
  allowed_modules: string[]
  is_active: boolean
}

export function flattenFacilities(nodes: FacilityNode[]): FacilityNode[] {
  return nodes.flatMap((node) => [node, ...flattenFacilities(node.children)])
}

export function descendantIds(node: FacilityNode): Set<number> {
  return new Set([node.id, ...flattenFacilities(node.children).map((child) => child.id)])
}
