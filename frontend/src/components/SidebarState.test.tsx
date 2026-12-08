import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useState } from 'react';
import { SidebarContext, isFocusedRoute, useFocusedSidebar, useSidebarControl } from './SidebarState';

function Task() { useFocusedSidebar(); return <div>Task</div>; }
function Harness({ path }: { path: string }) {
  const sidebar = useSidebarControl(path);
  const [task, setTask] = useState(false);
  return <SidebarContext.Provider value={sidebar.beginFocus}>
    <button onClick={sidebar.toggle}>{sidebar.expanded ? 'Expanded' : 'Collapsed'}</button>
    <button onClick={() => setTask(value => !value)}>Toggle task</button>
    {task && <Task />}
  </SidebarContext.Provider>;
}

test('lists default open; form, approval detail and workflow designers default closed', () => {
  for (const path of ['/', '/home', '/workflow', '/ticket/duty', '/ticket/all']) expect(isFocusedRoute(path)).toBe(false);
  for (const path of ['/ticket/new', '/ticket/123', '/workflow/123']) expect(isFocusedRoute(path)).toBe(true);
  const { rerender } = render(<Harness path="/workflow" />);
  expect(screen.getByText('Expanded')).toBeInTheDocument();
  rerender(<Harness path="/workflow/123" />);
  expect(screen.getByText('Collapsed')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Collapsed'));
  expect(screen.getByText('Expanded')).toBeInTheDocument();
  rerender(<Harness path="/workflow/123" />);
  expect(screen.getByText('Expanded')).toBeInTheDocument();
  rerender(<Harness path="/ticket/duty" />);
  expect(screen.getByText('Expanded')).toBeInTheDocument();
});

test('a task dialog collapses the sidebar and restores it on close', () => {
  render(<Harness path="/" />);
  fireEvent.click(screen.getByText('Toggle task'));
  expect(screen.getByText('Collapsed')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Toggle task'));
  expect(screen.getByText('Expanded')).toBeInTheDocument();
});

test('manual sidebar changes during a task are kept on close', () => {
  render(<Harness path="/" />);
  fireEvent.click(screen.getByText('Toggle task'));
  fireEvent.click(screen.getByText('Collapsed'));
  fireEvent.click(screen.getByText('Expanded'));
  fireEvent.click(screen.getByText('Toggle task'));
  expect(screen.getByText('Collapsed')).toBeInTheDocument();
});
