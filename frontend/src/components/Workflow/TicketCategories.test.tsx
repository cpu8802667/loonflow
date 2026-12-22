import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TicketCategories from './TicketCategories';
import apiClient from '../../services/api';
jest.mock('../../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() } }));
test('creates a ticket category and refreshes its name, prefix, creator and linked count', async () => {
  let rows: any[] = [{ id: 'service', name: '服务单', prefix: 'SR-', workflowCount: 2, creatorInfo: { name: '管理员' }, createdAt: '2026-12-19T10:00:00+08:00' }];
  (apiClient.get as jest.Mock).mockImplementation(() => Promise.resolve({ data: { code: 0, data: { categories: rows, total: rows.length } } }));
  (apiClient.post as jest.Mock).mockImplementation(() => {
    rows = [{ id: 'incident', name: '事件单', prefix: 'INC-', workflowCount: 0, creatorInfo: { name: '管理员' }, createdAt: '2026-12-19T11:00:00+08:00' }, ...rows];
    return Promise.resolve({ data: { code: 0, data: { id: 'incident' } } });
  });
  render(<MemoryRouter><TicketCategories /></MemoryRouter>);
  await screen.findByText('服务单');
  expect(screen.getByText('SR-')).toBeInTheDocument();
  expect(screen.getByText('管理员')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '删除' })).toBeDisabled();
  fireEvent.click(screen.getByText('新建类型'));
  fireEvent.change(screen.getByLabelText('类型名称'), { target: { value: '事件单' } });
  fireEvent.change(screen.getByLabelText('SN前缀'), { target: { value: 'INC-' } });
  fireEvent.click(screen.getByText('保存'));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/workflows/ticket_categories', { name: '事件单', prefix: 'INC-', description: '' }));
  expect(await screen.findByText('事件单')).toBeInTheDocument();
  expect(screen.getByText('INC-')).toBeInTheDocument();
});
