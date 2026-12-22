export const hasMenuPermission = (user: any, key: string) => user?.type === 'admin' ||
  (user?.permissionsLoaded === true && (user?.menuPermissions || []).includes(key));

export function permissionForPath(path: string): string | undefined {
  if (path === '/service/analysis' || path === '/service/guide') return 'sla_analysis';
  if (path === '/service/improvements') return 'sla_improvement';
  if (path === '/service/catalog') return 'setting_sla';
  if (path === '/service/timing') return 'setting_statistics';
  if (path === '/service/statistics') return 'ticket_statistics';
  if (path === '/setting/sla') return 'setting_sla';
  if (path === '/ticket/statistics') return 'ticket_statistics';
  if (path === '/setting/timing') return 'setting_statistics';
  if (path === '/ticket/view') return 'ticket_view';
  if (path === '/ticket/intervene') return 'ticket_intervene';
  if (path === '/ticket/reports') return 'ticket_export';
  if (path === '/ticket/all') return 'ticket_all';
  if (path === '/workflow' || path.startsWith('/workflow/')) return 'workflow_manage';
  if (path === '/organization/userdept') return 'user_manage';
  if (path === '/organization/role') return 'role_manage';
  return ({ '/setting/tenant': 'setting_tenant', '/setting/application': 'setting_application',
    '/setting/notification': 'setting_notification', '/setting/mail': 'setting_mail',
    '/setting/authentication': 'setting_authentication', '/setting/components': 'setting_components' } as Record<string, string>)[path];
}
