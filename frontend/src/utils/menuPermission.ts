export const hasMenuPermission = (user: any, key: string) => user?.type === 'admin' ||
  (user?.permissionsLoaded === true && (user?.menuPermissions || []).includes(key));

export function permissionForPath(path: string): string | undefined {
  if (path === '/ticket/view') return 'ticket_view';
  if (path === '/ticket/intervene') return 'ticket_intervene';
  if (path === '/ticket/all') return 'ticket_all';
  if (path === '/workflow' || path.startsWith('/workflow/')) return 'workflow_manage';
  if (path === '/organization/userdept') return 'user_manage';
  if (path === '/organization/role') return 'role_manage';
  return ({ '/setting/tenant': 'setting_tenant', '/setting/application': 'setting_application',
    '/setting/notification': 'setting_notification', '/setting/mail': 'setting_mail',
    '/setting/authentication': 'setting_authentication' } as Record<string, string>)[path];
}
