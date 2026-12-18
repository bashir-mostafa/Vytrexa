import { PageHeader } from '../../components/OperationalUI'
import { PermissionGroupsManager } from '../../components/access/PermissionGroupsManager'

export function MinistryPermissionGroupsPage() {
  return <div className="space-y-6" dir="rtl"><PageHeader eyebrow="بوابة الوزارة" title="إدارة مجموعات الصلاحيات" description="إنشاء وتعديل مجموعات الصلاحيات المركزية المستخدمة في العضويات." /><PermissionGroupsManager mode="ministry" /></div>
}
