import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PrivateRoute from './PrivateRoute';
import useMenuItems from '../components/MenuItem';
import { hasMenuPermission, permissionForPath } from './menuPermission';
let mockUser: any;
const t = (key: string) => key;
jest.mock('react-redux', () => ({ useSelector: (selector: any) => selector({ auth: { user: mockUser, isAuthenticated: true } }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }));
jest.mock('../SignIn', () => () => null);
jest.mock('../components/home/HomePage', () => () => null);
jest.mock('../components/home2/HomePage', () => () => null);
jest.mock('../components/Ticket/DutyTicket', () => () => null);

function Menu() {
  const items = useMenuItems();
  return <nav>{items.filter(item => item.isVisibleInMenu).map(item => <div key={item.path}>{item.text}
    {item.children?.map(child => <span key={child.path}>{child.text}</span>)}
  </div>)}</nav>;
}

test('ordinary user without roles retains everyday ticket menus only', () => {
  mockUser = { type: 'normal', permissionsLoaded: true, menuPermissions: [] };
  render(<Menu />);
  expect(screen.getByText('menu.ticketDuty')).toBeTruthy();
  expect(screen.getByText('menu.ticketOwner')).toBeTruthy();
  expect(screen.getByText('menu.ticketRelation')).toBeTruthy();
  expect(screen.queryByText('menu.ticketView')).toBeNull();
  expect(screen.queryByText('menu.setting')).toBeNull();
});

test('menu grants filter children and do not grant sibling menus', () => {
  mockUser = { type: 'normal', permissionsLoaded: true, menuPermissions: ['ticket_view', 'setting_mail'] };
  render(<Menu />);
  expect(screen.getByText('menu.ticketView')).toBeTruthy();
  expect(screen.getByText('menu.mail')).toBeTruthy();
  expect(screen.queryByText('menu.ticketIntervene')).toBeNull();
  expect(screen.queryByText('menu.authentication')).toBeNull();
});

test('direct URL access is blocked and permission revocation is reflected', () => {
  mockUser = { type: 'normal', permissionsLoaded: true, menuPermissions: ['setting_mail'] };
  const view = <MemoryRouter initialEntries={['/setting/mail']}><PrivateRoute element={<div>SMTP content</div>} /></MemoryRouter>;
  const { rerender } = render(view);
  expect(screen.getByText('SMTP content')).toBeTruthy();
  mockUser = { ...mockUser, menuPermissions: [] };
  rerender(<MemoryRouter initialEntries={['/setting/mail']}><PrivateRoute element={<div>SMTP content</div>} /></MemoryRouter>);
  expect(screen.queryByText('SMTP content')).toBeNull();
  expect(screen.getByText('没有访问此页面的权限')).toBeTruthy();
});

test('basic routes need no menu grant and superadmin keeps system access', () => {
  expect(permissionForPath('/ticket/new')).toBeUndefined();
  expect(permissionForPath('/ticket/some-ticket-id')).toBeUndefined();
  expect(permissionForPath('/workflow/id')).toBe('workflow_manage');
  expect(hasMenuPermission({ type: 'admin' }, 'setting_mail')).toBe(true);
});

test('service pages share a top-level directory with independently granted children', () => {
  mockUser = { type: 'normal', permissionsLoaded: true, menuPermissions: ['setting_statistics'] };
  render(<Menu />);
  expect(screen.getByText('服务目录')).toBeTruthy();
  expect(screen.getByText('统计任务')).toBeTruthy();
  expect(screen.queryByText('服务标准')).toBeNull();
  expect(screen.queryByText('计时日报')).toBeNull();
  expect(screen.queryByText('menu.setting')).toBeNull();
  expect(permissionForPath('/service/catalog')).toBe('setting_sla');
  expect(permissionForPath('/service/timing')).toBe('setting_statistics');
  expect(permissionForPath('/service/statistics')).toBe('ticket_statistics');
});
