import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import RoleDialog from './RoleDialog';
import { addRole, updateRole, getRoleDetail } from '../../../services/role';
import { getMyMenuPermissions } from '../../../services/menuPermission';
const t = (key: string) => key;
const mockShowMessage = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }));
jest.mock('../../../hooks/useSnackbar', () => ({ __esModule: true, default: () => ({ showMessage: mockShowMessage }) }));
jest.mock('../../../services/role', () => ({ addRole: jest.fn(), updateRole: jest.fn(), getRoleDetail: jest.fn() }));
jest.mock('../../../services/menuPermission', () => ({ getMyMenuPermissions: jest.fn() }));
beforeEach(() => {
  (getMyMenuPermissions as jest.Mock).mockResolvedValue({ code: 0, data: { catalog: [{ key: 'ticket_view', label: '工单查看' }] } });
  (addRole as jest.Mock).mockResolvedValue({ code: 0 });
  (updateRole as jest.Mock).mockResolvedValue({ code: 0 });
});
test('menu role creation sends only checked capabilities', async () => {
  render(<RoleDialog open kind="menu" onClose={jest.fn()} />);
  fireEvent.change(screen.getByLabelText(/common.name/), { target: { value: '查看角色' } });
  fireEvent.click(await screen.findByRole('checkbox', { name: '工单查看' }));
  fireEvent.click(screen.getByText('common.save'));
  await waitFor(() => expect(addRole).toHaveBeenCalledWith('查看角色', '', 'menu', ['ticket_view']));
});
test('ticket role does not offer menu capabilities', async () => {
  render(<RoleDialog open kind="ticket" onClose={jest.fn()} />);
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.change(screen.getByLabelText(/common.name/), { target: { value: '部门主管' } });
  fireEvent.click(screen.getByText('common.save'));
  await waitFor(() => expect(addRole).toHaveBeenCalledWith('部门主管', '', 'ticket', []));
});
test('editing restores existing menu permissions', async () => {
  (getRoleDetail as jest.Mock).mockResolvedValue({ code: 0, data: { roleInfo: { name: '已有角色', description: '描述', menuPermissions: ['ticket_view'] } } });
  render(<RoleDialog open roleId="role" kind="menu" onClose={jest.fn()} />);
  await screen.findByDisplayValue('已有角色');
  fireEvent.click(await screen.findByRole('checkbox', { name: '工单查看' }));
  fireEvent.click(screen.getByText('common.save'));
  await waitFor(() => expect(updateRole).toHaveBeenCalledWith('role', '已有角色', '描述', 'menu', []));
});
