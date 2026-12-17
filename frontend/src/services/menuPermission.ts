import apiClient from './api';
export const getMyMenuPermissions = async (signal?: AbortSignal) =>
  (await apiClient.get('/api/v1.0/accounts/my_menu_permissions', { signal })).data;
