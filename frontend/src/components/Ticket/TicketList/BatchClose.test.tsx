import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TicketList from './index';
import { batchCloseTickets, getTicketList } from '../../../services/ticket';
const mockMessage = jest.fn();
jest.mock('../../../hooks/useSnackbar', () => ({ __esModule: true, default: () => ({ showMessage: mockMessage }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../../../i18n', () => ({ __esModule: true, default: { language: 'zh-CN' } }));
jest.mock('../../commonComponents/RemoteUserPicker', () => () => null);
jest.mock('./FlowOverview', () => () => null);
jest.mock('../../../services/workflow', () => ({ getSimpleWorkflowList: async () => ({ code: 0, data: { workflowInfoList: [] } }) }));
jest.mock('../../../services/ticket', () => ({ getTicketList: jest.fn(), batchCloseTickets: jest.fn() }));

test('intervention has one entry per ticket and bulk close requires reason and confirmation', async () => {
  (getTicketList as jest.Mock).mockResolvedValue({ code: 0, data: { total: 2, ticketList: ['on-going', 'finished'].map((actState, index) => ({
    id: `ticket-${index}`, title: `工单${index}`, actState, workflowInfo: { name: '工作流' }, creatorInfo: { name: 'admin' }, createdAt: '2026-12-10T10:00:00Z',
  })) } });
  (batchCloseTickets as jest.Mock).mockResolvedValue({ code: 0, data: { closedCount: 1, results: [{ ticketId: 'ticket-0', success: true }] } });
  render(<MemoryRouter><TicketList category="intervene" /></MemoryRouter>);
  await screen.findByText('工单0');
  expect(screen.getAllByRole('link', { name: '工单干预' })).toHaveLength(2);
  expect(screen.queryByText('进入干预')).toBeNull();
  expect((screen.getByLabelText('选择工单 工单1') as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('选择当前页可关闭工单'));
  fireEvent.click(screen.getByRole('button', { name: '批量关闭（已选 1）' }));
  expect((screen.getByRole('button', { name: '确认关闭' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/关闭原因/), { target: { value: '清理测试工单' } });
  fireEvent.click(screen.getByLabelText('确认关闭以上勾选工单'));
  fireEvent.click(screen.getByRole('button', { name: '确认关闭' }));
  await waitFor(() => expect(batchCloseTickets).toHaveBeenCalledWith(['ticket-0'], '清理测试工单'));
  await screen.findByText(/已关闭 1 张/);
});
jest.mock('./FieldSearch', () => () => null);
