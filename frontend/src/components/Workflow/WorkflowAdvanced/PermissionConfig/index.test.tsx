import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PermissionConfig from './index';
import { getUserOptions } from '../../../../services/user';
import { getSimpleRoles } from '../../../../services/role';
import { getDeptPaths } from '../../../../services/dept';
import { IpermissionInfo } from '../../../../types/workflow';
jest.mock('../../../../services/user', () => ({ getUserOptions: jest.fn() }));
jest.mock('../../../../services/role', () => ({ getSimpleRoles: jest.fn() }));
jest.mock('../../../../services/dept', () => ({ getDeptPaths: jest.fn() }));
const mockChanged = jest.fn();
function Harness() {
    const [config, setConfig] = useState<IpermissionInfo>({ adminIdList: [], dispatcherIdList: [], viewerIdList: [], viewerDeptIdList: [] });
    return <><PermissionConfig permissionConfig={config} onPermissionConfigChange={next => { setConfig(next); mockChanged(next); }} />
        <output data-testid="config">{JSON.stringify(config)}</output></>;
}
beforeEach(() => {
    (getUserOptions as jest.Mock).mockResolvedValue({ code: 0, data: { userInfoList: [{ id: 'u', name: 'admin', alias: '管理员' }] } });
    (getSimpleRoles as jest.Mock).mockResolvedValue({ code: 0, data: { roleInfoList: [{ id: 'r', name: '运维主管' }] } });
    (getDeptPaths as jest.Mock).mockResolvedValue({ code: 0, data: { deptPathList: [{ id: 'd', name: '研发部', path: '总部-研发部' }] } });
});
test('loads users, roles, departments on opening and retains multi-source authorization', async () => {
    render(<Harness />);
    for (const [label, option] of [['管理员（可多选）', 'admin(管理员)'], ['工单干预角色', '运维主管'], ['工单查看角色', '运维主管'], ['工单查看部门（包含下级部门）', '总部-研发部']]) {
        fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
        fireEvent.click(await screen.findByRole('option', { name: option }));
        fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'Escape' });
    }
    await waitFor(() => expect(JSON.parse(screen.getByTestId('config').textContent || '{}')).toEqual(expect.objectContaining({
        adminIdList: ['u'], dispatcherRoleIdList: ['r'], viewerRoleIdList: ['r'], viewerDeptIdList: ['d'],
    })));
    expect(getUserOptions).toHaveBeenCalledWith('', 1, '', expect.any(AbortSignal));
    expect(getSimpleRoles).toHaveBeenCalledWith('', '', 0, 1000);
    expect(getDeptPaths).toHaveBeenCalledWith('', '', 1, 1000);
});
test('server search results remain selectable even when label differs from keyword', async () => {
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: '工单干预人员' });
    fireEvent.change(input, { target: { value: 'email@example.com' } });
    fireEvent.click(await screen.findByRole('option', { name: 'admin(管理员)' }));
    expect(getUserOptions).toHaveBeenCalledWith('email@example.com', 1, '', expect.any(AbortSignal));
    expect(mockChanged).toHaveBeenLastCalledWith(expect.objectContaining({ dispatcherIdList: ['u'] }));
});
