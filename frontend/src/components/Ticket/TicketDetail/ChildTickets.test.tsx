import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ChildTickets from './ChildTickets';
import apiClient from '../../../services/api';
jest.mock('../../../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

test('shows association links and retries a failed task using its original batch', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: { parentId: 'parent', parentInfo: { title: '应用资源申请', workflowName: '资源流程', state: 'on-going', currentNodes: ['资源实施'] }, canRetry: true, batches: [{ id: 'batch', active: true, nodeName: '实施', state: 'waiting', tasks: [{ key: 'vm', name: '虚机申请', state: 'failed', error: '创建失败' }] }] } } });
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { code: 0 } });
  render(<MemoryRouter><ChildTickets ticketId="child" /></MemoryRouter>);
  expect(await screen.findByText('查看父工单')).toHaveAttribute('href', '/ticket/parent');
  expect(screen.getByText('应用资源申请')).toBeInTheDocument();
  expect(screen.getByText('资源流程')).toBeInTheDocument();
  expect(screen.getByText('资源实施')).toBeInTheDocument();
  expect(screen.getByText('创建失败', { selector: 'span.MuiChip-label' })).toBeInTheDocument();
  fireEvent.click(screen.getByText('重试失败任务／重新检查汇合'));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/api/v1.0/tickets/child/child_tasks', { batchId: 'batch' }));
});
