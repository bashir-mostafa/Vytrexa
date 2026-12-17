import { accessScopeLabels } from '../utils/labels'

export const accessScopes: [string, string][] = [
  ['encounters', accessScopeLabels.encounters],
  ['diagnoses', accessScopeLabels.diagnoses],
  ['prescriptions', accessScopeLabels.prescriptions],
  ['clinical_orders', accessScopeLabels.clinical_orders],
  ['lab_results', accessScopeLabels.lab_results],
]
