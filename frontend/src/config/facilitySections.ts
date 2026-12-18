export const facilitySectionLabels = {
  overview: 'نظرة عامة',
  staff: 'الموظفون والصلاحيات',
  departments: 'الأقسام الرئيسية',
  children: 'الفروع والمنشآت',
} as const

export type FacilitySection = keyof typeof facilitySectionLabels

export function isFacilitySection(value: string | null): value is FacilitySection {
  return value !== null && Object.prototype.hasOwnProperty.call(facilitySectionLabels, value)
}
