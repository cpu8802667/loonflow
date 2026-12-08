import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation } from 'react-router-dom';
import MenuList from './MenuList';

jest.mock('./MenuItem', () => ({ __esModule: true, default: () => [
  { text: 'Workflows', path: '/workflow', isVisibleInMenu: true, icon: () => <svg data-testid="workflow-icon" /> },
  { text: 'Tickets', path: '/ticket', isVisibleInMenu: true, icon: () => <svg data-testid="ticket-icon" />,
    children: [{ text: 'My approvals', path: '/ticket/duty' }] },
  { text: 'Secret', path: '/secret', isVisibleInMenu: false },
] }));
function CurrentPath() { return <div data-testid="path">{useLocation().pathname}</div>; }

test('collapsed navigation shows icons, keeps names accessible and opens child menus', async () => {
  render(<MemoryRouter><MenuList collapsed /><CurrentPath /></MemoryRouter>);
  expect(screen.getByTestId('workflow-icon')).toBeInTheDocument();
  expect(screen.queryByText('Workflows')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Secret' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tickets' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'My approvals' }));
  expect(screen.getByTestId('path')).toHaveTextContent('/ticket/duty');
});
